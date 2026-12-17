mod secure_session;

/// The Keep mobile app: vault, clipboard and device session on Android.
///
/// Unlike the desktop companion there is no tray, autostart or single-instance
/// handling; Android manages the app lifecycle.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(secure_session::init())
        .invoke_handler(tauri::generate_handler![
            secure_session::secure_get_token,
            secure_session::secure_set_token,
            secure_session::secure_delete_token,
            secure_session::secure_get_device_secret,
            secure_session::secure_set_device_secret,
            secure_session::secure_delete_device_secret
        ])
        .run(tauri::generate_context!())
        .expect("error while running Keep");
}
