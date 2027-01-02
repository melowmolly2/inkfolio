use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::Manager;
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

static ATOMIC_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct ApprovedPaths {
    sync_dirs: Mutex<HashSet<PathBuf>>,
    write_paths: Mutex<HashSet<PathBuf>>,
    read_paths: Mutex<HashSet<PathBuf>>,
}

impl ApprovedPaths {
    pub(crate) fn approve_sync_dir(&self, path: PathBuf) {
        self.sync_dirs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path);
    }

    pub(crate) fn is_sync_dir_approved(&self, path: &Path) -> bool {
        self.sync_dirs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(path)
    }

    pub(crate) fn approve_write_path(&self, path: PathBuf) {
        self.write_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path);
    }

    pub(crate) fn take_write_path(&self, path: &Path) -> bool {
        self.write_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(path)
    }

    pub(crate) fn approve_read_path(&self, path: PathBuf) {
        self.read_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path);
    }

    pub(crate) fn is_read_path_approved(&self, path: &Path) -> bool {
        self.read_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(path)
    }
}

pub(crate) fn reject_unc_or_device_path(path: &Path) -> Result<(), String> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err("Đường dẫn tệp không hợp lệ".to_string());
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        for comp in path.components() {
            if let Component::Prefix(prefix) = comp {
                match prefix.kind() {
                    Prefix::UNC(_, _)
                    | Prefix::VerbatimUNC(_, _)
                    | Prefix::DeviceNS(_)
                    | Prefix::Verbatim(_) => {
                        return Err(
                            "Không cho phép truy cập đường dẫn mạng UNC hoặc thiết bị Windows"
                                .to_string(),
                        );
                    }
                    Prefix::Disk(_) | Prefix::VerbatimDisk(_) => {}
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        if raw.starts_with("\\\\") || raw.starts_with("//") {
            return Err("Không cho phép truy cập đường dẫn mạng UNC".to_string());
        }
    }
    Ok(())
}

pub(crate) fn display_path_string(path: &Path) -> String {
    let s = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(stripped) = s.strip_prefix("\\\\?\\") {
            let bytes = stripped.as_bytes();
            if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                return stripped.to_string();
            }
        }
    }
    s.into_owned()
}

pub(crate) fn canonicalize_existing_read_file(path: &Path) -> Result<PathBuf, String> {
    reject_unc_or_device_path(path)?;
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Không thể đọc thông tin tệp: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("Đường dẫn không phải tệp thông thường".to_string());
    }
    let canon = fs::canonicalize(path)
        .map_err(|e| format!("Không thể chuẩn hóa đường dẫn tệp: {e}"))?;
    reject_unc_or_device_path(&canon)?;
    let canon_meta = fs::metadata(&canon)
        .map_err(|e| format!("Không thể đọc thông tin tệp: {e}"))?;
    if !canon_meta.is_file() {
        return Err("Đường dẫn không phải tệp thông thường".to_string());
    }
    Ok(canon)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod ink_import;

mod keychain;
mod windows_clipboard;
mod windows_ocr;

#[cfg(any(target_os = "android", target_os = "ios"))]
mod ink_import {
    #[tauri::command]
    pub async fn import_ms_journal_ink_path(
        _app: tauri::AppHandle,
        _path: String,
    ) -> Result<serde_json::Value, String> {
        Err("Native SQLite .ink reader chỉ chạy trên Desktop; trên di động dùng trình nhập chuẩn.".to_string())
    }

