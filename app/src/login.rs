//! Opening firefly at login: on from the start, and the user's to turn off.
//!
//! Agents that cannot reach firefly save to their own memory instead, so it
//! should be running before they are.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

/// Its presence says the switch has been set once, so firefly leaves it alone.
const CHOSEN: &str = "open-at-login-set";

fn marker(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(CHOSEN))
}

fn remember_chosen(app: &AppHandle) {
    if let Some(file) = marker(app) {
        let _ = file.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(file, "");
    }
}

/// Whether the app is where it will stay. Opened from the download, or before it
/// is moved, macOS may run it from a temporary folder that is gone at next login.
#[cfg(target_os = "macos")]
fn installed(program: &Path, home: Option<&Path>) -> bool {
    program.starts_with("/Applications") || home.is_some_and(|home| program.starts_with(home.join("Applications")))
}

/// The installer leaves its uninstaller beside the app.
#[cfg(windows)]
fn installed(program: &Path, _: Option<&Path>) -> bool {
    program.with_file_name("uninstall.exe").exists()
}

/// An AppImage is a single file that runs from wherever it is kept.
#[cfg(target_os = "linux")]
fn installed(_: &Path, _: Option<&Path>) -> bool {
    std::env::var_os("APPIMAGE").is_some()
}

/// Turn opening at login on, the first time an installed firefly runs.
pub fn on_by_default(app: &AppHandle) {
    let Some(marker) = marker(app) else { return };
    let home = app.path().home_dir().ok();
    let here = std::env::current_exe().is_ok_and(|program| installed(&program, home.as_deref()));
    if marker.exists() || !here {
        // The AppImage may have been moved since: write down where it is now.
        if cfg!(target_os = "linux") && here && is_on(app) {
            let _ = app.autolaunch().enable();
        }
        return;
    }
    if is_on(app) || app.autolaunch().enable().is_ok() {
        remember_chosen(app);
    }
}

pub fn is_on(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn opens_at_login(app: AppHandle) -> bool {
    is_on(&app)
}

#[tauri::command]
pub fn open_at_login(app: AppHandle, on: bool) -> Result<bool, String> {
    let login = app.autolaunch();
    let done = if on { login.enable() } else { login.disable() };
    done.map_err(|e| e.to_string())?;
    remember_chosen(&app);
    Ok(login.is_enabled().unwrap_or(on))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::installed;
    use std::path::Path;

    #[test]
    fn only_an_app_in_an_applications_folder_is_installed() {
        let home = Some(Path::new("/Users/someone"));
        let at = |path: &str| installed(Path::new(path), home);
        assert!(at("/Applications/firefly.app/Contents/MacOS/firefly"));
        assert!(at("/Users/someone/Applications/firefly.app/Contents/MacOS/firefly"));
        assert!(!at("/Volumes/firefly/firefly.app/Contents/MacOS/firefly"));
        assert!(!at("/Users/someone/Downloads/firefly.app/Contents/MacOS/firefly"));
        assert!(!at("/private/var/folders/x/AppTranslocation/1/d/firefly.app/Contents/MacOS/firefly"));
    }
}
