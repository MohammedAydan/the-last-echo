//! Tauri host for THE LAST ECHO.
//!
//! The IPC surface is deliberately tiny (plan section 3.4). Every command takes
//! a slot or pack identifier, never a path: the Rust side owns the roots.
use std::path::PathBuf;

use native_core::{DiagnosticsEntry, NativeCore, SavePayload, SaveSlotMeta, SettingsDocument, Severity};
use tauri::{Manager, State};

struct HostState {
    core: NativeCore,
}

#[tauri::command]
fn save_list(state: State<'_, HostState>) -> Result<Vec<SaveSlotMeta>, String> {
    state.core.save_list().map_err(|error| error.to_string())
}

#[tauri::command]
fn save_read(state: State<'_, HostState>, slot: String) -> Result<SavePayload, String> {
    state.core.save_read(&slot).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_write(state: State<'_, HostState>, slot: String, payload: SavePayload) -> Result<(), String> {
    state.core.save_write(&slot, &payload).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_delete(state: State<'_, HostState>, slot: String) -> Result<(), String> {
    state.core.save_delete(&slot).map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_read(state: State<'_, HostState>) -> Result<SettingsDocument, String> {
    state.core.settings_read().map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_write(state: State<'_, HostState>, settings: SettingsDocument) -> Result<(), String> {
    state.core.settings_write(&settings).map_err(|error| error.to_string())
}

#[tauri::command]
fn diagnostics_write(
    state: State<'_, HostState>,
    severity: Severity,
    message_code: String,
) -> Result<(), String> {
    let entry = DiagnosticsEntry::new(severity, message_code);
    state.core.diagnostics_write(&entry).map_err(|error| error.to_string())
}

#[tauri::command]
fn game_data_verify(state: State<'_, HostState>, pack_id: String) -> Result<bool, String> {
    state.core.game_data_verify(&pack_id).map_err(|error| error.to_string())
}

/// The boot signal, for the check that runs outside the window.
///
/// The title bar is the only channel an outside process can read from this app:
/// the webview's console does not reach stdout, and Tauri replaces
/// `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, so there is no remote debugging port.
/// `document.title` does not reach the window title - that comes from
/// `tauri.conf.json` and is only changed here - so the app has to say `ready` or
/// `failed` through this command or not at all. A check that waits for a clock
/// instead photographs a window that has not drawn yet and calls the black a
/// defect.
#[tauri::command]
fn boot_signal(window: tauri::WebviewWindow, state: String) -> Result<(), String> {
    if state != "ready" && state != "failed" {
        return Err(format!("boot_signal: '{state}' is neither ready nor failed"));
    }
    window
        .set_title(&format!("THE LAST ECHO · {state}"))
        .map_err(|error| error.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let core = NativeCore::new(PathBuf::from(data_dir)).map_err(|error| error.to_string())?;
            app.manage(HostState { core });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_list,
            save_read,
            save_write,
            save_delete,
            settings_read,
            settings_write,
            diagnostics_write,
            game_data_verify,
            boot_signal
        ])
        .run(tauri::generate_context!())
        .expect("error while running THE LAST ECHO");
}
