use base64::Engine as _;

const MAX_OCR_PNG_BYTES: usize = 20 * 1024 * 1024;
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

#[cfg_attr(not(windows), allow(dead_code))]
pub fn map_language_hint(hint: Option<&str>) -> Option<&'static str> {
    let raw = hint?.trim().to_ascii_lowercase();
    match raw.as_str() {
        "vi" | "vi-vn" => Some("vi-VN"),
        "en" | "en-us" | "en-gb" => Some("en-US"),
        "ja" | "ja-jp" => Some("ja-JP"),
        "ko" | "ko-kr" => Some("ko-KR"),
        "zh" | "zh-cn" | "zh-hans" => Some("zh-Hans-CN"),
        "zh-tw" | "zh-hk" | "zh-hant" => Some("zh-Hant-TW"),
        "fr" | "fr-fr" => Some("fr-FR"),
        "de" | "de-de" => Some("de-DE"),
        "es" | "es-es" => Some("es-ES"),
        "pt" | "pt-br" => Some("pt-BR"),
        "it" | "it-it" => Some("it-IT"),
        "ru" | "ru-ru" => Some("ru-RU"),
        "th" | "th-th" => Some("th-TH"),
        "id" | "id-id" => Some("id-ID"),
        "hi" | "hi-in" => Some("hi-IN"),
        "tr" | "tr-tr" => Some("tr-TR"),
        _ => None,
    }
}