    #[tauri::command]
    pub async fn read_local_file_bytes(
        _app: tauri::AppHandle,
        _path: String,
    ) -> Result<Vec<u8>, String> {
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedFileEntry {
    rel_path: String,
    name: String,
    modified_ms: u64,
    size_bytes: u64,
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
        if reject_unc_or_device_path(p).is_err() || !p.exists() || !p.is_dir() {
            cfg.sync_dir = None;
        }
    }
    Ok(cfg)
}

fn write_sync_config(app: &tauri::AppHandle, sync_dir: Option<String>) -> Result<(), String> {
    let path = config_file_path(app)?;
    let cfg = SyncConfig { sync_dir };
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    write_file_atomic(&path, json.as_bytes())
}

#[tauri::command]
fn get_sync_dir(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let cfg = read_sync_config(&app)?;
    Ok(cfg.sync_dir)
}

#[tauri::command]
async fn pick_sync_dir_dialog(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("Hộp thoại chọn thư mục đồng bộ chỉ khả dụng trên Desktop".to_string())
    }
    #[cfg(desktop)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let picked = app
                .dialog()
                .file()
                .set_title("Chọn thư mục đồng bộ InkFolio (OneDrive, Obsidian...)")
                .blocking_pick_folder();
            let Some(file_path) = picked else {
                return Ok(None);
            };
            let raw_path = file_path
                .into_path()
                .map_err(|e| format!("Không thể đọc đường dẫn thư mục đã chọn: {e}"))?;
            reject_unc_or_device_path(&raw_path)?;
            let meta = fs::symlink_metadata(&raw_path)
                .map_err(|e| format!("Không thể kiểm tra thư mục đã chọn: {e}"))?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("Thư mục đồng bộ không hợp lệ".to_string());
            }
            let canon = fs::canonicalize(&raw_path)
                .map_err(|e| format!("Không thể chuẩn hóa đường dẫn thư mục: {e}"))?;
            reject_unc_or_device_path(&canon)?;
            if !canon.is_dir() {
                return Err("Thư mục được chọn không tồn tại".to_string());
            }
            app.state::<ApprovedPaths>().approve_sync_dir(canon.clone());
            let display = display_path_string(&canon);
            write_sync_config(&app, Some(display.clone()))?;
            Ok(Some(display))
        })
        .await
        .map_err(|e| format!("Tác vụ chọn thư mục đồng bộ thất bại: {e}"))?
    }
}

#[tauri::command]
fn set_sync_dir(app: tauri::AppHandle, sync_dir: Option<String>) -> Result<Option<String>, String> {
    let Some(dir) = sync_dir else {
        write_sync_config(&app, None)?;
        return Ok(None);
    };
    let p = Path::new(&dir);
    reject_unc_or_device_path(p)?;
    let meta = fs::symlink_metadata(p)
        .map_err(|_| "Thư mục được chọn không tồn tại".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("Thư mục được chọn không hợp lệ".to_string());
    }
    let canon = fs::canonicalize(p)
        .map_err(|_| "Thư mục được chọn không tồn tại".to_string())?;
    reject_unc_or_device_path(&canon)?;
    if !canon.is_dir() {
        return Err("Thư mục được chọn không tồn tại".to_string());
    }
    if !app.state::<ApprovedPaths>().is_sync_dir_approved(&canon) {
        return Err("Thư mục đồng bộ chưa được phê duyệt qua hộp thoại chọn thư mục".to_string());
    }
    let display = display_path_string(&canon);
    write_sync_config(&app, Some(display.clone()))?;
    Ok(Some(display))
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

pub(crate) fn write_file_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    reject_if_symlink(target)?;
    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let seq = ATOMIC_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(
        ".{file_name}.inkfolio-tmp-{}-{seq}",
        std::process::id()
    ));

    if let Err(e) = fs::write(&tmp_path, bytes) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Lỗi ghi tệp tạm: {e}"));
    }
    if let Err(e) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Lỗi thay thế tệp đích: {e}"));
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

    write_file_atomic(&json_path, json_content.as_bytes())
        .map_err(|e| format!("Lỗi ghi JSON: {e}"))?;
    write_file_atomic(&md_path, md_content.as_bytes())
        .map_err(|e| format!("Lỗi ghi Markdown: {e}"))?;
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
                if name.eq_ignore_ascii_case("attachments") || name.starts_with('.') {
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

pub(crate) fn list_synced_entries_in_dir(dir_path: &Path) -> Result<Vec<SyncedFileEntry>, String> {
    fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<SyncedFileEntry>) {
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
                if name.eq_ignore_ascii_case("attachments") || name.starts_with('.') {
                    continue;
                }
                walk(root, &path, depth + 1, out);
                continue;
            }
            if !meta.is_file() || !name.ends_with(".inkfolio.json") {
                continue;
            }
            let Ok(rel) = path.strip_prefix(root) else {
                continue;
            };
            let rel_path = rel.to_string_lossy().replace('\\', "/");
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(SyncedFileEntry {
                rel_path,
                name: name.to_string(),
                modified_ms,
                size_bytes: meta.len(),
            });
        }
    }

    if !dir_path.exists() {
        return Err("Thư mục đồng bộ không tồn tại".to_string());
    }
    let mut entries = Vec::new();
    walk(dir_path, dir_path, 0, &mut entries);
    Ok(entries)
}

