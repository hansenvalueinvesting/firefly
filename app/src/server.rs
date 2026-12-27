//! firefly's server, run as a helper of the app.
//!
//! The server is the same Node program as always. The app holds the server's
//! standard input open: when the app ends, however it ends, that closes and
//! the server stops itself.

use std::fs::File;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const DEFAULT_PORT: u16 = 7077;
const START_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_TIMEOUT: Duration = Duration::from_secs(6);

/// The server this app started, if it started one.
#[derive(Default)]
pub struct Server(Mutex<State>);

#[derive(Default)]
struct State {
    child: Option<Child>,
    /// Set while the app stops the server on purpose.
    stopping: bool,
}

pub fn port() -> u16 {
    std::env::var("FIREFLY_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

pub fn url() -> String {
    format!("http://localhost:{}", port())
}

enum Answer {
    Firefly,
    SomethingElse,
    Nothing,
}

/// What is on firefly's port.
fn ask() -> Answer {
    let address = SocketAddr::from(([127, 0, 0, 1], port()));
    let wait = Duration::from_secs(2);
    let Ok(mut stream) = TcpStream::connect_timeout(&address, wait) else {
        return Answer::Nothing;
    };
    let _ = stream.set_read_timeout(Some(wait));
    let _ = stream.set_write_timeout(Some(wait));
    let request = format!("GET /api/info HTTP/1.0\r\nHost: localhost:{}\r\n\r\n", port());
    if stream.write_all(request.as_bytes()).is_err() {
        return Answer::SomethingElse;
    }
    let mut reply = Vec::new();
    let _ = stream.take(64 * 1024).read_to_end(&mut reply);
    let reply = String::from_utf8_lossy(&reply);
    if reply.contains("\"version\"") && reply.contains("\"firefly\"") {
        Answer::Firefly
    } else {
        Answer::SomethingElse
    }
}

fn spawn(app: &AppHandle) -> Result<Child, String> {
    let node = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(if cfg!(windows) { "node.exe" } else { "node" });
    let program: PathBuf = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("server/dist/cli.js");
    let logs = app.path().app_log_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&logs).map_err(|e| e.to_string())?;
    let log = File::create(logs.join("firefly.log")).map_err(|e| e.to_string())?;
    let errors = log.try_clone().map_err(|e| e.to_string())?;
    let mut server = Command::new(node);
    // Without this, Windows opens a console window for Node.
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut server, 0x0800_0000);
    server
        .arg(program)
        .args(["serve", "--no-open", "--in-app", "--port", &port().to_string()])
        .stdin(Stdio::piped())
        .stdout(log)
        .stderr(errors)
        .spawn()
        .map_err(|e| format!("firefly could not start: {e}"))
}

/// Make sure a firefly is running: use one that already is, otherwise start
/// this app's own. Blocks until it answers.
pub fn start(app: &AppHandle) -> Result<(), String> {
    match ask() {
        Answer::Firefly => return Ok(()),
        Answer::SomethingElse => {
            return Err(format!(
                "Another program is using port {}, which firefly needs. Quit that program, then open firefly again.",
                port()
            ))
        }
        Answer::Nothing => {}
    }
    let server = app.state::<Server>();
    {
        let mut state = server.0.lock().unwrap();
        state.stopping = false;
        state.child = Some(spawn(app)?);
    }
    let deadline = Instant::now() + START_TIMEOUT;
    while Instant::now() < deadline {
        if matches!(ask(), Answer::Firefly) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    stop(app);
    let logs = app.path().app_log_dir().map(|dir| dir.display().to_string()).unwrap_or_default();
    Err(format!("firefly did not start. Its log is in {logs}."))
}

/// Start the server again if it ends by itself.
pub fn keep_running(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        let ended = {
            let server = app.state::<Server>();
            let mut state = server.0.lock().unwrap();
            // Also when the firefly found at the start was not this app's, and has gone.
            !state.stopping
                && match state.child.as_mut() {
                    Some(child) => !matches!(child.try_wait(), Ok(None)),
                    None => true,
                }
        };
        if ended && matches!(ask(), Answer::Nothing) {
            let _ = start(&app);
        }
    });
}

/// Stop the server if this app started it, giving it time to finish.
pub fn stop(app: &AppHandle) {
    let server = app.state::<Server>();
    let child = {
        let mut state = server.0.lock().unwrap();
        state.stopping = true;
        state.child.take()
    };
    let Some(mut child) = child else { return };
    drop(child.stdin.take());
    let deadline = Instant::now() + STOP_TIMEOUT;
    while Instant::now() < deadline {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}
