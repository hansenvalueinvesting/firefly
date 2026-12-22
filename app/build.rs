fn main() {
    // The window shows a page served by firefly itself, so each command that
    // page may call has to be named here and allowed in capabilities/main.json.
    let commands = &["check_update", "install_update", "opens_at_login", "open_at_login"];
    let manifest = tauri_build::AppManifest::new().commands(commands);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("could not prepare the app");
}
