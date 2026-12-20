mod proxy;

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

struct ApiState {
    api_base: Mutex<String>,
}

#[tauri::command]
fn get_api_base(state: State<'_, ApiState>) -> Result<String, String> {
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

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("app data dir: {error}"))?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("create data dir: {error}"))?;
    Ok(dir)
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

fn start_remote_api() -> Result<String, String> {
    proxy::wait_for_server(Duration::from_secs(20))?;
    let port = proxy::start()?;
    Ok(format!("http://127.0.0.1:{port}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let api_state = ApiState {
        api_base: Mutex::new(String::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(api_state)
        .invoke_handler(tauri::generate_handler![get_api_base])
        .on_page_load(|webview, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Started {
                return;
            }
            let script = {
                let state = webview.state::<ApiState>();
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
            match start_remote_api() {
                Ok(api_base) => {
                    {
                        let state = app.state::<ApiState>();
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
        .run(|_app_handle, _event| {});
}
