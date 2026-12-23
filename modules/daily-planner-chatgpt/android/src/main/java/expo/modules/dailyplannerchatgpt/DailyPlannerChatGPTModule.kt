package expo.modules.dailyplannerchatgpt

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class DailyPlannerChatGPTModule : Module() {
  private var callback: LoopbackCallback? = null
  private var attemptId: String? = null
  private var destroyed = false

  override fun definition() = ModuleDefinition {
    Name("DailyPlannerChatGPT")
    AsyncFunction("startCallback") Coroutine { id: String, state: String ->
      withContext(Dispatchers.IO) {
        try {
          synchronized(this@DailyPlannerChatGPTModule) {
            if (destroyed) throw IllegalStateException("Module destroyed")
            callback?.close()
            callback = LoopbackCallback(state)
            attemptId = id
            callback!!.redirect
          }
        } catch (_: Exception) {
          throw CodedException("Unable to prepare ChatGPT sign-in. Try again.")
        }
      }
    }
    AsyncFunction("awaitCallback") Coroutine { id: String ->
      val pending = synchronized(this@DailyPlannerChatGPTModule) {
        if (id == attemptId) callback else null
      } ?: throw CodedException("Sign-in is no longer pending.")
      withContext(Dispatchers.IO) {
        try {
          pending.await()
        } catch (_: Exception) {
          throw CodedException("Sign-in cancelled or timed out. Try again.")
        }
      }
    }
    AsyncFunction("cancelIfWaiting") { id: String ->
      synchronized(this@DailyPlannerChatGPTModule) {
        if (id == attemptId) callback?.cancelIfWaiting()
      }
    }
    AsyncFunction("closeCallback") { id: String ->
      synchronized(this@DailyPlannerChatGPTModule) {
        if (id == attemptId) {
          callback?.close()
          callback = null
          attemptId = null
        }
      }
    }
    AsyncFunction("verifyIdToken") Coroutine { token: String, jwks: String, clientId: String, nonce: String?, subject: String? ->
      withContext(Dispatchers.Default) {
        try {
          IdTokenVerifier.verify(token, jwks, clientId, nonce, subject)
        } catch (error: IdentityVerificationFailure) {
          // Only fixed reasons and verified numeric clock diagnostics cross the bridge.
          throw CodedException(error.message ?: "ChatGPT identity verification: verifier_unavailable")
        } catch (_: Exception) {
          throw CodedException("ChatGPT identity verification: verifier_unavailable")
        }
      }
    }
    OnDestroy {
      synchronized(this@DailyPlannerChatGPTModule) {
        destroyed = true
        callback?.close()
        callback = null
        attemptId = null
      }
    }
  }
}
