const MAX_DIMENSION: u32 = 16_384;
// Cap total pixel count (~128 MB BGRA) to prevent OOM aborts on high-resolution PNGs
const MAX_PIXELS: u64 = 33_554_432;

/// Builds a standard 40-byte BITMAPINFOHEADER + bottom-up 32-bit BGRA CF_DIB payload
/// from top-down tightly packed premultiplied BGRA pixel data, compositing transparent
/// pixels over an opaque white background so legacy CF_DIB consumers do not render
/// transparent regions as solid black.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn build_cf_dib_v1(width: u32, height: u32, bgra_top_down: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(format!("Invalid clipboard image dimensions: {width}x{height}"));
    }
    let pixel_count = u64::from(width) * u64::from(height);
    if pixel_count > MAX_PIXELS {
        return Err(format!(
            "Clipboard image pixel area exceeds limit: {width}x{height} ({pixel_count} pixels)"
        ));
    }
    let row_bytes = (width as usize)
        .checked_mul(4)
        .ok_or_else(|| "Image row byte count overflow".to_string())?;
    let pixel_len = row_bytes
        .checked_mul(height as usize)
        .ok_or_else(|| "Image pixel buffer size overflow".to_string())?;
    if bgra_top_down.len() != pixel_len {
        return Err(format!(
            "Invalid BGRA buffer length: expected {pixel_len}, got {}",
            bgra_top_down.len()
        ));
    }

    let total_len = 40usize
        .checked_add(pixel_len)
        .ok_or_else(|| "DIB buffer size overflow".to_string())?;
    let mut dib = Vec::with_capacity(total_len);

    // BITMAPINFOHEADER (40 bytes, little-endian)
    dib.extend_from_slice(&40u32.to_le_bytes()); // biSize
    dib.extend_from_slice(&(width as i32).to_le_bytes()); // biWidth
    dib.extend_from_slice(&(height as i32).to_le_bytes()); // biHeight (positive = bottom-up)
    dib.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    dib.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
    dib.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
    dib.extend_from_slice(&(pixel_len as u32).to_le_bytes()); // biSizeImage
    dib.extend_from_slice(&0i32.to_le_bytes()); // biXPelsPerMeter
    dib.extend_from_slice(&0i32.to_le_bytes()); // biYPelsPerMeter
    dib.extend_from_slice(&0u32.to_le_bytes()); // biClrUsed
    dib.extend_from_slice(&0u32.to_le_bytes()); // biClrImportant

    // Copy rows from bottom to top, compositing premultiplied BGRA over opaque white
    for y in (0..height as usize).rev() {
        let start = y * row_bytes;
        let row = &bgra_top_down[start..start + row_bytes];
        for px in row.as_chunks::<4>().0 {
            let a = px[3];
            if a == 255 {
                dib.extend_from_slice(px);
            } else {
                let inv_a = 255u8 - a;
                dib.push(px[0].saturating_add(inv_a));
                dib.push(px[1].saturating_add(inv_a));
                dib.push(px[2].saturating_add(inv_a));
                dib.push(255);
            }
        }
    }

    Ok(dib)
}

#[tauri::command]
pub async fn write_png_to_windows_clipboard(png_base64: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let png_bytes = crate::windows_ocr::decode_and_validate_png(&png_base64)?;

        #[cfg(windows)]
        {
            write_png_and_dib_to_clipboard(&png_bytes)
        }
        #[cfg(not(windows))]
        {
            let _ = png_bytes;
            Err("Windows native clipboard is only available on Windows desktop".to_string())
        }
    })
    .await
    .map_err(|e| format!("Clipboard task failed: {e}"))?
}

#[cfg(windows)]
struct ClipboardGuard;

#[cfg(windows)]
impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::System::DataExchange::CloseClipboard();
        }
    }
}

#[cfg(windows)]
fn set_clipboard_bytes(format: u32, data: &[u8]) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::SetClipboardData;
    use windows::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    unsafe {
        let hmem = GlobalAlloc(GMEM_MOVEABLE, data.len())
            .map_err(|e| format!("GlobalAlloc failed for clipboard format {format}: {e}"))?;
        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(Some(hmem));
            return Err(format!("GlobalLock failed for clipboard format {format}"));
        }
        std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
        let _ = GlobalUnlock(hmem);

        if let Err(e) = SetClipboardData(format, Some(HANDLE(hmem.0))) {
            let _ = GlobalFree(Some(hmem));
            return Err(format!(
                "SetClipboardData failed for clipboard format {format}: {e}"
            ));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn decode_png_to_dib_v1(png_bytes: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, BitmapTransform, ColorManagementMode,
        ExifOrientationMode,
    };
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

    if width == 0 || height == 0 || width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(format!("Invalid clipboard image dimensions: {width}x{height}"));
    }
    let pixel_count = u64::from(width) * u64::from(height);
    if pixel_count > MAX_PIXELS {
        return Err(format!(
            "Clipboard image pixel area exceeds limit: {width}x{height} ({pixel_count} pixels)"
        ));
    }

    let transform = BitmapTransform::new()
        .map_err(|e| format!("Failed to create bitmap transform: {e}"))?;
    let pixel_data = decoder
        .GetPixelDataTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Premultiplied,
            &transform,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )
        .map_err(|e| format!("Failed to start pixel extraction: {e}"))?
        .join()
        .map_err(|e| format!("Failed to extract BGRA pixels: {e}"))?;

    let pixels = pixel_data
        .DetachPixelData()
        .map_err(|e| format!("Failed to detach BGRA pixel data: {e}"))?;

    // Build CF_DIB directly from the detached buffer so `pixels` is dropped before GlobalAlloc
    build_cf_dib_v1(width, height, &pixels)
}

