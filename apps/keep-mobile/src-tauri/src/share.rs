use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, State,
};

#[cfg(target_os = "android")]
use serde::Deserialize;
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct TextResult {
    text: Option<String>,
}

pub(crate) struct Share<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    marker: std::marker::PhantomData<fn() -> R>,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("share-native")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            {
                let share = Share {
                    handle: _api.register_android_plugin("space.aamsdn.keep", "SharePlugin")?,
                };
                app.manage(share);
            }

            #[cfg(not(target_os = "android"))]
            {
                let _ = app;
                app.manage(Share::<R> {
                    marker: std::marker::PhantomData,
                });
            }

            Ok(())
        })
        .build()
}

#[tauri::command]
pub fn share_consume_text<R: Runtime>(
    _app: AppHandle<R>,
    share: State<'_, Share<R>>,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        return share
            .handle
            .run_mobile_plugin::<TextResult>("consumeSharedText", ())
            .map(|result| result.text)
            .map_err(|error| error.to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = share;
        Ok(None)
    }
}

#[tauri::command]
pub fn share_consume_requested_tab<R: Runtime>(
    _app: AppHandle<R>,
    share: State<'_, Share<R>>,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        return share
            .handle
            .run_mobile_plugin::<TextResult>("consumeRequestedTab", ())
            .map(|result| result.text)
            .map_err(|error| error.to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = share;
        Ok(None)
    }
}
