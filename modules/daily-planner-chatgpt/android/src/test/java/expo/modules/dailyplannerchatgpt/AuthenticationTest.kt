package expo.modules.dailyplannerchatgpt

import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.JWSHeader
import com.nimbusds.jose.crypto.RSASSASigner
import com.nimbusds.jose.jwk.JWKSet
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.SignedJWT
import org.junit.Assert.*
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URL
import java.util.Date

class AuthenticationTest {
  private val key = RSAKeyGenerator(2048).keyID("published-key").generate()
  private fun token(
    nonce: String = "expected-nonce",
    issuer: String = "https://auth.openai.com",
    audience: String = "issued-client",
    expiry: Long = System.currentTimeMillis() + 60_000,
    subject: String = "subject",
    includeExpiry: Boolean = true,
    issuedAt: Long = System.currentTimeMillis(),
    notBefore: Long? = null,
    malformedClaim: String? = null
  ): String {
    val claims = JWTClaimsSet.Builder().issuer(issuer).audience(audience).subject(subject)
      .issueTime(Date(issuedAt)).claim("nonce", nonce)
    if (malformedClaim != null) claims.claim(malformedClaim, 42)
    if (includeExpiry) claims.expirationTime(Date(expiry))
    if (notBefore != null) claims.notBeforeTime(Date(notBefore))
    val jwt = SignedJWT(JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.keyID).build(), claims.build())
    jwt.sign(RSASSASigner(key))
    return jwt.serialize()
  }

  @Test fun rejectsMalformedOptionalClaimsWithFixedReason() {
    listOf("azp", "sid", "email", "name").forEach { claim ->
      val failure = assertThrows(IdentityVerificationFailure::class.java) {
        IdTokenVerifier.verify(token(malformedClaim = claim), JWKSet(key.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject")
      }
      assertEquals("claims_invalid", failure.reason)
    }
  }

  @Test fun verifiesPublishedKeyAndRequiredClaims() {
    val identity = IdTokenVerifier.verify(token(), JWKSet(key.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject")
    assertEquals("subject", identity["subject"])
  }

  @Test fun rejectsNonceIssuerAudienceExpirySubjectAndMissingExpiry() {
    val invalid = listOf(
      token(nonce = "wrong"), token(issuer = "https://example.invalid"),
      token(audience = "other-client"), token(expiry = 0), token(subject = "other"),
      token(includeExpiry = false)
    )
    invalid.forEach { value ->
      assertThrows(Exception::class.java) {
        IdTokenVerifier.verify(value, JWKSet(key.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject")
      }
    }
  }

  @Test fun rejectsUntrustedSignature() {
    val other = RSAKeyGenerator(2048).keyID("published-key").generate()
    assertThrows(Exception::class.java) {
      IdTokenVerifier.verify(token(), JWKSet(other.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject")
    }
  }

  @Test fun refreshCanValidateIdentityWithoutAnAuthorizationNonce() {
    assertEquals("subject", IdTokenVerifier.verify(token(nonce = "new"), JWKSet(key.toPublicJWK()).toString(), "issued-client", null, "subject")["subject"])
  }

  @Test fun exposesOnlyFixedClaimFailureReasons() {
    val cases = listOf(
      token(nonce = "wrong-private-nonce") to "nonce_mismatch",
      token(issuer = "https://private.invalid") to "issuer_mismatch",
      token(audience = "private-other-client") to "audience_mismatch",
      token(expiry = 0) to "expired",
      token(subject = "private-other-subject") to "subject_mismatch",
      token(includeExpiry = false) to "required_claim_missing"
    )
    cases.forEach { (value, reason) ->
      val failure = assertThrows(IdentityVerificationFailure::class.java) {
        IdTokenVerifier.verify(value, JWKSet(key.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject")
      }
      assertEquals(reason, failure.reason)
      assertEquals("ChatGPT identity verification: $reason", failure.message)
    }
  }

  @Test fun distinguishesUnavailableKeysFromInvalidSignatures() {
    val other = RSAKeyGenerator(2048).keyID("unpublished-key").generate()
    val unavailable = assertThrows(IdentityVerificationFailure::class.java) {
      IdTokenVerifier.verify(token(), JWKSet(other.toPublicJWK()).toString(), "issued-client", null, "subject")
    }
    assertEquals("signing_key_unavailable", unavailable.reason)
    val invalid = assertThrows(IdentityVerificationFailure::class.java) {
      IdTokenVerifier.verify(token(), JWKSet(com.nimbusds.jose.jwk.RSAKey.Builder(other.toPublicJWK()).keyID(key.keyID).build()).toString(), "issued-client", null, "subject")
    }
    assertEquals("signature_invalid", invalid.reason)
    val malformed = assertThrows(IdentityVerificationFailure::class.java) {
      IdTokenVerifier.verify(token(), "private invalid key document", "issued-client", null, "subject")
    }
    assertEquals("keys_invalid", malformed.reason)
  }

  private val fixedNow = 1_794_183_588_000L
  private fun verifyAt(value: String, now: Long = fixedNow): Map<String, String> =
    IdTokenVerifier.verify(value, JWKSet(key.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject", now)

  @Test fun acceptsSmallIssuanceSkewIncludingTheMeasuredEmulatorOffset() {
    listOf(0L, 5L, 17L, 31L, 59L, 60L).forEach { seconds ->
      val value = token(issuedAt = fixedNow + seconds * 1000, expiry = fixedNow + 3600_000)
      assertEquals("subject", verifyAt(value)["subject"])
    }
  }

  @Test fun rejectsGenuineFutureIssuanceWithOnlySafeTimestampDiagnostics() {
    listOf(61L, 300L, 86400L).forEach { seconds ->
      val value = token(issuedAt = fixedNow + seconds * 1000, expiry = fixedNow + 172800_000)
      val failure = assertThrows(IdentityVerificationFailure::class.java) { verifyAt(value) }
      assertEquals("issued_in_future", failure.reason)
      assertEquals(fixedNow / 1000 + seconds, failure.clock!!.issuedAt)
      assertEquals(fixedNow / 1000, failure.clock!!.now)
      assertEquals(seconds, failure.clock!!.aheadSeconds)
      assertFalse(failure.message!!.contains(value))
      assertFalse(failure.message!!.contains("expected-nonce"))
    }
  }

  @Test fun rejectsIncorrectClocksInEitherDirection() {
    val value = token(issuedAt = fixedNow, expiry = fixedNow + 3600_000)
    val behind = assertThrows(IdentityVerificationFailure::class.java) { verifyAt(value, fixedNow - 300_000) }
    assertEquals("issued_in_future", behind.reason)
    assertEquals(300L, behind.clock!!.aheadSeconds)
    val ahead = assertThrows(IdentityVerificationFailure::class.java) { verifyAt(value, fixedNow + 7200_000) }
    assertEquals("expired", ahead.reason)
  }

  @Test fun usesEpochSecondsWithoutTimezoneOrMillisecondsConfusion() {
    val original = java.util.TimeZone.getDefault()
    try {
      listOf("UTC", "Pacific/Honolulu", "Asia/Tokyo").forEach { zone ->
        java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone(zone))
        val value = token(issuedAt = fixedNow, expiry = fixedNow + 3600_000)
        assertEquals(fixedNow / 1000, SignedJWT.parse(value).jwtClaimsSet.toJSONObject()["iat"])
        assertEquals("subject", verifyAt(value)["subject"])
      }
      // An issuer incorrectly encoding milliseconds as NumericDate seconds must fail.
      val wrongUnits = token(issuedAt = fixedNow * 1000, expiry = (fixedNow + 3600_000) * 1000)
      assertEquals("issued_in_future", assertThrows(IdentityVerificationFailure::class.java) { verifyAt(wrongUnits) }.reason)
    } finally {
      java.util.TimeZone.setDefault(original)
    }
  }

  @Test fun issuanceToleranceDoesNotRelaxExpirationSignatureOrIdentityChecks() {
    listOf(
      token(issuedAt = fixedNow + 31_000, expiry = fixedNow - 6_000),
      token(issuedAt = fixedNow + 31_000, expiry = fixedNow + 3600_000, notBefore = fixedNow + 6_000),
      token(issuedAt = fixedNow + 31_000, expiry = fixedNow + 3600_000, nonce = "wrong"),
      token(issuedAt = fixedNow + 31_000, expiry = fixedNow + 3600_000, issuer = "https://wrong.invalid"),
      token(issuedAt = fixedNow + 31_000, expiry = fixedNow + 3600_000, audience = "wrong")
    ).forEach { value -> assertThrows(IdentityVerificationFailure::class.java) { verifyAt(value) } }
    val other = RSAKeyGenerator(2048).keyID("published-key").generate()
    val failure = assertThrows(IdentityVerificationFailure::class.java) {
      IdTokenVerifier.verify(token(issuedAt = fixedNow + 31_000, expiry = fixedNow + 3600_000), JWKSet(other.toPublicJWK()).toString(), "issued-client", "expected-nonce", "subject", fixedNow)
    }
    assertEquals("signature_invalid", failure.reason)
    assertNull(failure.clock)
  }

  @Test fun receivesOnlyTheLoopbackCallbackWithCorrectStateAndPath() {
    val listener = LoopbackCallback("expected-state", 3000)
    try {
      val wrong = URL(listener.redirect + "?state=wrong&code=private").openConnection() as HttpURLConnection
      assertEquals(400, wrong.responseCode)
      wrong.disconnect()
      val wrongPath = URL(listener.redirect.replace("/auth/callback", "/callback") + "?state=expected-state&code=private").openConnection() as HttpURLConnection
      assertEquals(400, wrongPath.responseCode)
      wrongPath.disconnect()
      val callback = listener.redirect + "?state=expected-state&code=private&client_id=issued-client"
      val request = URL(callback).openConnection() as HttpURLConnection
      assertEquals(200, request.responseCode)
      assertEquals("no-store", request.getHeaderField("Cache-Control"))
      assertFalse(request.inputStream.bufferedReader().readText().contains("private"))
      request.disconnect()
      assertEquals(callback, listener.await())
    } finally {
      listener.close()
    }
  }

  @Test fun cancelsAndClosesPendingCallbackWithoutAcceptingLateCodes() {
    val listener = LoopbackCallback("state")
    listener.cancelIfWaiting()
    assertThrows(Exception::class.java) { listener.await() }
    assertThrows(Exception::class.java) { URL(listener.redirect).openStream() }
  }

  @Test fun finishesBrowserResponseBeforeTheAwaitingCallerClosesTheListener() {
    repeat(10) {
      val listener = LoopbackCallback("state", 3000)
      val caller = Thread {
        listener.await()
        listener.close()
      }
      caller.start()
      try {
        val request = URL(listener.redirect + "?state=state&code=test-only").openConnection() as HttpURLConnection
        request.connectTimeout = 3000
        request.readTimeout = 3000
        assertEquals(200, request.responseCode)
        assertTrue(request.inputStream.bufferedReader().readText().contains("Return to Daily Planner"))
        request.disconnect()
        caller.join(3000)
        assertFalse(caller.isAlive)
      } finally {
        listener.close()
      }
    }
  }
}
