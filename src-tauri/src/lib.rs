use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod ink_import;

mod windows_ocr;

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

pub(crate) fn validate_sync_base_name(base_name: &str) -> Result<(), String> {
    if base_name.is_empty()
        || !base_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Tên file không hợp lệ".to_string());
    }
    Ok(())
}

fn reject_if_symlink(path: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err("Không được ghi đè tệp liên kết tượng trưng (symlink)".to_string());
        }
    }
    Ok(())
}

pub(crate) fn write_sync_pair(
    dir_path: &Path,
    base_name: &str,
    json_content: &str,
    md_content: &str,
) -> Result<(), String> {
    validate_sync_base_name(base_name)?;
    let json_path = dir_path.join(format!("{base_name}.inkfolio.json"));
    let md_path = dir_path.join(format!("{base_name}.md"));

    reject_if_symlink(&json_path)?;
    reject_if_symlink(&md_path)?;
    fs::write(&json_path, json_content).map_err(|e| format!("Lỗi ghi JSON: {e}"))?;
    fs::write(&md_path, md_content).map_err(|e| format!("Lỗi ghi Markdown: {e}"))?;
    Ok(())
}

pub(crate) fn read_synced_files_in_dir(dir_path: &Path) -> Result<Vec<SyncedFile>, String> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<SyncedFile>) {
        if depth > 8 {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if meta.is_dir() {
                if name == "attachments" || name.starts_with('.') {
                    continue;
                }
                walk(&path, depth + 1, out);
                continue;
            }
            if !meta.is_file() || !name.ends_with(".inkfolio.json") {
                continue;
            }
            if let Ok(content) = fs::read_to_string(&path) {
                out.push(SyncedFile {
                    name: name.to_string(),
                    content,
                });
            }
        }
    }

    if !dir_path.exists() {
        return Err("Thư mục đồng bộ không tồn tại".to_string());
    }
    let mut files = Vec::new();
    walk(dir_path, 0, &mut files);
    Ok(files)
}

fn is_safe_folder_segment(seg: &str) -> bool {
    let trimmed = seg.trim();
    if trimmed.is_empty() || trimmed.len() > 60 || trimmed == "." || trimmed == ".." {
        return false;
    }
    !trimmed.chars().any(|c| {
        matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control()
    })
}

fn is_same_fs_path(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

fn cleanup_stale_synced_copies(
    root: &Path,
    id_suffix: &str,
    keep_json: &Path,
    keep_md: &Path,
    depth: usize,
) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let json_tail = format!("-{id_suffix}.inkfolio.json");
    let md_tail = format!("-{id_suffix}.md");
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if meta.is_dir() {
            if name == "attachments" || name.starts_with('.') {
                continue;
            }
            cleanup_stale_synced_copies(&path, id_suffix, keep_json, keep_md, depth + 1);
        } else if meta.is_file()
            && ((name.ends_with(&json_tail) && !is_same_fs_path(&path, keep_json))
                || (name.ends_with(&md_tail) && !is_same_fs_path(&path, keep_md)))
        {
            let _ = fs::remove_file(&path);
        }
    }
}

#[derive(Deserialize)]
struct SvgAttachment {
    name: String,
    content: String,
}

#[tauri::command]
fn sync_notebook_files(
    app: tauri::AppHandle,
    base_name: String,
    json_content: String,
    md_content: String,
    svg_attachments: Option<Vec<SvgAttachment>>,
    folder_segments: Option<Vec<String>>,
) -> Result<String, String> {
    let cfg = read_sync_config(&app)?;
    let sync_dir = cfg
        .sync_dir
        .ok_or_else(|| "Chưa cấu hình thư mục đồng bộ".to_string())?;

    let sync_root = Path::new(&sync_dir);
    let mut target_dir = sync_root.to_path_buf();
    if let Some(segments) = folder_segments {
        for seg in segments.into_iter().take(8) {
            let clean = seg.trim();
            if is_safe_folder_segment(clean) {
                target_dir.push(clean);
            }
        }
    }
    fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    write_sync_pair(&target_dir, &base_name, &json_content, &md_content)?;

    if let Some((_, id_suffix)) = base_name.rsplit_once('-') {
        if (4..=12).contains(&id_suffix.len())
            && id_suffix.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            let keep_json = target_dir.join(format!("{base_name}.inkfolio.json"));
            let keep_md = target_dir.join(format!("{base_name}.md"));
            cleanup_stale_synced_copies(sync_root, id_suffix, &keep_json, &keep_md, 0);
        }
    }

    if let Some(attachments) = svg_attachments {
        if !attachments.is_empty() {
            let att_dir = sync_root.join("attachments");
            fs::create_dir_all(&att_dir).map_err(|e| e.to_string())?;
            for att in attachments {
                let valid = att.name.ends_with(".svg")
                    && !att.name.is_empty()
                    && att
                        .name
                        .trim_end_matches(".svg")
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
                if !valid || att.content.is_empty() {
                    continue;
                }
                let target = att_dir.join(&att.name);
                reject_if_symlink(&target)?;
                fs::write(target, att.content.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
    }

    Ok(sync_dir)
}

const ALLOWED_EXPORT_EXTENSIONS: &[&str] = &[
    "pdf",
    "png",
    "svg",
    "json",
    "xopp",
    "excalidraw",
    "inkml",
    "md",
    "txt",
];

#[tauri::command]
fn write_exported_file(path: String, data_base64: String) -> Result<String, String> {
    use base64::Engine as _;
    let target = Path::new(&path);
    if path.trim().is_empty() {
        return Err("Đường dẫn lưu tệp không hợp lệ".to_string());
    }
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_EXPORT_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Định dạng tệp xuất không được hỗ trợ: .{ext}"));
    }
    reject_if_symlink(target)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Lỗi giải mã dữ liệu xuất: {e}"))?;
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục lưu: {e}"))?;
        }
    }
    fs::write(target, &bytes).map_err(|e| format!("Không thể ghi tệp: {e}"))?;
    Ok(path)
}