pub(crate) fn read_synced_file_by_rel_path(dir_path: &Path, rel_path: &str) -> Result<String, String> {
    if rel_path.trim().is_empty() || !rel_path.ends_with(".inkfolio.json") {
        return Err("Đường dẫn tệp đồng bộ không hợp lệ".to_string());
    }
    let rel = Path::new(rel_path);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err("Đường dẫn tệp đồng bộ không được phép truy cập ngoài thư mục đồng bộ".to_string());
    }
    let full_path = dir_path.join(rel);
    reject_if_symlink(&full_path)?;
    let canon_root = fs::canonicalize(dir_path).map_err(|e| format!("Không thể xác thực thư mục đồng bộ: {e}"))?;
    let canon_file = fs::canonicalize(&full_path).map_err(|e| format!("Không tìm thấy tệp đồng bộ: {e}"))?;
    if !canon_file.starts_with(&canon_root) {
        return Err("Tệp nằm ngoài thư mục đồng bộ".to_string());
    }
    fs::read_to_string(&canon_file).map_err(|e| format!("Không thể đọc tệp đồng bộ: {e}"))
}

pub(crate) fn is_safe_folder_segment(seg: &str) -> bool {
    let trimmed = seg.trim();
    if trimmed.is_empty()
        || trimmed.len() > 60
        || trimmed.starts_with('.')
        || trimmed.ends_with('.')
        || trimmed.eq_ignore_ascii_case("attachments")
    {
        return false;
    }
    let base_stem = trimmed.split('.').next().unwrap_or(trimmed);
    let upper = base_stem.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return false;
    }
    !trimmed.chars().any(|c| {
        matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control()
    })
}

fn is_same_canonical_path(candidate: &Path, keep_canon: Option<&Path>) -> bool {
    let Some(keep) = keep_canon else {
        return false;
    };
    fs::canonicalize(candidate)
        .map(|canon| canon == keep)
        .unwrap_or(false)
}

fn extract_notebook_id_from_json(json_str: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_str).ok()?;
    let format = parsed.get("format")?.as_str()?;
    if format != "inkfolio-v1" && format != "inkfolio-v2" {
        return None;
    }
    let id = parsed.get("notebook")?.get("id")?.as_str()?.trim();
    if id.is_empty() {
        None
    } else {
        Some(id.to_string())
    }
}

pub(crate) fn cleanup_stale_synced_copies(
    root: &Path,
    id_suffix: &str,
    expected_notebook_id: &str,
    keep_json: &Path,
    keep_md: &Path,
) {
    let Ok(canon_keep_json) = fs::canonicalize(keep_json) else {
        return;
    };
    let canon_keep_md = fs::canonicalize(keep_md).ok();
    let json_tail = format!("-{id_suffix}.inkfolio.json");

    fn walk(
        dir: &Path,
        json_tail: &str,
        expected_notebook_id: &str,
        canon_keep_json: &Path,
        canon_keep_md: Option<&Path>,
        depth: usize,
    ) {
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
                if name.eq_ignore_ascii_case("attachments") || name.starts_with('.') {
                    continue;
                }
                walk(
                    &path,
                    json_tail,
                    expected_notebook_id,
                    canon_keep_json,
                    canon_keep_md,
                    depth + 1,
                );
            } else if meta.is_file()
                && name.ends_with(json_tail)
                && !is_same_canonical_path(&path, Some(canon_keep_json))
            {
                let Ok(raw) = fs::read_to_string(&path) else {
                    continue;
                };
                if extract_notebook_id_from_json(&raw).as_deref() != Some(expected_notebook_id) {
                    continue;
                }
                let _ = fs::remove_file(&path);
                if let Some(stem) = name.strip_suffix(".inkfolio.json") {
                    let sibling_md = dir.join(format!("{stem}.md"));
                    if let Ok(md_meta) = fs::symlink_metadata(&sibling_md) {
                        if md_meta.is_file()
                            && !md_meta.file_type().is_symlink()
                            && !is_same_canonical_path(&sibling_md, canon_keep_md)
                        {
                            let _ = fs::remove_file(&sibling_md);
                        }
                    }
                }
            }
        }
    }

    walk(
        root,
        &json_tail,
        expected_notebook_id,
        &canon_keep_json,
        canon_keep_md.as_deref(),
        0,
    );
}

#[derive(Deserialize)]
struct SvgAttachment {
    name: String,
    content: String,
}

