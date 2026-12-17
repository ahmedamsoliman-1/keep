package space.aamsdn.keep

import android.app.PendingIntent
import android.content.Intent
import android.service.quicksettings.TileService

/**
 * Quick Settings shortcut into the clipboard composer. Deliberately not a
 * silent capture: it only opens the app on the Clipboard tab.
 */
class KeepTileService : TileService() {
  override fun onClick() {
    super.onClick()
    val intent = Intent(this, MainActivity::class.java).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      putExtra("keep_tab", "clipboard")
    }
    val pending = PendingIntent.getActivity(
      this,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    startActivityAndCollapse(pending)
  }
}
