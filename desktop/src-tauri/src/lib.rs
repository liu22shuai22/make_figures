use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

struct Sidecar {
    child: Mutex<Option<Child>>,
    api_base: Mutex<String>,
}

#[tauri::command]
fn get_api_base(state: State<'_, Sidecar>) -> Result<String, String> {
    state
        .api_base
        .lock()
        .map_err(|_| "api base lock poisoned".to_string())
        .and_then(|guard| {
            if guard.is_empty() {
                Err("API base is not ready".into())
            } else {
                Ok(guard.clone())
            }
        })
}

fn project_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("app data dir: {error}"))?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("create data dir: {error}"))?;
    Ok(dir)
}

fn free_port() -> Result<u16, String> {
    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|error| format!("bind free port: {error}"))?;
    Ok(listener
        .local_addr()
        .map_err(|error| format!("local addr: {error}"))?
        .port())
}

fn kill_tree(child: &mut Child) {
    let pid = child.id();
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = child.kill();
    }
    let _ = child.wait();
}

fn wait_healthy(api_base: &str, timeout: Duration) -> Result<(), String> {
    let url = format!("{api_base}/api/fonts");
    // Ignore HTTP(S)_PROXY so a machine-wide proxy cannot hide a healthy localhost sidecar.
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(2))
        .try_proxy_from_env(false)
        .build();
    let started = Instant::now();
    let mut last_error = String::from("not started");
    while started.elapsed() < timeout {
        match agent.get(&url).call() {
            Ok(response) if response.status() < 500 => return Ok(()),
            Ok(response) => last_error = format!("HTTP {}", response.status()),
            Err(error) => last_error = error.to_string(),
        }
        thread::sleep(Duration::from_millis(250));
    }
    Err(format!("sidecar not healthy at {url}: {last_error}"))
}

fn resolve_python(root: &Path) -> PathBuf {
    let windows_venv = root.join(".venv/Scripts/python.exe");
    if windows_venv.is_file() {
        return windows_venv;
    }
    let unix_venv = root.join(".venv/bin/python");
    if unix_venv.is_file() {
        return unix_venv;
    }
    if cfg!(windows) {
        PathBuf::from("py")
    } else {
        PathBuf::from("python3")
    }
}

fn sidecar_stdio(data: &Path) -> (Stdio, Stdio) {
    let log_path = data.join("sidecar.log");
    match std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        Ok(file) => match file.try_clone() {
            Ok(clone) => (Stdio::from(file), Stdio::from(clone)),
            Err(_) => (Stdio::from(file), Stdio::null()),
        },
        Err(_) => (Stdio::null(), Stdio::null()),
    }
}

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

fn spawn_dev_sidecar(root: &Path, port: u16, data: &Path) -> Result<Child, String> {
    let python = resolve_python(root);
    let script = root.join("start_backend.py");
    let mut command = if python.file_name().and_then(|name| name.to_str()) == Some("py") {
        let mut cmd = Command::new("py");
        cmd.args(["-3", script.to_str().unwrap_or("start_backend.py")]);
        cmd
    } else {
        let mut cmd = Command::new(&python);
        cmd.arg(&script);
        cmd
    };
    let (stdout, stderr) = sidecar_stdio(data);
    command
        .args([
            "--no-reload",
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--data-dir",
            data.to_str().ok_or("data dir is not utf-8")?,
        ])
        .current_dir(root)
        .stdout(stdout)
        .stderr(stderr)
        .env("SEMANTIC_SAND_DATA_DIR", data);
    hide_console(&mut command);
    command
        .spawn()
        .map_err(|error| format!("spawn python sidecar: {error}"))
}

fn sidecar_search_dirs(resource_dir: &Path, exe_dir: &Path) -> Vec<PathBuf> {
    // Tauri keeps the resources map path (`sidecar/`) and, for older bundles, the
    // source-relative path (`resources/sidecar/`). On Windows those roots are the
    // install folder. Do not consult CARGO_MANIFEST_DIR: that path exists only on
    // the build machine and would launch the checkout copy instead of the installer.
    let mut dirs = Vec::new();
    for root in [resource_dir, exe_dir] {
        for relative in ["sidecar", "resources/sidecar"] {
            let dir = root.join(relative);
            if !dirs.iter().any(|existing| existing == &dir) {
                dirs.push(dir);
            }
        }
    }
    dirs
}

