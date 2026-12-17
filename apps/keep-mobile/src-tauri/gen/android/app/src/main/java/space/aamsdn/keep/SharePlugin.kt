package space.aamsdn.keep

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

class TextResult {
  var text: String? = null
}

/**
 * Exposes the pending Share-sheet text and tile-requested tab to JavaScript.
 * The webview decides what to do with them; nothing is sent automatically.
 */
@TauriPlugin
class SharePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun consumeSharedText(invoke: Invoke) {
    val result = TextResult()
    result.text = ShareBridge.takeText()
    invoke.resolveObject(result)
  }

  @Command
  fun consumeRequestedTab(invoke: Invoke) {
    val result = TextResult()
    result.text = ShareBridge.takeTab()
    invoke.resolveObject(result)
  }
}
