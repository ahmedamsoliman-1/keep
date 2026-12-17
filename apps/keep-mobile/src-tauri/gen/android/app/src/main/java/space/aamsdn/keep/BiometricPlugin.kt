package space.aamsdn.keep

import android.app.Activity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

class AvailableResult {
  var available: Boolean = false
  var reason: String? = null
}

class AuthResult {
  var ok: Boolean = false
}

/**
 * Fingerprint / face / device-credential gate. Used only as an extra local
 * check; the vault key never leaves memory and the prompt result is boolean.
 */
@TauriPlugin
class BiometricPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun available(invoke: Invoke) {
    val result = AvailableResult()
    val allowed =
      BiometricManager.Authenticators.BIOMETRIC_WEAK or
        BiometricManager.Authenticators.DEVICE_CREDENTIAL
    val status = BiometricManager.from(activity).canAuthenticate(allowed)
    result.available = status == BiometricManager.BIOMETRIC_SUCCESS
    result.reason = when (status) {
      BiometricManager.BIOMETRIC_SUCCESS -> null
      BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "No biometrics or screen lock is set up."
      BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> "This device has no biometric hardware."
      BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> "Biometrics are temporarily unavailable."
      else -> "Biometrics are not available on this device."
    }
    invoke.resolveObject(result)
  }

  @Command
  fun authenticate(invoke: Invoke) {
    val host = activity as? FragmentActivity
    if (host == null) {
      invoke.reject("Biometrics are not available in this activity")
      return
    }
    activity.runOnUiThread {
      val executor = ContextCompat.getMainExecutor(activity)
      val prompt = BiometricPrompt(
        host,
        executor,
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(
            result: BiometricPrompt.AuthenticationResult,
          ) {
            val outcome = AuthResult()
            outcome.ok = true
            invoke.resolveObject(outcome)
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            invoke.reject(errString.toString())
          }

          override fun onAuthenticationFailed() {
            // The prompt stays open so the user can retry.
          }
        },
      )
      val info = BiometricPrompt.PromptInfo.Builder()
        .setTitle("Keep")
        .setSubtitle("Confirm it's you")
        .setAllowedAuthenticators(
          BiometricManager.Authenticators.BIOMETRIC_WEAK or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL,
        )
        .build()
      prompt.authenticate(info)
    }
  }
}
