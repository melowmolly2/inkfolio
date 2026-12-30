use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine};
use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const MAX_RASTER_BUDGET_BYTES: usize = 180 * 1024 * 1024;
const MAX_READ_BYTES: u64 = 150 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkPoint {
    pub x: f64,
    pub y: f64,
    pub pressure: f64,
    pub tilt_x: f64,
    pub tilt_y: f64,
    pub t: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkBBox {
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkStroke {
    pub id: String,
    pub tool: String,
    pub color: String,
    pub size: f64,
    pub opacity: f64,
    pub points: Vec<NativeInkPoint>,
    pub bbox: NativeInkBBox,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkImageBlock {
    pub id: String,
    pub asset_id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkAsset {
    pub id: String,
    pub mime_type: String,
    pub name: String,
    pub data_base64: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkPage {
    pub width: f64,
    pub height: f64,
    pub template: String,
    pub line_spacing: f64,
    pub strokes: Vec<NativeInkStroke>,
    pub image_blocks: Vec<NativeInkImageBlock>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInkPayload {
    pub title: String,
    pub cover_color: String,
    pub default_template: String,
    pub pages: Vec<NativeInkPage>,
    pub assets: Vec<NativeInkAsset>,
    pub omitted_rasters: usize,
}

struct ParsedStyle {
    color: String,
    size: f64,
    opacity: f64,
    tool: &'static str,
}

type Affine2D = [f64; 6];

fn read_varint(buf: &[u8], start_pos: usize) -> (usize, usize) {
    let mut val: u64 = 0;
    let mut shift: u32 = 0;
    let mut pos = start_pos;
    while pos < buf.len() && shift < 63 {
        let byte = buf[pos];
        pos += 1;
        val |= u64::from(byte & 0x7f) << shift;
        if (byte & 0x80) == 0 {
            break;
        }
        shift += 7;
    }
    (val as usize, pos)
}

fn read_f32_le(buf: &[u8], pos: usize) -> f64 {
    if pos + 4 > buf.len() {
        return 0.0;
    }
    f32::from_le_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]) as f64
}

fn is_png(bytes: &[u8]) -> bool {
    bytes.len() > 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47
}

fn is_jpeg(bytes: &[u8]) -> bool {
    bytes.len() > 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff
}

fn map_journal_template(page_type_id: i64, style_id: &str) -> &'static str {
    if page_type_id == 2 {
        return "blank";
    }
    let upper = style_id.to_ascii_uppercase();
    if upper.starts_with("C07") {
        "dot"
    } else {
        "ruled"
    }
}

fn parse_ms_journal_ink_blob(raw: &[u8], page_idx: usize) -> Vec<NativeInkStroke> {
    if raw.len() < 24 {
        return Vec::new();
    }

    // Strip 2-byte framing markers inserted every 255 bytes (253 payload + 2 framing)
    let mut clean = Vec::with_capacity(raw.len());
    for chunk in raw.chunks(255) {
        let payload_len = chunk.len().min(253);
        clean.extend_from_slice(&chunk[..payload_len]);
    }

    if clean.len() < 24 {
        return Vec::new();
    }

    let mut pos = 18;
    let (style_count_raw, next_pos) = read_varint(&clean, pos);
    pos = next_pos;
    let style_count = style_count_raw.min(256);

    let mut styles = Vec::with_capacity(style_count);
    for _ in 0..style_count {
        if pos + 46 > clean.len() {
            break;
        }
        let flags = clean[pos];
        let a = clean[pos + 1];
        let r = clean[pos + 2];
        let g = clean[pos + 3];
        let b = clean[pos + 4];
        let w = read_f32_le(&clean, pos + 5);
        let hex = format!("#{r:02x}{g:02x}{b:02x}");
        let is_highlighter = (flags & 0x02) != 0;

        styles.push(ParsedStyle {
            color: hex,
            size: if is_highlighter {
                (if w > 0.0 { w } else { 18.0 } * 0.45).clamp(4.0, 18.0)
            } else {
                (if w > 0.0 { w } else { 2.0 } * 1.35).clamp(1.8, 12.0)
            },
            opacity: if is_highlighter {
                0.42
            } else if a > 0 {
                (f64::from(a) / 255.0).max(0.25)
            } else {
                1.0
            },
            tool: if is_highlighter {
                "highlighter"
            } else {
                "ballpoint"
            },
        });
        pos += 46;
    }

    let (xform_count_raw, next_pos) = read_varint(&clean, pos);
    pos = next_pos;
    let xform_count = xform_count_raw.min(256);

    let mut xforms: Vec<Affine2D> = Vec::with_capacity(xform_count);
    for _ in 0..xform_count {
        if pos + 24 > clean.len() {
            break;
        }
        xforms.push([
            read_f32_le(&clean, pos),
            read_f32_le(&clean, pos + 4),
            read_f32_le(&clean, pos + 8),
            read_f32_le(&clean, pos + 12),
            read_f32_le(&clean, pos + 16),
            read_f32_le(&clean, pos + 20),
        ]);
        pos += 24;
    }

    let (stroke_count_raw, next_pos) = read_varint(&clean, pos);
    pos = next_pos;
    let stroke_count = stroke_count_raw.min(50_000);

    let t_base = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let mut strokes = Vec::with_capacity(stroke_count.min(4096));

    for s in 0..stroke_count {
        if pos + 8 >= clean.len() {
            break;
        }
        let (id_val, p1) = read_varint(&clean, pos);
        let (style_idx, p2) = read_varint(&clean, p1);
        let (xform_idx, p3) = read_varint(&clean, p2);
        pos = p3;

        if pos >= clean.len() {
            break;
        }
        let _point_format = clean[pos];
        pos += 1;
        let (_dur, p4) = read_varint(&clean, pos);
        let (_ts, p5) = read_varint(&clean, p4);
        let (pt_count, p6) = read_varint(&clean, p5);
        pos = p6;

        let stride = 28usize;
        let needed = pt_count.saturating_mul(stride);
        if pt_count == 0 || pt_count > 50_000 || pos + needed > clean.len() {
            break;
        }

        let style = styles.get(style_idx);
        let color = style.map(|st| st.color.clone()).unwrap_or_else(|| "#18181b".to_string());
        let size = style.map(|st| st.size).unwrap_or(2.8);
        let opacity = style.map(|st| st.opacity).unwrap_or(1.0);
        let tool = style.map(|st| st.tool).unwrap_or("ballpoint");
        let xf = xforms.get(xform_idx);

        let mut points: Vec<NativeInkPoint> = Vec::with_capacity(pt_count.min(256));
        let mut last_x = 0.0f64;
        let mut last_y = 0.0f64;
        let mut last_p = 0.5f64;
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;

        for k in 0..pt_count {
            let p_off = pos + k * stride;
            let rx = read_f32_le(&clean, p_off);
            let ry = read_f32_le(&clean, p_off + 4);
            let rp = read_f32_le(&clean, p_off + 8);
            let tx = read_f32_le(&clean, p_off + 12);
            let ty = read_f32_le(&clean, p_off + 16);

            let (x, y) = if let Some(m) = xf {
                (rx * m[0] + ry * m[2] + m[4], rx * m[1] + ry * m[3] + m[5])
            } else {
                (rx, ry)
            };

            if !x.is_finite() || !y.is_finite() {
                continue;
            }

            let pressure = if rp.is_finite() {
                rp.clamp(0.05, 1.0)
            } else {
                0.5
            };

            if !points.is_empty() && k + 1 < pt_count {
                let dx = x - last_x;
                let dy = y - last_y;
                if dx * dx + dy * dy < 0.64 && (pressure - last_p).abs() <= 0.12 {
                    continue;
                }
            }

            last_x = x;
            last_y = y;
            last_p = pressure;
            if x < min_x {
                min_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if x > max_x {
                max_x = x;
            }
            if y > max_y {
                max_y = y;
            }

            points.push(NativeInkPoint {
                x,
                y,
                pressure,
                tilt_x: if tx.is_finite() { tx } else { 0.0 },
                tilt_y: if ty.is_finite() { ty } else { 0.0 },
                t: t_base + (k as i64) * 12,
            });
        }
        pos += needed;

        if !points.is_empty() {
            let pad = (size * 2.0).max(8.0);
            strokes.push(NativeInkStroke {
                id: format!("ink-{page_idx}-{id_val}-{s}"),
                tool: tool.to_string(),
                color,
                size,
                opacity,
                points,
                bbox: NativeInkBBox {
                    min_x: min_x - pad,
                    min_y: min_y - pad,
                    max_x: max_x + pad,
                    max_y: max_y + pad,
                },
            });
        }
    }

    strokes
}

#[derive(Clone, PartialEq, Eq, Hash)]
enum SqlId {
    Blob(Vec<u8>),
    Text(String),
}

impl SqlId {
    fn from_row(row: &rusqlite::Row<'_>, idx: usize) -> rusqlite::Result<Self> {
        match row.get_ref(idx)? {
            rusqlite::types::ValueRef::Blob(b) => Ok(SqlId::Blob(b.to_vec())),
            rusqlite::types::ValueRef::Text(t) => {
                Ok(SqlId::Text(String::from_utf8_lossy(t).into_owned()))
            }
            rusqlite::types::ValueRef::Integer(i) => Ok(SqlId::Text(i.to_string())),
            _ => Err(rusqlite::Error::InvalidColumnType(
                idx,
                "id".to_string(),
                rusqlite::types::Type::Blob,
            )),
        }
    }

    fn as_sql_param(&self) -> &dyn rusqlite::ToSql {
        match self {
            SqlId::Blob(b) => b,
            SqlId::Text(s) => s,
        }
    }

    fn to_hex_label(&self) -> String {
        match self {
            SqlId::Blob(bytes) => {
                let mut out = String::with_capacity(bytes.len() * 2);
                for b in bytes {
                    let _ = write!(&mut out, "{b:02X}");
                }
                out
            }
            SqlId::Text(s) => s.clone(),
        }
    }
}

struct EmbeddedRect {
    owner_id: SqlId,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[tauri::command]
pub async fn import_ms_journal_ink_path(
    app: tauri::AppHandle,
    path: String,
) -> Result<NativeInkPayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canon = crate::canonicalize_existing_read_file(Path::new(&path))?;
        if !app.state::<crate::ApprovedPaths>().is_read_path_approved(&canon) {
            return Err(
                "Đường dẫn tệp .ink chưa được người dùng chọn qua hộp thoại mở tệp".to_string(),
            );
        }
        import_ms_journal_ink_path_sync(crate::display_path_string(&canon))
    })
    .await
    .map_err(|e| format!("Tác vụ nhập tệp .ink thất bại: {e}"))?
}

fn import_ms_journal_ink_path_sync(path: String) -> Result<NativeInkPayload, String> {
    let target = Path::new(&path);
    crate::reject_unc_or_device_path(target)?;
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "ink" {
        return Err("Chỉ hỗ trợ tệp Microsoft Journal (.ink)".to_string());
    }
    let canon = crate::canonicalize_existing_read_file(target)
        .map_err(|e| format!("Đường dẫn tệp .ink không hợp lệ: {e}"))?;

    let conn = Connection::open_with_flags(&canon, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Không thể mở file .ink: {e}"))?;

    let mut cover_color = "#2563eb".to_string();
    if let Ok(raw_color) = conn.query_row::<String, _, _>("SELECT color FROM metadata LIMIT 1", [], |r| r.get(0)) {
        if raw_color.starts_with('#')
            && raw_color[1..].bytes().all(|b| b.is_ascii_hexdigit())
        {
            if raw_color.len() == 9 {
                cover_color = format!("#{}", &raw_color[3..]);
            } else if raw_color.len() == 7 {
                cover_color = raw_color;
            }
        }
    }

    let mut pages_stmt = conn
        .prepare("SELECT id, page_order, page_type_id, style_id FROM pages ORDER BY page_order ASC")
        .map_err(|e| format!("File .ink thiếu bảng pages: {e}"))?;
    let page_rows = pages_stmt
        .query_map([], |row| {
            Ok((
                SqlId::from_row(row, 0)?,
                row.get::<_, i64>(2).unwrap_or(0),
                row.get::<_, String>(3).unwrap_or_default(),
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect::<Vec<_>>();

    let mut pdf_by_page: HashMap<SqlId, Vec<EmbeddedRect>> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT page_id, pdf_page_id, x, y, width, height FROM pdf_pages") {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                SqlId::from_row(row, 0)?,
                EmbeddedRect {
                    owner_id: SqlId::from_row(row, 1)?,
                    x: row.get::<_, f64>(2).unwrap_or(0.0),
                    y: row.get::<_, f64>(3).unwrap_or(0.0),
                    width: row.get::<_, f64>(4).unwrap_or(644.0),
                    height: row.get::<_, f64>(5).unwrap_or(912.0),
                },
            ))
        }) {
            for (page_id, rect) in rows.flatten() {
                pdf_by_page.entry(page_id).or_default().push(rect);
            }
        }
    }

    let mut objects_by_page: HashMap<SqlId, Vec<EmbeddedRect>> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT page_id, id, x, y, width, height FROM content_objects") {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                SqlId::from_row(row, 0)?,
                EmbeddedRect {
                    owner_id: SqlId::from_row(row, 1)?,
                    x: row.get::<_, f64>(2).unwrap_or(40.0),
                    y: row.get::<_, f64>(3).unwrap_or(40.0),
                    width: row.get::<_, f64>(4).unwrap_or(300.0),
                    height: row.get::<_, f64>(5).unwrap_or(200.0),
                },
            ))
        }) {
            for (page_id, rect) in rows.flatten() {
                objects_by_page.entry(page_id).or_default().push(rect);
            }
        }
    }

    // Bind raw BLOB/TEXT owner_id directly so SQLite can utilize indexes on blobs(owner_id)
    let mut ink_stmt = conn
        .prepare("SELECT bytes FROM blobs WHERE owner_id = ?1 AND ordinal = 2 LIMIT 1")
        .map_err(|e| e.to_string())?;
    let mut raster_stmt = conn
        .prepare("SELECT bytes FROM blobs WHERE owner_id = ?1 AND ordinal IN (0, 1) ORDER BY ordinal ASC LIMIT 1")
        .map_err(|e| e.to_string())?;

    let mut run_id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    if run_id == 0 {
        run_id = 1;
    }
    let mut pages = Vec::with_capacity(page_rows.len());
    let mut assets = Vec::new();
    let mut total_raster_bytes = 0usize;
    let mut omitted_rasters = 0usize;
    let mut asset_seq = 0usize;

    for (idx, (page_id, page_type_id, style_id)) in page_rows.iter().enumerate() {
        let strokes = match ink_stmt.query_row(params![page_id.as_sql_param()], |r| r.get::<_, Vec<u8>>(0)) {
            Ok(bytes) => parse_ms_journal_ink_blob(&bytes, idx),
            Err(_) => Vec::new(),
        };

        let mut image_blocks = Vec::new();
        let mut try_attach =
            |owner_id: &SqlId, x: f64, y: f64, width: f64, height: f64| -> Option<NativeInkImageBlock> {
                let bytes = raster_stmt
                    .query_row(params![owner_id.as_sql_param()], |r| r.get::<_, Vec<u8>>(0))
                    .ok()?;
                let mime = if is_png(&bytes) {
                    "image/png"
                } else if is_jpeg(&bytes) {
                    "image/jpeg"
                } else {
                    return None;
                };
                if total_raster_bytes + bytes.len() > MAX_RASTER_BUDGET_BYTES {
                    omitted_rasters += 1;
                    return None;
                }
                total_raster_bytes += bytes.len();
                asset_seq += 1;
                let asset_id = format!("ink-native-{run_id}-{idx}-{asset_seq}");
                let ext = if mime == "image/jpeg" { "jpg" } else { "png" };
                assets.push(NativeInkAsset {
                    id: asset_id.clone(),
                    mime_type: mime.to_string(),
                    name: format!("{}.{ext}", owner_id.to_hex_label()),
                    data_base64: BASE64_STD.encode(&bytes),
                });
                Some(NativeInkImageBlock {
                    id: format!("ib-native-{run_id}-{idx}-{asset_seq}"),
                    asset_id,
                    x,
                    y,
                    width,
                    height,
                })
            };

        if let Some(pdfs) = pdf_by_page.get(page_id) {
            for rect in pdfs {
                if let Some(ib) = try_attach(&rect.owner_id, rect.x, rect.y, rect.width, rect.height) {
                    image_blocks.push(ib);
                }
            }
        }
        if let Some(objs) = objects_by_page.get(page_id) {
            for rect in objs {
                if let Some(ib) = try_attach(&rect.owner_id, rect.x, rect.y, rect.width, rect.height) {
                    image_blocks.push(ib);
                }
            }
        }

        if strokes.is_empty() && image_blocks.is_empty() {
            if let Some(ib) = try_attach(page_id, 0.0, 0.0, 816.0, 1056.0) {
                image_blocks.push(ib);
            }
        }

        let mut max_x = 816.0f64;
        let mut max_y = 1056.0f64;
        for s in &strokes {
            if s.bbox.max_x + 32.0 > max_x {
                max_x = (s.bbox.max_x + 32.0).ceil();
            }
            if s.bbox.max_y + 48.0 > max_y {
                max_y = (s.bbox.max_y + 48.0).ceil();
            }
        }

        pages.push(NativeInkPage {
            width: max_x.min(1400.0),
            height: max_y.min(2600.0),
            template: map_journal_template(*page_type_id, style_id).to_string(),
            line_spacing: 32.0,
            strokes,
            image_blocks,
        });
    }

    if pages.is_empty() {
        pages.push(NativeInkPage {
            width: 816.0,
            height: 1056.0,
            template: "ruled".to_string(),
            line_spacing: 32.0,
            strokes: Vec::new(),
            image_blocks: Vec::new(),
        });
    }

    let title = Path::new(&path)
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Sổ MS Journal")
        .to_string();
    let default_template = pages[0].template.clone();

    Ok(NativeInkPayload {
        title,
        cover_color,
        default_template,
        pages,
        assets,
        omitted_rasters,
    })
}

