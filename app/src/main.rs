//! firefly as an app: its server in the background, its map in a window.
//!
//! Closing the window leaves firefly running, in the Dock and the menu bar, so
//! agents keep their memory. Either icon opens the window again. Quitting stops
//! firefly.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod login;
mod server;
mod update;

use tauri::menu::{Menu, MenuItem};
#[cfg(target_os = "linux")]
use tauri::menu::Submenu;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// Given when the app is opened at login: start firefly without its window.
pub const HIDDEN: &str = "--hidden";
/// Opened with this while firefly is running: install the newest version, if there is one.
const UPDATE: &str = "--update";

/// Show the window, making it the first time.
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let home = server::url();
    let Ok(page) = home.parse::<tauri::Url>() else { return };
    let origin = page.origin();
    let (here, popup) = (app.clone(), app.clone());
    let made = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(page))
        .title("firefly")
        .inner_size(1280.0, 820.0)
        .min_inner_size(760.0, 520.0)
        .theme(Some(Theme::Dark))
        .background_color(tauri::webview::Color(11, 11, 15, 255))
        // The window shows firefly and nothing else. Links open in the browser.
        .on_navigation(move |url| {
            let ours = url.origin() == origin;
            if !ours {
                open_outside(&here, url);
            }
            ours
        })
        .on_new_window(move |url, _| {
            open_outside(&popup, &url);
            NewWindowResponse::Deny
        })
        .build();
    if let Ok(window) = made {
        let _ = window.set_focus();
    }
}

fn open_outside(app: &AppHandle, url: &tauri::Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Open, update and quit. Linux does not report clicks on the icon, and
/// neither Windows nor Linux has the Mac's menu to quit from.
#[cfg(not(target_os = "macos"))]
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", "Open firefly", true, None::<&str>)?;
    let check = MenuItem::with_id(app, "update", "Check for Updates…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit firefly", true, None::<&str>)?;
    Menu::with_items(app, &[&open, &check, &quit])
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| {
        let menu = Menu::default(app)?;
        let check = MenuItem::with_id(app, "update", "Check for Updates…", true, None::<&str>)?;
        if let Some(first) = menu.items()?.first().and_then(|item| item.as_submenu().cloned()) {
            first.insert(&check, 1)?;
        }
        Ok(menu)
    });
    // Some Linux desktops show no tray icons, so the window needs a way to quit too.
    #[cfg(target_os = "linux")]
    let builder = builder.menu(|app| {
        let check = MenuItem::with_id(app, "update", "Check for Updates…", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit firefly", true, None::<&str>)?;
        Menu::with_items(app, &[&Submenu::with_items(app, "firefly", true, &[&check, &quit])?])
    });
    let app = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            // firefly is running already, and was opened again.
            if args.iter().any(|arg| arg == UPDATE) {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(problem) = update::install_update(app).await {
                        eprintln!("{problem}");
                    }
                });
            } else if !args.iter().any(|arg| arg == HIDDEN) {
                show(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(server::Server::default())
        .manage(update::Updating::default())
        .invoke_handler(tauri::generate_handler![
            update::check_update,
            update::install_update,
            login::opens_at_login,
            login::open_at_login
        ])
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "update" => update::check_from_menu(app.clone()),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            login::on_by_default(app.handle());
            let tray = TrayIconBuilder::with_id("firefly");
            #[cfg(target_os = "macos")]
            let tray = tray.icon_templated(tauri::include_image!("icons/tray.png"));
            // The Mac's icon is a black shape that macOS recolours. Others show it as it is.
            #[cfg(not(target_os = "macos"))]
            let tray = tray
                .icon(tauri::include_image!("icons/128x128.png"))
                .menu(&tray_menu(app.handle())?)
                .show_menu_on_left_click(false);
            tray
                .tooltip("firefly")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;

            let hidden = !update::was_showing(app.handle()) && std::env::args().any(|arg| arg == HIDDEN);
            let handle = app.handle().clone();
            std::thread::spawn(move || match server::start(&handle) {
                Ok(()) => {
                    server::keep_running(handle.clone());
                    if !hidden {
                        let shown = handle.clone();
                        let _ = handle.run_on_main_thread(move || show(&shown));
                    }
                }
                Err(problem) => {
                    handle
                        .dialog()
                        .message(problem)
                        .title("firefly")
                        .kind(MessageDialogKind::Error)
                        .blocking_show();
                    handle.exit(1);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("firefly could not open");

    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        RunEvent::Exit => server::stop(app),
        _ => {}
    });
}