#[tauri::command]
async fn sync_notebook_files(
    app: tauri::AppHandle,
    base_name: String,
    json_content: String,
    md_content: String,
    svg_attachments: Option<Vec<SvgAttachment>>,
    folder_segments: Option<Vec<String>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = read_sync_config(&app)?;
        let sync_dir = cfg
            .sync_dir
            .ok_or_else(|| "Chưa cấu hình thư mục đồng bộ".to_string())?;

        let sync_root = Path::new(&sync_dir);
        reject_unc_or_device_path(sync_root)?;
        let canon_root = fs::canonicalize(sync_root)
            .map_err(|e| format!("Không thể xác thực thư mục đồng bộ: {e}"))?;
        reject_unc_or_device_path(&canon_root)?;

        let mut target_dir = canon_root.clone();
        if let Some(segments) = folder_segments {
            for seg in segments.into_iter().take(8) {
                let clean = seg.trim();
                if is_safe_folder_segment(clean) {
                    target_dir.push(clean);
                    reject_if_symlink(&target_dir)?;
                }
            }
        }
        fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
        let canon_target = fs::canonicalize(&target_dir)
            .map_err(|e| format!("Không thể xác thực thư mục đích đồng bộ: {e}"))?;
        if !canon_target.starts_with(&canon_root) {
            return Err("Thư mục đồng bộ nằm ngoài thư mục gốc cho phép".to_string());
        }

        write_sync_pair(&canon_target, &base_name, &json_content, &md_content)?;

        if let Some(expected_notebook_id) = extract_notebook_id_from_json(&json_content) {
            if let Some((_, id_suffix)) = base_name.rsplit_once('-') {
                if (4..=12).contains(&id_suffix.len())
                    && id_suffix.bytes().all(|b| b.is_ascii_alphanumeric())
                {
                    let keep_json = canon_target.join(format!("{base_name}.inkfolio.json"));
                    let keep_md = canon_target.join(format!("{base_name}.md"));
                    cleanup_stale_synced_copies(
                        &canon_root,
                        id_suffix,
                        &expected_notebook_id,
                        &keep_json,
                        &keep_md,
                    );
                }
            }
        }

        if let Some(attachments) = svg_attachments {
            if !attachments.is_empty() {
                let att_dir = canon_root.join("attachments");
                reject_if_symlink(&att_dir)?;
                fs::create_dir_all(&att_dir).map_err(|e| e.to_string())?;
                let canon_att_dir = fs::canonicalize(&att_dir)
                    .map_err(|e| format!("Không thể xác thực thư mục đính kèm: {e}"))?;
                if !canon_att_dir.starts_with(&canon_root) {
                    return Err("Thư mục đính kèm nằm ngoài thư mục gốc cho phép".to_string());
                }
                for att in attachments {
                    let valid = att.name.strip_suffix(".svg").is_some_and(|stem| {
                        !stem.is_empty()
                            && stem
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                    });
                    if !valid || att.content.is_empty() {
                        continue;
                    }
                    let target = canon_att_dir.join(&att.name);
                    write_file_atomic(&target, att.content.as_bytes())?;
                }
            }
        }

        Ok(sync_dir)
    })
    .await
    .map_err(|e| format!("Tác vụ đồng bộ sổ thất bại: {e}"))?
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

fn validate_export_extension(target: &Path) -> Result<(), String> {
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_EXPORT_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Định dạng tệp xuất không được hỗ trợ: .{ext}"));
    }
    Ok(())
}

fn normalize_approved_write_path(target: &Path) -> Result<PathBuf, String> {
    reject_unc_or_device_path(target)?;
    validate_export_extension(target)?;
    reject_if_symlink(target)?;
    let file_name = target
        .file_name()
        .filter(|n| !n.is_empty() && *n != "." && *n != "..")
        .ok_or_else(|| "Tên tệp xuất không hợp lệ".to_string())?;
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Thư mục lưu tệp không hợp lệ".to_string())?;
    reject_if_symlink(parent)?;
    let canon_parent = fs::canonicalize(parent)
        .map_err(|e| format!("Không thể xác thực thư mục lưu tệp: {e}"))?;
    reject_unc_or_device_path(&canon_parent)?;
    if !canon_parent.is_dir() {
        return Err("Thư mục lưu tệp không tồn tại".to_string());
    }
    let normalized = canon_parent.join(file_name);
    if target.exists() {
        let canon_existing = fs::canonicalize(target)
            .map_err(|e| format!("Không thể xác thực tệp đích: {e}"))?;
        if canon_existing != normalized {
            return Err("Tệp đích không khớp với thư mục được chọn".to_string());
        }
    }
    Ok(normalized)
}

