use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod ink_import;

#[cfg(any(target_os = "android", target_os = "ios"))]
mod ink_import {
    #[tauri::command]
    pub fn import_ms_journal_ink_path(_path: String) -> Result<serde_json::Value, String> {
        Err("Native SQLite .ink reader chỉ chạy trên Desktop; trên di động dùng trình nhập chuẩn.".to_string())
    }

    #[tauri::command]
    pub fn read_local_file_bytes(_path: String) -> Result<Vec<u8>, String> {
        Err("Không hỗ trợ đọc đường dẫn trực tiếp trên nền tảng di động.".to_string())
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncConfig {
    sync_dir: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedFile {
    name: String,
    content: String,
}

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Không thể lấy thư mục cấu hình: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không thể tạo thư mục cấu hình: {e}"))?;
    Ok(dir.join("sync-config.json"))
}

fn read_sync_config(app: &tauri::AppHandle) -> Result<SyncConfig, String> {
    let path = config_file_path(app)?;
    if !path.exists() {
        return Ok(SyncConfig::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut cfg: SyncConfig = serde_json::from_str(&raw).unwrap_or_default();
    if let Some(ref dir) = cfg.sync_dir {
        let p = Path::new(dir);
        if !p.exists() || !p.is_dir() {
            cfg.sync_dir = None;
        }
    }
    Ok(cfg)
}

fn write_sync_config(app: &tauri::AppHandle, sync_dir: Option<String>) -> Result<(), String> {
    let path = config_file_path(app)?;
    let cfg = SyncConfig { sync_dir };
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_sync_dir(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let cfg = read_sync_config(&app)?;
    Ok(cfg.sync_dir)
}

#[tauri::command]
fn set_sync_dir(app: tauri::AppHandle, sync_dir: Option<String>) -> Result<Option<String>, String> {
    if let Some(ref dir) = sync_dir {
        let p = Path::new(dir);
        if !p.exists() || !p.is_dir() {
            return Err("Thư mục được chọn không tồn tại".to_string());
        }
    }
    write_sync_config(&app, sync_dir.clone())?;
    Ok(sync_dir)
}

#[tauri::command]
fn sync_notebook_files(
    app: tauri::AppHandle,
    base_name: String,
    json_content: String,
    md_content: String,
) -> Result<String, String> {
    let cfg = read_sync_config(&app)?;
    let sync_dir = cfg
        .sync_dir
        .ok_or_else(|| "Chưa cấu hình thư mục đồng bộ".to_string())?;

    if base_name.is_empty()
        || !base_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Tên file không hợp lệ".to_string());
    }

    let dir_path = Path::new(&sync_dir);
    let json_path = dir_path.join(format!("{base_name}.inkfolio.json"));
    let md_path = dir_path.join(format!("{base_name}.md"));

    fs::write(&json_path, json_content).map_err(|e| format!("Lỗi ghi JSON: {e}"))?;
    fs::write(&md_path, md_content).map_err(|e| format!("Lỗi ghi Markdown: {e}"))?;

    Ok(sync_dir)
}

#[tauri::command]
fn list_synced_notebooks(app: tauri::AppHandle) -> Result<Vec<SyncedFile>, String> {
    let cfg = read_sync_config(&app)?;
    let Some(sync_dir) = cfg.sync_dir else {
        return Ok(Vec::new());
    };

    let entries = fs::read_dir(&sync_dir).map_err(|e| e.to_string())?;
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.ends_with(".inkfolio.json") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            files.push(SyncedFile {
                name: name.to_string(),
                content,
            });
        }
    }

    Ok(files)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_sync_dir,
            set_sync_dir,
            sync_notebook_files,
            list_synced_notebooks,
            ink_import::import_ms_journal_ink_path,
            ink_import::read_local_file_bytes
        ])
        .run(tauri::generate_context!())
        .expect("error while running InkFolio Tauri application");
}