#[tauri::command]
fn list_synced_notebooks(app: tauri::AppHandle) -> Result<Vec<SyncedFile>, String> {
    let cfg = read_sync_config(&app)?;
    let Some(sync_dir) = cfg.sync_dir else {
        return Ok(Vec::new());
    };

    read_synced_files_in_dir(Path::new(&sync_dir))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    builder
        .invoke_handler(tauri::generate_handler![
            get_sync_dir,
            set_sync_dir,
            sync_notebook_files,
            write_exported_file,
            list_synced_notebooks,
            ink_import::import_ms_journal_ink_path,
            ink_import::read_local_file_bytes,
            windows_ocr::is_windows_ocr_available,
            windows_ocr::run_windows_ocr
        ])
        .run(tauri::generate_context!())
        .expect("error while running InkFolio Tauri application");
}

#[cfg(test)]
mod tests {
    use super::{
        read_synced_files_in_dir, validate_sync_base_name, write_exported_file, write_sync_pair,
    };
    use base64::Engine as _;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn accepts_valid_sync_base_names() {
        assert!(validate_sync_base_name("so-tay-123").is_ok());
        assert!(validate_sync_base_name("Note_ABC_01").is_ok());
        assert!(validate_sync_base_name("a").is_ok());
    }

    #[test]
    fn rejects_invalid_and_traversal_sync_base_names() {
        assert!(validate_sync_base_name("").is_err());
        assert!(validate_sync_base_name("../secret").is_err());
        assert!(validate_sync_base_name("sub/file").is_err());
        assert!(validate_sync_base_name("sub\\file").is_err());
        assert!(validate_sync_base_name("has space").is_err());
        assert!(validate_sync_base_name("note.json").is_err());
    }

    #[test]
    fn writes_and_lists_synced_json_and_md_pair() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_sync_test_{nonce}"));
        fs::create_dir_all(&dir).expect("create temp sync dir");

        write_sync_pair(
            &dir,
            "native-sync-demo",
            "{\"format\":\"inkfolio-v1\"}",
            "# Demo\n",
        )
        .expect("write sync pair");

        assert!(dir.join("native-sync-demo.inkfolio.json").exists());
        assert!(dir.join("native-sync-demo.md").exists());

        let listed = read_synced_files_in_dir(&dir).expect("list synced files");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "native-sync-demo.inkfolio.json");
        assert_eq!(listed[0].content, "{\"format\":\"inkfolio-v1\"}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_exported_file_enforces_extension_allowlist_and_writes_valid_payload() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_export_test_{nonce}"));
        fs::create_dir_all(&dir).expect("create temp export dir");

        let b64 = base64::engine::general_purpose::STANDARD.encode(b"{\"ok\":true}");
        for bad_ext in ["exe", "ps1", "bat"] {
            let bad_path = dir.join(format!("bad.{bad_ext}"));
            assert!(write_exported_file(bad_path.to_string_lossy().into_owned(), b64.clone()).is_err());
            assert!(!bad_path.exists());
        }

        let ok_path = dir.join("export.json");
        write_exported_file(ok_path.to_string_lossy().into_owned(), b64)
            .expect("write allowed export file");
        assert_eq!(fs::read_to_string(&ok_path).expect("read exported json"), "{\"ok\":true}");

        let _ = fs::remove_dir_all(&dir);
    }
}
