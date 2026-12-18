package space.aamsdn.keep

import android.content.Intent

/**
 * One-shot hand-off between Android intents (Share sheet, Quick Settings tile)
 * and the webview. Values are consumed once so a rotation or resume cannot
 * replay an old share into the clipboard composer.
 */
object ShareBridge {
  @Volatile private var text: String? = null
  @Volatile private var tab: String? = null

  fun capture(intent: Intent?) {
    if (intent == null) return
    if (intent.action == Intent.ACTION_SEND && intent.type?.startsWith("text/") == true) {
      val shared = intent.getStringExtra(Intent.EXTRA_TEXT)
      if (!shared.isNullOrBlank()) text = shared
    }
    val requested = intent.getStringExtra("keep_tab")
    if (requested == "clipboard") tab = requested
  }

  @Synchronized fun takeText(): String? {
    val value = text
    text = null
    return value
  }

  @Synchronized fun takeTab(): String? {
    val value = tab
    tab = null
    return value
  }
}
