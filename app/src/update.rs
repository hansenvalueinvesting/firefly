//! Updating firefly from inside the app. New versions come from firefly's
//! releases on GitHub, and are installed only if they carry firefly's own
//! signature. Memories are kept outside the app and are not touched.

use crate::server;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Whether an update is being installed, so it is never done twice at once.
#[derive(Default)]
pub struct Updating(AtomicBool);

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

/// The newer version there is, if there is one.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(find(&app).await?.map(|update| update.version))
}

/// Download the newest version, put it in place and open it.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    if app.state::<Updating>().0.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let done = install(&app).await;
    app.state::<Updating>().0.store(false, Ordering::SeqCst);
    done
}

async fn install(app: &AppHandle) -> Result<(), String> {
    let update = find(app).await?.ok_or("firefly is up to date.")?;
    // The download checks the signature. firefly goes on running until it is done.
    let package = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| format!("The update could not be downloaded: {e}"))?;
    server::stop(app);
    if let Err(e) = update.install(package) {
        let _ = server::start(app);
        return Err(format!("The update could not be installed: {e}"));
    }
    open_again(app)
}

/// Close this firefly and open the new one, with its window if it is showing now.
///
/// Not Tauri's own restart: a firefly opened at login belongs to macOS's
/// launchd, which ends everything in the same process group along with it. A
/// group of its own keeps the new one out of that.
fn open_again(app: &AppHandle) -> Result<(), String> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    let showing = app
        .get_webview_window("main")
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    let mut next = Command::new("/bin/sh");
    next.args(["-c", r#"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; shift; exec "$@""#, "firefly"])
        .arg(std::process::id().to_string())
        .arg(program)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    if !showing {
        next.arg(crate::HIDDEN);
    }
    next.spawn()
        .map_err(|e| format!("The update is installed. Quit firefly and open it again to use it: {e}"))?;
    app.exit(0);
    Ok(())
}

/// "Check for Updates…" in the app's menu.
pub fn check_from_menu(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let say = |text: String, kind| app.dialog().message(text).title("firefly").kind(kind).show(|_| {});
        match find(&app).await {
            Err(e) => say(format!("Could not check for updates: {e}"), MessageDialogKind::Error),
            Ok(None) => say(
                format!("firefly {} is the latest version.", app.package_info().version),
                MessageDialogKind::Info,
            ),
            Ok(Some(update)) => {
                let installing = app.clone();
                app.dialog()
                    .message(format!(
                        "firefly {} is available. Your memories are not touched.",
                        update.version
                    ))
                    .title("firefly")
                    .buttons(MessageDialogButtons::OkCancelCustom("Update and restart".into(), "Later".into()))
                    .show(move |yes| {
                        if !yes {
                            return;
                        }
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) = install_update(installing.clone()).await {
                                installing
                                    .dialog()
                                    .message(e)
                                    .title("firefly")
                                    .kind(MessageDialogKind::Error)
                                    .show(|_| {});
                            }
                        });
                    });
            }
        }
    });
}