#[cfg(windows)]
fn write_png_and_dib_to_clipboard(png_bytes: &[u8]) -> Result<(), String> {
    use windows::Win32::System::DataExchange::{
        EmptyClipboard, OpenClipboard, RegisterClipboardFormatW,
    };

    let dib_bytes = decode_png_to_dib_v1(png_bytes)?;

    let mut opened = false;
    let mut last_err = String::new();
    for _ in 0..6 {
        let res = unsafe { OpenClipboard(None) };
        if res.is_ok() {
            opened = true;
            break;
        }
        last_err = res.err().map(|e| e.to_string()).unwrap_or_default();
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
    if !opened {
        return Err(format!("Failed to open Windows clipboard: {last_err}"));
    }
    let _guard = ClipboardGuard;

    unsafe {
        EmptyClipboard().map_err(|e| format!("EmptyClipboard failed: {e}"))?;
    }

    let png_fmt = unsafe { RegisterClipboardFormatW(windows::core::w!("PNG")) };
    if png_fmt != 0 {
        set_clipboard_bytes(png_fmt, png_bytes)?;
    }

    const CF_DIB: u32 = 8;
    set_clipboard_bytes(CF_DIB, &dib_bytes)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::build_cf_dib_v1;

    #[test]
    fn builds_valid_bottom_up_cf_dib_header_and_pixels() {
        // 2x2 top-down BGRA image: row 0 = [red, green], row 1 = [blue, white]
        let top_down = vec![
            0, 0, 255, 255, 0, 255, 0, 255, // row 0 (top)
            255, 0, 0, 255, 255, 255, 255, 255, // row 1 (bottom)
        ];

        let dib = build_cf_dib_v1(2, 2, &top_down).expect("should build CF_DIB");
        assert_eq!(dib.len(), 40 + top_down.len());

        // Check BITMAPINFOHEADER fields
        assert_eq!(u32::from_le_bytes(dib[0..4].try_into().unwrap()), 40);
        assert_eq!(i32::from_le_bytes(dib[4..8].try_into().unwrap()), 2);
        assert_eq!(i32::from_le_bytes(dib[8..12].try_into().unwrap()), 2);
        assert_eq!(u16::from_le_bytes(dib[12..14].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(dib[14..16].try_into().unwrap()), 32);
        assert_eq!(u32::from_le_bytes(dib[16..20].try_into().unwrap()), 0);
        assert_eq!(u32::from_le_bytes(dib[20..24].try_into().unwrap()), 16);

        // Bottom-up pixel order: row 1 comes first, then row 0
        assert_eq!(&dib[40..48], &top_down[8..16]);
        assert_eq!(&dib[48..56], &top_down[0..8]);
    }

    #[test]
    fn rejects_invalid_dimensions_and_mismatched_buffer() {
        assert!(build_cf_dib_v1(0, 1, &[]).is_err());
        assert!(build_cf_dib_v1(1, 0, &[]).is_err());
        assert!(build_cf_dib_v1(20_000, 1, &[]).is_err());
        assert!(build_cf_dib_v1(16_384, 16_384, &[]).is_err());
        assert!(build_cf_dib_v1(2, 2, &[0; 12]).is_err());
    }

    #[test]
    fn composites_transparent_premultiplied_pixels_over_white() {
        // 2x1: [fully transparent (0,0,0,0), 50% premultiplied black (0,0,0,128)]
        let top_down = vec![0, 0, 0, 0, 0, 0, 0, 128];
        let dib = build_cf_dib_v1(2, 1, &top_down).expect("should composite over white");
        // Fully transparent -> opaque white (255, 255, 255, 255)
        assert_eq!(&dib[40..44], &[255, 255, 255, 255]);
        // Semi-transparent black -> medium gray (127, 127, 127, 255)
        assert_eq!(&dib[44..48], &[127, 127, 127, 255]);
    }
}