#[tauri::command]
async fn pick_export_file_dialog(
    app: tauri::AppHandle,
    default_filename: String,
    filter_name: String,
    filter_extensions: Vec<String>,
) -> Result<Option<String>, String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, default_filename, filter_name, filter_extensions);
        Err("Hộp thoại lưu tệp chỉ khả dụng trên Desktop".to_string())
    }
    #[cfg(desktop)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let mut dialog = app
                .dialog()
                .file()
                .set_title("Chọn nơi lưu tệp")
                .set_file_name(&default_filename);
            let clean_exts: Vec<String> = filter_extensions
                .iter()
                .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|e| ALLOWED_EXPORT_EXTENSIONS.contains(&e.as_str()))
                .collect();
            if !clean_exts.is_empty() {
                let ext_refs: Vec<&str> = clean_exts.iter().map(String::as_str).collect();
                let name = if filter_name.trim().is_empty() {
                    "Export"
                } else {
                    filter_name.trim()
                };
                dialog = dialog.add_filter(name, &ext_refs);
            }
            let Some(file_path) = dialog.blocking_save_file() else {
                return Ok(None);
            };
            let raw_path = file_path
                .into_path()
                .map_err(|e| format!("Không thể đọc đường dẫn tệp đã chọn: {e}"))?;
            let canon_target = normalize_approved_write_path(&raw_path)?;
            app.state::<ApprovedPaths>()
                .approve_write_path(canon_target.clone());
            Ok(Some(display_path_string(&canon_target)))
        })
        .await
        .map_err(|e| format!("Tác vụ chọn nơi lưu tệp thất bại: {e}"))?
    }
}

#[tauri::command]
async fn pick_import_files_dialog(
    app: tauri::AppHandle,
    title: String,
    filter_name: String,
    extensions: Vec<String>,
    multiple: bool,
) -> Result<Vec<String>, String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, title, filter_name, extensions, multiple);
        Err("Hộp thoại mở tệp chỉ khả dụng trên Desktop".to_string())
    }
    #[cfg(desktop)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let dialog_title = if title.trim().is_empty() {
                "Chọn tệp để nhập"
            } else {
                title.trim()
            };
            let mut dialog = app.dialog().file().set_title(dialog_title);
            let clean_exts: Vec<String> = extensions
                .iter()
                .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|e| !e.is_empty() && e.bytes().all(|b| b.is_ascii_alphanumeric()))
                .collect();
            if !clean_exts.is_empty() {
                let ext_refs: Vec<&str> = clean_exts.iter().map(String::as_str).collect();
                let name = if filter_name.trim().is_empty() {
                    "Supported Files"
                } else {
                    filter_name.trim()
                };
                dialog = dialog.add_filter(name, &ext_refs);
            }
            let picked: Vec<PathBuf> = if multiple {
                dialog
                    .blocking_pick_files()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|fp| fp.into_path().ok())
                    .collect()
            } else {
                dialog
                    .blocking_pick_file()
                    .and_then(|fp| fp.into_path().ok())
                    .into_iter()
                    .collect()
            };
            let approved = app.state::<ApprovedPaths>();
            let mut out = Vec::with_capacity(picked.len());
            for raw_path in picked {
                let canon = canonicalize_existing_read_file(&raw_path)?;
                approved.approve_read_path(canon.clone());
                out.push(display_path_string(&canon));
            }
            Ok(out)
        })
        .await
        .map_err(|e| format!("Tác vụ chọn tệp nhập thất bại: {e}"))?
    }
}

pub(crate) fn write_exported_file_sync(path: String, data_base64: String) -> Result<String, String> {
    use base64::Engine as _;
    let target = Path::new(&path);
    reject_unc_or_device_path(target)?;
    validate_export_extension(target)?;
    reject_if_symlink(target)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Lỗi giải mã dữ liệu xuất: {e}"))?;
    let file_name = target
        .file_name()
        .filter(|n| !n.is_empty() && *n != "." && *n != "..")
        .ok_or_else(|| "Tên tệp xuất không hợp lệ".to_string())?;
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Thư mục lưu tệp không hợp lệ".to_string())?;
    reject_if_symlink(parent)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục lưu: {e}"))?;
    }
    let canon_parent = fs::canonicalize(parent)
        .map_err(|e| format!("Không thể xác thực thư mục lưu: {e}"))?;
    reject_unc_or_device_path(&canon_parent)?;
    let canon_target = canon_parent.join(file_name);
    write_file_atomic(&canon_target, &bytes).map_err(|e| format!("Không thể ghi tệp: {e}"))?;
    Ok(display_path_string(&canon_target))
}