pub fn decode_and_validate_png(png_base64: &str) -> Result<Vec<u8>, String> {
    let trimmed = png_base64.trim();
    if trimmed.is_empty() {
        return Err("Empty PNG image payload".to_string());
    }
    // Quick upper-bound check before allocating full decoded buffer
    let max_b64_len = (MAX_OCR_PNG_BYTES / 3 + 1) * 4 + 16;
    if trimmed.len() > max_b64_len {
        return Err("PNG image exceeds maximum 20 MB limit".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(trimmed.as_bytes())
        .map_err(|e| format!("Invalid base64 PNG payload: {e}"))?;
    if bytes.len() > MAX_OCR_PNG_BYTES {
        return Err("PNG image exceeds maximum 20 MB limit".to_string());
    }
    if bytes.len() < PNG_MAGIC.len() || &bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("Payload is not a valid PNG image".to_string());
    }
    Ok(bytes)
}

#[tauri::command]
pub fn is_windows_ocr_available() -> bool {
    #[cfg(windows)]
    {
        windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().is_ok()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
pub async fn run_windows_ocr(
    png_base64: String,
    language_hint: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_and_validate_png(&png_base64)?;

        #[cfg(windows)]
        {
            run_winrt_ocr(&bytes, map_language_hint(language_hint.as_deref()))
        }
        #[cfg(not(windows))]
        {
            let _ = bytes;
            let _ = language_hint;
            Err("Windows Native OCR is only available on Windows desktop".to_string())
        }
    })
    .await
    .map_err(|e| format!("Windows OCR task failed: {e}"))?
}

#[cfg(windows)]
fn run_winrt_ocr(png_bytes: &[u8], bcp47_hint: Option<&str>) -> Result<String, String> {
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    let stream = InMemoryRandomAccessStream::new()
        .map_err(|e| format!("Failed to create memory stream: {e}"))?;
    let output_stream = stream
        .GetOutputStreamAt(0)
        .map_err(|e| format!("Failed to access output stream: {e}"))?;
    let writer = DataWriter::CreateDataWriter(&output_stream)
        .map_err(|e| format!("Failed to create data writer: {e}"))?;
    writer
        .WriteBytes(png_bytes)
        .map_err(|e| format!("Failed to write PNG bytes: {e}"))?;
    writer
        .StoreAsync()
        .map_err(|e| format!("Failed to store PNG bytes: {e}"))?
        .join()
        .map_err(|e| format!("Failed waiting for stream store: {e}"))?;
    writer
        .FlushAsync()
        .map_err(|e| format!("Failed to flush stream: {e}"))?
        .join()
        .map_err(|e| format!("Failed waiting for stream flush: {e}"))?;
    let _ = writer.DetachStream();
    stream
        .Seek(0)
        .map_err(|e| format!("Failed to seek memory stream: {e}"))?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(|e| format!("Failed to start bitmap decoder: {e}"))?
        .join()
        .map_err(|e| format!("Failed to decode PNG image: {e}"))?;

    let width = decoder
        .OrientedPixelWidth()
        .map_err(|e| format!("Failed to read PNG width: {e}"))?;
    let height = decoder
        .OrientedPixelHeight()
        .map_err(|e| format!("Failed to read PNG height: {e}"))?;
    let max_dim = OcrEngine::MaxImageDimension().unwrap_or(16_384).min(16_384);
    if width == 0 || height == 0 || width > max_dim || height > max_dim {
        return Err(format!(
            "Invalid OCR image dimensions: {width}x{height} (max {max_dim})"
        ));
    }

    let raw_bitmap = decoder
        .GetSoftwareBitmapAsync()
        .map_err(|e| format!("Failed to start software bitmap decode: {e}"))?
        .join()
        .map_err(|e| format!("Failed to read software bitmap: {e}"))?;

    let pixel_format = raw_bitmap
        .BitmapPixelFormat()
        .map_err(|e| format!("Failed to inspect pixel format: {e}"))?;
    let bitmap = if pixel_format == BitmapPixelFormat::Bgra8 {
        raw_bitmap
    } else {
        SoftwareBitmap::ConvertWithAlpha(
            &raw_bitmap,
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Premultiplied,
        )
        .map_err(|e| format!("Failed to convert bitmap to BGRA8: {e}"))?
    };

    let engine = if let Some(tag) = bcp47_hint {
        let lang = Language::CreateLanguage(&HSTRING::from(tag))
            .map_err(|e| format!("Invalid OCR language tag '{tag}': {e}"))?;
        if OcrEngine::IsLanguageSupported(&lang).unwrap_or(false) {
            OcrEngine::TryCreateFromLanguage(&lang)
        } else {
            OcrEngine::TryCreateFromUserProfileLanguages()
        }
    } else {
        OcrEngine::TryCreateFromUserProfileLanguages()
    }
    .map_err(|e| format!("No compatible Windows OCR language pack installed: {e}"))?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("Failed to start Windows OCR: {e}"))?
        .join()
        .map_err(|e| format!("Windows OCR recognition failed: {e}"))?;

    let lines = result
        .Lines()
        .map_err(|e| format!("Failed to read OCR lines: {e}"))?;
    let count = lines.Size().unwrap_or(0);
    let mut out = Vec::with_capacity(count as usize);
    for i in 0..count {
        if let Ok(line) = lines.GetAt(i) {
            if let Ok(text) = line.Text() {
                let s = text.to_string_lossy();
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    out.push(trimmed.to_string());
                }
            }
        }
    }
    Ok(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::{decode_and_validate_png, is_windows_ocr_available, map_language_hint, MAX_OCR_PNG_BYTES};
    use base64::Engine as _;

    #[test]
    fn maps_supported_language_hints() {
        assert_eq!(map_language_hint(Some("vi")), Some("vi-VN"));
        assert_eq!(map_language_hint(Some("EN")), Some("en-US"));
        assert_eq!(map_language_hint(Some("zh-TW")), Some("zh-Hant-TW"));
        assert_eq!(map_language_hint(Some("ja")), Some("ja-JP"));
        assert_eq!(map_language_hint(Some("xx")), None);
        assert_eq!(map_language_hint(None), None);
    }

    #[test]
    fn rejects_invalid_and_non_png_payloads() {
        assert!(decode_and_validate_png("").is_err());
        assert!(decode_and_validate_png("!!!not-base64!!!").is_err());
        let not_png = base64::engine::general_purpose::STANDARD.encode(b"hello world");
        assert!(decode_and_validate_png(&not_png).is_err());

        let valid_header = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        let ok_b64 = base64::engine::general_purpose::STANDARD.encode(valid_header);
        assert_eq!(decode_and_validate_png(&ok_b64).expect("valid png").len(), valid_header.len());
    }

    #[test]
    fn rejects_oversized_png_payload() {
        let oversized = vec![0u8; (MAX_OCR_PNG_BYTES / 3 + 1) * 4 + 32];
        let s = String::from_utf8(oversized).expect("ascii");
        assert!(decode_and_validate_png(&s).is_err());
    }

    #[test]
    fn availability_probe_does_not_panic() {
        let _ = is_windows_ocr_available();
    }
}
