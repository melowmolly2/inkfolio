function isTauriDesktop(): boolean {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  return isTauri && !isAndroid;
}

export interface SaveFileResult {
  saved: boolean;
  path?: string;
}

function sanitizeFilename(name: string): string {
  const withoutControls = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'InkFolio';
}

function getFileFilterForName(filename: string): { name: string; extensions: string[] } {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.inkfolio.json')) {
    return { name: 'InkFolio Backup (.inkfolio.json)', extensions: ['json'] };
  }
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot + 1) : '';
  switch (ext) {
    case 'pdf':
      return { name: 'Tài liệu PDF (.pdf)', extensions: ['pdf'] };
    case 'png':
      return { name: 'Hình ảnh PNG (.png)', extensions: ['png'] };
    case 'svg':
      return { name: 'Đồ họa vector SVG (.svg)', extensions: ['svg'] };
    case 'xopp':
      return { name: 'Xournal++ (.xopp)', extensions: ['xopp'] };
    case 'excalidraw':
      return { name: 'Excalidraw (.excalidraw)', extensions: ['excalidraw'] };
    case 'inkml':
      return { name: 'W3C InkML (.inkml)', extensions: ['inkml'] };
    default:
      return { name: 'Tất cả tệp', extensions: ext ? [ext] : ['*'] };
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Không đọc được dữ liệu tệp'));
    reader.readAsDataURL(blob);
  });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Prompts the user to pick a destination path (native Save As dialog in Tauri Desktop
 * or `showSaveFilePicker` in Chromium browsers), falling back to a standard download.
 */
export async function saveExportedBlob(
  blob: Blob,
  defaultFilename: string
): Promise<SaveFileResult> {
  const safeName = sanitizeFilename(defaultFilename);
  const filter = getFileFilterForName(safeName);
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  // 1. Tauri Desktop native Save As dialog
  if (isTauriDesktop()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const selectedPath = await save({
      title: 'Chọn nơi lưu tệp',
      defaultPath: safeName,
      filters: [filter],
    });
    if (!selectedPath) {
      return { saved: false };
    }
    const dataBase64 = await blobToBase64(blob);
    const { invoke } = await import('@tauri-apps/api/core');
    const writtenPath = await invoke<string>('write_exported_file', {
      path: selectedPath,
      dataBase64,
    });
    return { saved: true, path: writtenPath };
  }

  // 2. Chromium File System Access Save As picker (Web)
  if (typeof window !== 'undefined' && 'showSaveFilePicker' in window && !isAndroid) {
    try {
      const picker = (
        window as unknown as {
          showSaveFilePicker: (opts: {
            suggestedName: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const mime = blob.type || 'application/octet-stream';
      const acceptExts = filter.extensions
        .filter((e) => e !== '*')
        .map((e) => `.${e}`);
      const handle = await picker({
        suggestedName: safeName,
        types:
          acceptExts.length > 0
            ? [{ description: filter.name, accept: { [mime]: acceptExts } }]
            : undefined,
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, path: handle.name };
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return { saved: false };
      }
      // Fall through to standard download if picker failed
    }
  }

  // 3. Fallback: standard browser download (Downloads folder)
  triggerBrowserDownload(blob, safeName);
  return { saved: true };
}