#[tauri::command]
async fn write_exported_file(
    app: tauri::AppHandle,
    path: String,
    data_base64: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canon_target = normalize_approved_write_path(Path::new(&path))?;
        if !app.state::<ApprovedPaths>().take_write_path(&canon_target) {
            return Err(
                "Đường dẫn lưu tệp chưa được người dùng xác nhận qua hộp thoại lưu".to_string(),
            );
        }
        write_exported_file_sync(display_path_string(&canon_target), data_base64)
    })
    .await
    .map_err(|e| format!("Tác vụ xuất tệp thất bại: {e}"))?
}

#[tauri::command]
async fn list_synced_notebooks(app: tauri::AppHandle) -> Result<Vec<SyncedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = read_sync_config(&app)?;
        let Some(sync_dir) = cfg.sync_dir else {
            return Ok(Vec::new());
        };

        read_synced_files_in_dir(Path::new(&sync_dir))
    })
    .await
    .map_err(|e| format!("Tác vụ đọc danh sách sổ thất bại: {e}"))?
}

#[tauri::command]
async fn list_synced_notebook_entries(app: tauri::AppHandle) -> Result<Vec<SyncedFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = read_sync_config(&app)?;
        let Some(sync_dir) = cfg.sync_dir else {
            return Ok(Vec::new());
        };

        list_synced_entries_in_dir(Path::new(&sync_dir))
    })
    .await
    .map_err(|e| format!("Tác vụ liệt kê tệp đồng bộ thất bại: {e}"))?
}

#[tauri::command]
async fn read_synced_notebook_file(app: tauri::AppHandle, rel_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = read_sync_config(&app)?;
        let sync_dir = cfg
            .sync_dir
            .ok_or_else(|| "Chưa cấu hình thư mục đồng bộ".to_string())?;

        read_synced_file_by_rel_path(Path::new(&sync_dir), &rel_path)
    })
    .await
    .map_err(|e| format!("Tác vụ đọc tệp đồng bộ thất bại: {e}"))?
}

fn has_unsafe_external_url_chars(value: &str) -> bool {
    value
        .bytes()
        .any(|b| b <= 0x20 || b == 0x7f || matches!(b, b'"' | b'\\' | b'<' | b'>'))
}