const ALLOWED_IMPORT_EXTENSIONS: &[&str] = &[
    "pdf",
    "goodnotes",
    "note",
    "sdocx",
    "xopp",
    "xoj",
    "excalidraw",
    "inkml",
    "ink",
    "json",
    "svg",
    "png",
    "jpg",
    "jpeg",
    "webp",
    "gif",
    "mp3",
    "wav",
    "m4a",
    "ogg",
    "webm",
    "md",
    "txt",
    "zip",
];

#[tauri::command]
pub async fn read_local_file_bytes(
    app: tauri::AppHandle,
    path: String,
) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canon = crate::canonicalize_existing_read_file(Path::new(&path))?;
        if !app.state::<crate::ApprovedPaths>().is_read_path_approved(&canon) {
            return Err(
                "Đường dẫn tệp chưa được người dùng chọn qua hộp thoại mở tệp".to_string(),
            );
        }
        read_local_file_bytes_sync(crate::display_path_string(&canon))
    })
    .await
    .map_err(|e| format!("Tác vụ đọc tệp thất bại: {e}"))?
}

pub(crate) fn read_local_file_bytes_sync(path: String) -> Result<Vec<u8>, String> {
    use std::io::Read as _;
    let target = Path::new(&path);
    crate::reject_unc_or_device_path(target)?;
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_IMPORT_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Định dạng tệp nhập không được hỗ trợ: .{ext}"));
    }
    let canon = crate::canonicalize_existing_read_file(target)?;
    let meta = fs::metadata(&canon).map_err(|e| format!("Không thể đọc thông tin tệp: {e}"))?;
    if meta.len() > MAX_READ_BYTES {
        return Err("Tệp vượt quá giới hạn 150 MB cho định dạng này".to_string());
    }
    let file = fs::File::open(&canon).map_err(|e| format!("Không thể mở tệp: {e}"))?;
    let mut buf = Vec::with_capacity(meta.len().min(MAX_READ_BYTES) as usize);
    file.take(MAX_READ_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Không thể đọc tệp: {e}"))?;
    if buf.len() as u64 > MAX_READ_BYTES {
        return Err("Tệp vượt quá giới hạn 150 MB cho định dạng này".to_string());
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::{
        import_ms_journal_ink_path_sync, is_jpeg, is_png, map_journal_template,
        parse_ms_journal_ink_blob, read_f32_le, read_local_file_bytes_sync, read_varint,
    };
    use rusqlite::Connection;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn test_read_varint_single_and_multibyte() {
        assert_eq!(read_varint(&[0x05, 0xff], 0), (5, 1));
        assert_eq!(read_varint(&[0xac, 0x02], 0), (300, 2));
        assert_eq!(read_varint(&[], 0), (0, 0));
    }

    #[test]
    fn test_read_f32_le_valid_and_out_of_bounds() {
        let bytes = 3.5f32.to_le_bytes();
        assert!((read_f32_le(&bytes, 0) - 3.5).abs() < 1e-6);
        assert_eq!(read_f32_le(&bytes[..2], 0), 0.0);
        assert_eq!(read_f32_le(&bytes, 2), 0.0);
    }

    #[test]
    fn test_image_magic_detectors() {
        let png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
        assert!(is_png(&png));
        assert!(!is_png(&[0x89, 0x50, 0x4e, 0x47]));

        let jpg = [0xff, 0xd8, 0xff, 0xe0];
        assert!(is_jpeg(&jpg));
        assert!(!is_jpeg(&[0xff, 0xd8, 0x00, 0x00]));
    }

    #[test]
    fn test_map_journal_template_and_corrupted_blob() {
        assert_eq!(map_journal_template(2, "C01"), "blank");
        assert_eq!(map_journal_template(1, "C07_DOT"), "dot");
        assert_eq!(map_journal_template(1, "C03"), "ruled");
        assert!(parse_ms_journal_ink_blob(&[], 0).is_empty());
        assert!(parse_ms_journal_ink_blob(&[0xff; 30], 0).is_empty());
    }

    #[test]
    fn test_read_local_file_bytes_enforces_extension_allowlist() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_import_test_{nonce}"));
        fs::create_dir_all(&dir).expect("create temp import dir");

        for bad_ext in ["exe", "ps1"] {
            let bad_path = dir.join(format!("bad.{bad_ext}"));
            fs::write(&bad_path, b"nope").expect("write bad file");
            assert!(read_local_file_bytes_sync(bad_path.to_string_lossy().into_owned()).is_err());
        }

        let ok_path = dir.join("note.json");
        fs::write(&ok_path, b"{\"hello\":\"world\"}").expect("write json file");
        let bytes = read_local_file_bytes_sync(ok_path.to_string_lossy().into_owned())
            .expect("read allowed json file");
        assert_eq!(bytes, b"{\"hello\":\"world\"}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_and_import_reject_unc_paths() {
        assert!(read_local_file_bytes_sync(r"\\attacker\share\secret.json".to_string()).is_err());
        assert!(import_ms_journal_ink_path_sync(r"\\attacker\share\note.ink".to_string()).is_err());
    }

    #[test]
    fn test_import_ms_journal_ink_reads_indexed_blob_owner_ids() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("inkfolio_rust_ink_sqlite_test_{nonce}"));
        fs::create_dir_all(&dir).expect("create temp ink dir");
        let ink_path = dir.join("sample.ink");

        let conn = Connection::open(&ink_path).expect("create temp sqlite ink");
        conn.execute_batch(
            "
            CREATE TABLE metadata (color TEXT);
            CREATE TABLE pages (id BLOB PRIMARY KEY, page_order INTEGER, page_type_id INTEGER, style_id TEXT);
            CREATE TABLE blobs (owner_id BLOB, ordinal INTEGER, bytes BLOB);
            CREATE INDEX idx_blobs_owner ON blobs(owner_id);
            ",
        )
        .expect("create ink schema");
        let page_id: Vec<u8> = vec![0xDE, 0xAD, 0xBE, 0xEF, 0x01, 0x02, 0x03, 0x04];
        let png_stub: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];
        conn.execute("INSERT INTO metadata (color) VALUES ('#FF123456')", [])
            .expect("insert metadata");
        conn.execute(
            "INSERT INTO pages (id, page_order, page_type_id, style_id) VALUES (?1, 0, 1, 'C07_DOT')",
            rusqlite::params![page_id],
        )
        .expect("insert page");
        conn.execute(
            "INSERT INTO blobs (owner_id, ordinal, bytes) VALUES (?1, 0, ?2)",
            rusqlite::params![page_id, png_stub],
        )
        .expect("insert raster blob");
        drop(conn);

        let payload = import_ms_journal_ink_path_sync(ink_path.to_string_lossy().into_owned())
            .expect("import sqlite ink");
        assert_eq!(payload.title, "sample");
        assert_eq!(payload.cover_color, "#123456");
        assert_eq!(payload.default_template, "dot");
        assert_eq!(payload.pages.len(), 1);
        assert_eq!(payload.assets.len(), 1);
        assert_eq!(payload.assets[0].name, "DEADBEEF01020304.png");
        assert_eq!(payload.pages[0].image_blocks.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
