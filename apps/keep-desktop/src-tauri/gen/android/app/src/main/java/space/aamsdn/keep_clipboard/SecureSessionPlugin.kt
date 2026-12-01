package space.aamsdn.keep_clipboard

import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class TokenArgs {
  lateinit var token: String
}

@InvokeArg
class SecretArgs {
  lateinit var secret: String
}

class TokenResult {
  var token: String? = null
}

class SecretResult {
  var secret: String? = null
}

/**
 * Android Keystore-backed storage for two values:
 *  - the revocable device session token (existing beta command names), and
 *  - the random quick-unlock secret that wraps the vault key.
 *
 * Each value is encrypted with AES-256-GCM under a non-exportable Keystore key.
 * Only ciphertext and IVs are written to app-private preferences.
 */
@TauriPlugin
class SecureSessionPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    private const val KEY_ALIAS = "keep_device_session_key_v1"
    private const val PREFS_NAME = "keep_secure_session"
    private const val TOKEN_CIPHERTEXT = "device_token_ciphertext"
    private const val TOKEN_IV = "device_token_iv"
    private const val DEVICE_SECRET_CIPHERTEXT = "device_secret_ciphertext"
    private const val DEVICE_SECRET_IV = "device_secret_iv"
  }

  private val preferences = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

    val generator = KeyGenerator.getInstance(
      KeyProperties.KEY_ALGORITHM_AES,
      "AndroidKeyStore",
    )
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
        .build(),
    )
    return generator.generateKey()
  }

  private fun decrypt(ciphertextKey: String, ivKey: String): String? {
    val ciphertext = preferences.getString(ciphertextKey, null) ?: return null
    val iv = preferences.getString(ivKey, null) ?: return null
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
      Cipher.DECRYPT_MODE,
      getOrCreateKey(),
      GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)),
    )
    return String(
      cipher.doFinal(Base64.decode(ciphertext, Base64.NO_WRAP)),
      Charsets.UTF_8,
    )
  }

  private fun encrypt(ciphertextKey: String, ivKey: String, value: String): Boolean {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val ciphertext = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    return preferences.edit()
      .putString(ciphertextKey, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
      .putString(ivKey, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
      .commit()
  }

  @Command
  fun getToken(invoke: Invoke) {
    try {
      val result = TokenResult()
      result.token = decrypt(TOKEN_CIPHERTEXT, TOKEN_IV)
      invoke.resolveObject(result)
    } catch (error: Exception) {
      invoke.reject("Android secure session could not be read", error)
    }
  }

  @Command
  fun setToken(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(TokenArgs::class.java)
      if (!encrypt(TOKEN_CIPHERTEXT, TOKEN_IV, args.token)) {
        invoke.reject("Android secure session could not be saved")
        return
      }
      invoke.resolve()
    } catch (error: Exception) {
      invoke.reject("Android secure session could not be saved", error)
    }
  }

  @Command
  fun deleteToken(invoke: Invoke) {
    val deleted = preferences.edit()
      .remove(TOKEN_CIPHERTEXT)
      .remove(TOKEN_IV)
      .commit()
    if (deleted) invoke.resolve()
    else invoke.reject("Android secure session could not be deleted")
  }

  @Command
  fun getDeviceSecret(invoke: Invoke) {
    try {
      val result = SecretResult()
      result.secret = decrypt(DEVICE_SECRET_CIPHERTEXT, DEVICE_SECRET_IV)
      invoke.resolveObject(result)
    } catch (error: Exception) {
      invoke.reject("Android quick unlock could not be read", error)
    }
  }

  @Command
  fun setDeviceSecret(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(SecretArgs::class.java)
      if (!encrypt(DEVICE_SECRET_CIPHERTEXT, DEVICE_SECRET_IV, args.secret)) {
        invoke.reject("Android quick unlock could not be saved")
        return
      }
      invoke.resolve()
    } catch (error: Exception) {
      invoke.reject("Android quick unlock could not be saved", error)
    }
  }

  @Command
  fun deleteDeviceSecret(invoke: Invoke) {
    val deleted = preferences.edit()
      .remove(DEVICE_SECRET_CIPHERTEXT)
      .remove(DEVICE_SECRET_IV)
      .commit()
    if (deleted) invoke.resolve()
    else invoke.reject("Android quick unlock could not be deleted")
  }
}