pub(crate) fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 8192 {
        return Err("Đường dẫn ngoài không hợp lệ".to_string());
    }
    if has_unsafe_external_url_chars(trimmed) {
        return Err("Đường dẫn ngoài chứa ký tự không hợp lệ".to_string());
    }
    let parsed = tauri::Url::parse(trimmed)
        .map_err(|_| "Đường dẫn ngoài không đúng định dạng URL".to_string())?;
    match parsed.scheme() {
        "http" | "https" => {
            if parsed.host_str().is_none_or(|h| h.is_empty()) {
                return Err("Đường dẫn ngoài thiếu tên miền hợp lệ".to_string());
            }
        }
        "mailto" => {
            if parsed.path().trim().is_empty() && parsed.query().is_none() {
                return Err("Liên kết mailto không có địa chỉ đích".to_string());
            }
        }
        _ => {
            return Err("Chỉ cho phép mở liên kết http://, https:// hoặc mailto:".to_string());
        }
    }
    let normalized = parsed.as_str().to_string();
    if normalized.len() > 8192 || has_unsafe_external_url_chars(&normalized) {
        return Err("Đường dẫn ngoài không hợp lệ sau khi chuẩn hóa".to_string());
    }
    Ok(normalized)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_url(&url)?;

    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let verb: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
        let target: Vec<u16> = OsStr::new(&validated).encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(verb.as_ptr()),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            return Err(format!("Không thể mở liên kết ngoài (mã lỗi {})", res.0 as isize));
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(validated)
            .spawn()
            .map_err(|e| format!("Không thể mở liên kết ngoài: {e}"))?;
        Ok(())
    }

    #[cfg(all(
        unix,
        not(target_os = "macos"),
        not(target_os = "android"),
        not(target_os = "ios")
    ))]
    {
        std::process::Command::new("xdg-open")
            .arg(validated)
            .spawn()
            .map_err(|e| format!("Không thể mở liên kết ngoài: {e}"))?;
        Ok(())
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = validated;
        Err("Mở liên kết ngoài qua lệnh desktop không hỗ trợ trên di động".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    builder
        .manage(ApprovedPaths::default())
        .invoke_handler(tauri::generate_handler![
            get_sync_dir,
            pick_sync_dir_dialog,
            set_sync_dir,
            sync_notebook_files,
            pick_export_file_dialog,
            pick_import_files_dialog,
            write_exported_file,
            list_synced_notebooks,
            list_synced_notebook_entries,
            read_synced_notebook_file,
            ink_import::import_ms_journal_ink_path,
            ink_import::read_local_file_bytes,
            windows_ocr::is_windows_ocr_available,
            windows_ocr::run_windows_ocr,
            windows_clipboard::write_png_to_windows_clipboard,
            keychain::is_keychain_available,
            keychain::keychain_get_secret,
            keychain::keychain_set_secret,
            keychain::keychain_delete_secret,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running InkFolio Tauri application");
}

#[cfg(test)]
mod tests {
    use super::{
        cleanup_stale_synced_copies, is_safe_folder_segment, list_synced_entries_in_dir,
        read_synced_file_by_rel_path, read_synced_files_in_dir, reject_unc_or_device_path,
        validate_external_url, validate_sync_base_name, write_exported_file_sync,
        write_file_atomic, write_sync_pair, ApprovedPaths,
    };
    use base64::Engine as _;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn validates_external_urls_strictly() {
        assert_eq!(
            validate_external_url("https://github.com/melowmolly2/inkfolio").unwrap(),
            "https://github.com/melowmolly2/inkfolio"
        );
        assert_eq!(
            validate_external_url("mailto:test@example.com?subject=Bug").unwrap(),
            "mailto:test@example.com?subject=Bug"
        );
        // Reject argument injection, control chars, quotes, backslashes, spaces, missing host, non-http schemes
        assert!(validate_external_url("https://").is_err());
        assert!(validate_external_url("http://").is_err());
        assert!(validate_external_url("mailto:").is_err());
        assert!(validate_external_url("https://example.com\" --flag").is_err());
        assert!(validate_external_url("https://example.com/a b").is_err());
        assert!(validate_external_url("https://example.com\\cmd").is_err());
        assert!(validate_external_url("https://example.com/\x07bell").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///C:/Windows/win.ini").is_err());
    }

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

        let entries = list_synced_entries_in_dir(&dir).expect("list synced entries");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].rel_path, "native-sync-demo.inkfolio.json");
        assert_eq!(
            read_synced_file_by_rel_path(&dir, &entries[0].rel_path).expect("read by rel path"),
            "{\"format\":\"inkfolio-v1\"}"
        );
        assert!(read_synced_file_by_rel_path(&dir, "../escape.inkfolio.json").is_err());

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
            assert!(write_exported_file_sync(bad_path.to_string_lossy().into_owned(), b64.clone()).is_err());
            assert!(!bad_path.exists());
        }

        let ok_path = dir.join("export.json");
        write_exported_file_sync(ok_path.to_string_lossy().into_owned(), b64)
            .expect("write allowed export file");
        assert_eq!(fs::read_to_string(&ok_path).expect("read exported json"), "{\"ok\":true}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_file_atomic_creates_and_overwrites_without_leaving_temp_files() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_atomic_test_{nonce}"));
        fs::create_dir_all(&dir).expect("create temp atomic dir");
        let target = dir.join("note.json");

        write_file_atomic(&target, b"v1").expect("write v1");
        assert_eq!(fs::read_to_string(&target).expect("read v1"), "v1");

        write_file_atomic(&target, b"version-2").expect("overwrite v2");
        assert_eq!(fs::read_to_string(&target).expect("read v2"), "version-2");

        let remaining: Vec<String> = fs::read_dir(&dir)
            .expect("read dir")
            .filter_map(Result::ok)
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert_eq!(remaining, vec!["note.json".to_string()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_unc_paths_and_enforces_approved_paths_state() {
        assert!(reject_unc_or_device_path(Path::new(r"\\attacker\share\file.json")).is_err());
        assert!(reject_unc_or_device_path(Path::new(r"\\?\UNC\attacker\share\file.json")).is_err());
        assert!(reject_unc_or_device_path(Path::new(r"\\.\COM1")).is_err());
        let b64 = base64::engine::general_purpose::STANDARD.encode(b"{}");
        assert!(write_exported_file_sync(r"\\attacker\share\file.json".to_string(), b64).is_err());

        let state = ApprovedPaths::default();
        let sample = PathBuf::from("C:/tmp/sample.json");
        assert!(!state.take_write_path(&sample));
        state.approve_write_path(sample.clone());
        assert!(state.take_write_path(&sample));
        // One-shot consumption for write paths
        assert!(!state.take_write_path(&sample));

        let dir = PathBuf::from("C:/tmp/sync");
        assert!(!state.is_sync_dir_approved(&dir));
        state.approve_sync_dir(dir.clone());
        assert!(state.is_sync_dir_approved(&dir));

        let read_file = PathBuf::from("C:/tmp/in.ink");
        assert!(!state.is_read_path_approved(&read_file));
        state.approve_read_path(read_file.clone());
        assert!(state.is_read_path_approved(&read_file));
    }

    #[test]
    fn validates_external_urls() {
        assert!(super::validate_external_url("https://github.com/melowmolly2/inkfolio").is_ok());
        assert!(super::validate_external_url("http://example.com/a?x=1&y=2").is_ok());
        assert!(super::validate_external_url("mailto:minhchuantom@gmail.com?subject=Bug").is_ok());
        assert!(super::validate_external_url("  HTTPS://x.com/melowmolly69  ").is_ok());
        assert!(super::validate_external_url("").is_err());
        assert!(super::validate_external_url("file:///C:/Windows/win.ini").is_err());
        assert!(super::validate_external_url("javascript:alert(1)").is_err());
        assert!(super::validate_external_url("https://example.com\nfoo").is_err());
    }

    #[test]
    fn validates_safe_folder_segments() {
        assert!(is_safe_folder_segment("Work"));
        assert!(is_safe_folder_segment("Math 101"));
        assert!(!is_safe_folder_segment(""));
        assert!(!is_safe_folder_segment("attachments"));
        assert!(!is_safe_folder_segment("Attachments"));
        assert!(!is_safe_folder_segment(".hidden"));
        assert!(!is_safe_folder_segment("trailing."));
        assert!(!is_safe_folder_segment("CON"));
        assert!(!is_safe_folder_segment("nul.txt"));
        assert!(!is_safe_folder_segment("COM1"));
        assert!(!is_safe_folder_segment("LPT9"));
    }

    #[test]
    fn cleanup_stale_synced_copies_only_deletes_matching_notebook_id_and_preserves_unrelated_notes() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_cleanup_test_{nonce}"));
        let sub = dir.join("Work");
        fs::create_dir_all(&sub).expect("create temp dirs");

        // Stale copy of nb-2026 in root
        write_sync_pair(
            &dir,
            "old-title-2026",
            r#"{"format":"inkfolio-v1","notebook":{"id":"nb-2026","title":"Old"}}"#,
            "# Old\n",
        )
        .expect("write stale copy");

        // Unrelated notebook sharing the same -2026 suffix
        write_sync_pair(
            &dir,
            "other-note-2026",
            r#"{"format":"inkfolio-v1","notebook":{"id":"nb-other-999","title":"Other"}}"#,
            "# Other\n",
        )
        .expect("write unrelated notebook");

        // Unrelated standalone Obsidian markdown note sharing -2026 suffix
        fs::write(dir.join("lecture-2026.md"), "# User Obsidian Note\n")
            .expect("write obsidian note");

        // Current synced copy of nb-2026 in Work/
        write_sync_pair(
            &sub,
            "new-title-2026",
            r#"{"format":"inkfolio-v1","notebook":{"id":"nb-2026","title":"New"}}"#,
            "# New\n",
        )
        .expect("write current copy");

        let keep_json = sub.join("new-title-2026.inkfolio.json");
        let keep_md = sub.join("new-title-2026.md");
        cleanup_stale_synced_copies(&dir, "2026", "nb-2026", &keep_json, &keep_md);

        // Stale copy removed
        assert!(!dir.join("old-title-2026.inkfolio.json").exists());
        assert!(!dir.join("old-title-2026.md").exists());
        // Current copy preserved (no self-delete)
        assert!(keep_json.exists());
        assert!(keep_md.exists());
        // Unrelated notebook and user Obsidian note preserved
        assert!(dir.join("other-note-2026.inkfolio.json").exists());
        assert!(dir.join("other-note-2026.md").exists());
        assert!(dir.join("lecture-2026.md").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
