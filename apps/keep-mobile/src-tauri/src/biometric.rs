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
#[serde(rename_all = "camelCase")]
struct AvailableResult {
    available: bool,
    reason: Option<String>,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct AuthResult {
    ok: bool,
}

pub(crate) struct Biometric<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    marker: std::marker::PhantomData<fn() -> R>,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("biometric-native")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            {
                let biometric = Biometric {
                    handle: _api.register_android_plugin("space.aamsdn.keep", "BiometricPlugin")?,
                };
                app.manage(biometric);
            }

            #[cfg(not(target_os = "android"))]
            {
                let _ = app;
                app.manage(Biometric::<R> {
                    marker: std::marker::PhantomData,
                });
            }

            Ok(())
        })
        .build()
}

#[tauri::command]
pub fn biometric_available<R: Runtime>(
    _app: AppHandle<R>,
    biometric: State<'_, Biometric<R>>,
) -> Result<(bool, Option<String>), String> {
    #[cfg(target_os = "android")]
    {
        return biometric
            .handle
            .run_mobile_plugin::<AvailableResult>("available", ())
            .map(|result| (result.available, result.reason))
            .map_err(|error| error.to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = biometric;
        Ok((false, Some("Biometrics are only available on Android.".to_string())))
    }
}

#[tauri::command]
pub fn biometric_authenticate<R: Runtime>(
    _app: AppHandle<R>,
    biometric: State<'_, Biometric<R>>,
) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        return biometric
            .handle
            .run_mobile_plugin::<AuthResult>("authenticate", ())
            .map(|result| result.ok)
            .map_err(|error| error.to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = biometric;
        Ok(false)
    }
}