fn find_packaged_sidecar(app: &AppHandle) -> Result<PathBuf, String> {
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|error| format!("resource dir: {error}"))?;
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(|parent| parent.to_path_buf()))
        .unwrap_or_else(|| resource_dir.clone());

    let names = if cfg!(windows) {
        ["semantic-sand-api.exe", "semantic-sand-api"]
    } else {
        ["semantic-sand-api", "semantic-sand-api.exe"]
    };

    let dirs = sidecar_search_dirs(&resource_dir, &exe_dir);
    let mut tried = Vec::new();
    for dir in &dirs {
        for name in names {
            let candidate = dir.join(name);
            tried.push(candidate.display().to_string());
            // An empty ensure_sidecar_stub exe has no `_internal` and must not win.
            if candidate.is_file() && dir.join("_internal").is_dir() {
                return Ok(candidate);
            }
        }
    }

    Err(format!(
        "packaged sidecar missing (need semantic-sand-api with _internal/ beside it). Looked in: {}",
        tried.join(", ")
    ))
}

fn spawn_packaged_sidecar(app: &AppHandle, port: u16, data: &Path) -> Result<Child, String> {
    let binary = find_packaged_sidecar(app)?;
    let workdir = binary
        .parent()
        .map(|path| path.to_path_buf())
        .ok_or_else(|| "sidecar path has no parent".to_string())?;
    let mut command = Command::new(&binary);
    let (stdout, stderr) = sidecar_stdio(data);
    command
        .args([
            "--no-reload",
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--data-dir",
            data.to_str().ok_or("data dir is not utf-8")?,
        ])
        .current_dir(&workdir)
        .stdout(stdout)
        .stderr(stderr)
        .env("SEMANTIC_SAND_DATA_DIR", data);
    let fonts = workdir.join("fonts");
    if fonts.is_dir() {
        command.env("SEMANTIC_SAND_FONTS_DIR", fonts);
    }
    hide_console(&mut command);
    command
        .spawn()
        .map_err(|error| format!("spawn packaged sidecar {}: {error}", binary.display()))
}

fn start_sidecar(app: &AppHandle) -> Result<(Child, String), String> {
    let port = free_port()?;
    let data = data_dir(app)?;
    let api_base = format!("http://127.0.0.1:{port}");
    let child = if cfg!(debug_assertions) {
        spawn_dev_sidecar(&project_root(), port, &data)?
    } else {
        spawn_packaged_sidecar(app, port, &data)?
    };
    wait_healthy(&api_base, Duration::from_secs(90))?;
    Ok((child, api_base))
}

fn api_base_script(api_base: &str) -> String {
    let value = serde_json::to_string(api_base).unwrap_or_else(|_| "\"\"".into());
    format!(
        "if(!window.__SEMANTIC_SAND_API__){{Object.defineProperty(window,'__SEMANTIC_SAND_API__',{{value:{value},writable:false,configurable:true}});}}"
    )
}

fn show_startup_error(app: &AppHandle, message: &str) {
    let log_path = data_dir(app)
        .ok()
        .map(|dir| dir.join("startup-error.log"));
    if let Some(path) = &log_path {
        let _ = std::fs::write(path, message);
    }
    let detail = match &log_path {
        Some(path) => format!("{message}\n\nDetails also saved to:\n{}", path.display()),
        None => message.to_string(),
    };
    app.dialog()
        .message(detail)
        .kind(MessageDialogKind::Error)
        .title("Semantic Sand failed to start")
        .blocking_show();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_state = Sidecar {
        child: Mutex::new(None),
        api_base: Mutex::new(String::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(sidecar_state)
        .invoke_handler(tauri::generate_handler![get_api_base])
        .on_page_load(|webview, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Started {
                return;
            }
            let script = {
                let state = webview.state::<Sidecar>();
                let Ok(guard) = state.api_base.lock() else {
                    return;
                };
                if guard.is_empty() {
                    return;
                }
                api_base_script(&guard)
            };
            let _ = webview.eval(script);
        })
        .setup(|app| {
            match start_sidecar(app.handle()) {
                Ok((child, api_base)) => {
                    {
                        let state = app.state::<Sidecar>();
                        *state
                            .child
                            .lock()
                            .map_err(|_| "sidecar lock poisoned")? = Some(child);
                        *state
                            .api_base
                            .lock()
                            .map_err(|_| "api base lock poisoned")? = api_base.clone();
                    }

                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.eval(api_base_script(&api_base));
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    Ok(())
                }
                Err(error) => {
                    show_startup_error(app.handle(), &error);
                    Err(error.into())
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Semantic Sand desktop")
        .run(|app_handle, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                if let Some(state) = app_handle.try_state::<Sidecar>() {
                    if let Ok(mut guard) = state.child.lock() {
                        if let Some(mut child) = guard.take() {
                            kill_tree(&mut child);
                        }
                    }
                }
            }
        });
}
