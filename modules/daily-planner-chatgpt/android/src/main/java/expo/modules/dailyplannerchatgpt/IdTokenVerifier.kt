package expo.modules.dailyplannerchatgpt

import com.nimbusds.jose.proc.BadJWSException
import com.nimbusds.jwt.SignedJWT
import com.nimbusds.jwt.proc.BadJWTException
import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.jwk.JWKSet
import com.nimbusds.jose.jwk.source.ImmutableJWKSet
import com.nimbusds.jose.proc.JWSVerificationKeySelector
import com.nimbusds.jose.proc.SecurityContext
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier
import com.nimbusds.jwt.proc.DefaultJWTProcessor
import java.util.Date

internal data class IdentityClockDiagnostic(val issuedAt: Long, val now: Long) {
  val aheadSeconds: Long get() = issuedAt - now
  fun suffix(): String = "; iat=$issuedAt; now=$now; ahead_seconds=$aheadSeconds; tolerance_seconds=${IdTokenVerifier.ISSUED_AT_SKEW_SECONDS}"
}

internal class IdentityVerificationFailure(val reason: String, val clock: IdentityClockDiagnostic? = null) :
  Exception("ChatGPT identity verification: $reason${clock?.suffix() ?: ""}")

internal object IdTokenVerifier {
  // Bound issuance skew to one minute. Keep the existing expiry / nbf checks stricter.
  const val ISSUED_AT_SKEW_SECONDS = 60L
  private const val CLAIM_CLOCK_SKEW_SECONDS = 5
  private fun reject(reason: String): Nothing = throw IdentityVerificationFailure(reason)

  private fun claimFailure(claims: JWTClaimsSet, clientId: String, nonce: String?, subject: String?, now: Long): String {
    return when {
      claims.subject == null || claims.expirationTime == null || claims.issueTime == null || claims.audience.isEmpty() || claims.issuer == null -> "required_claim_missing"
      claims.issuer != "https://auth.openai.com" -> "issuer_mismatch"
      !claims.audience.contains(clientId) -> "audience_mismatch"
      claims.expirationTime.time <= now - CLAIM_CLOCK_SKEW_SECONDS * 1000L -> "expired"
      claims.notBeforeTime != null && claims.notBeforeTime.time > now + CLAIM_CLOCK_SKEW_SECONDS * 1000L -> "not_yet_valid"
      nonce != null && claims.getClaim("nonce") != nonce -> "nonce_mismatch"
      subject != null && claims.subject != subject -> "subject_mismatch"
      else -> "claims_invalid"
    }
  }
  fun verify(token: String, jwks: String, clientId: String, nonce: String?, subject: String?, nowMillis: Long = System.currentTimeMillis()): Map<String, String> {
    val keys = try { JWKSet.parse(jwks) } catch (_: Exception) { reject("keys_invalid") }
    val signed = try { SignedJWT.parse(token) } catch (_: Exception) { reject("token_invalid") }
    if (signed.header.algorithm != JWSAlgorithm.RS256) reject("algorithm_invalid")
    if (keys.keys.isEmpty() || (signed.header.keyID != null && keys.keys.none { it.keyID == signed.header.keyID })) reject("signing_key_unavailable")
    val processor = DefaultJWTProcessor<SecurityContext>()
    processor.jwsKeySelector = JWSVerificationKeySelector(
      JWSAlgorithm.RS256, ImmutableJWKSet<SecurityContext>(keys)
    )
    val exact = JWTClaimsSet.Builder().issuer("https://auth.openai.com")
    if (nonce != null) exact.claim("nonce", nonce)
    if (subject != null) exact.subject(subject)
    processor.jwtClaimsSetVerifier = object : DefaultJWTClaimsVerifier<SecurityContext>(
      setOf(clientId), exact.build(), setOf("sub", "exp", "iat", "aud", "iss"), emptySet()
    ) {
      override fun currentTime(): Date = Date(nowMillis)
    }.apply { maxClockSkew = CLAIM_CLOCK_SKEW_SECONDS }
    val claims = try {
      processor.process(signed, null)
    } catch (_: BadJWTException) {
      val reason = try { claimFailure(signed.jwtClaimsSet, clientId, nonce, subject, nowMillis) } catch (_: Exception) { "claims_invalid" }
      reject(reason)
    } catch (_: BadJWSException) {
      reject("signature_invalid")
    } catch (_: Exception) {
      reject("verifier_unavailable")
    }
    if (claims.subject.isBlank()) reject("subject_invalid")
    fun optionalString(name: String): String? = try { claims.getStringClaim(name) } catch (_: Exception) { reject("claims_invalid") }
    val authorizedParty = optionalString("azp")
    if (!((claims.audience.size == 1 || authorizedParty != null) &&
      (authorizedParty == null || authorizedParty == clientId))) reject("authorized_party_mismatch")
    val sessionId = optionalString("sid")
    if (sessionId != null && sessionId.isBlank()) reject("session_invalid")
    // Nimbus converts JWT NumericDate seconds to Date milliseconds; no timezone conversion.
    // Evaluate against the same clock snapshot used for expiry and not-before validation.
    val clock = IdentityClockDiagnostic(claims.issueTime.time / 1000L, nowMillis / 1000L)
    if (clock.aheadSeconds > ISSUED_AT_SKEW_SECONDS) {
      throw IdentityVerificationFailure("issued_in_future", clock)
    }
    return buildMap {
      put("subject", claims.subject)
      optionalString("email")?.let { put("email", it) }
      optionalString("name")?.let { put("name", it) }
    }
  }
}
