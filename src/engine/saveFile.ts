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
      return { name: 'PDF Document (.pdf)', extensions: ['pdf'] };
    case 'png':
      return { name: 'PNG Image (.png)', extensions: ['png'] };
    case 'svg':
      return { name: 'SVG Vector (.svg)', extensions: ['svg'] };
    case 'xopp':
      return { name: 'Xournal++ (.xopp)', extensions: ['xopp'] };
    case 'excalidraw':
      return { name: 'Excalidraw (.excalidraw)', extensions: ['excalidraw'] };
    case 'inkml':
      return { name: 'W3C InkML (.inkml)', extensions: ['inkml'] };
    default:
      return { name: 'All Files', extensions: ext ? [ext] : ['*'] };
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
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file data'));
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

  // 1. Tauri Desktop native Save As dialog (allowlisted in Rust state)
  if (isTauriDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const selectedPath = await invoke<string | null>('pick_export_file_dialog', {
      defaultFilename: safeName,
      filterName: filter.name,
      filterExtensions: filter.extensions,
    });
    if (!selectedPath) {
      return { saved: false };
    }
    const dataBase64 = await blobToBase64(blob);
    const writtenPath = await invoke<string>('write_exported_file', {
      path: selectedPath,
      dataBase64,
    });
    return { saved: true, path: writtenPath };
  }

  // 2. Chromium File System Access Save As picker (Web)
  if (typeof window !== 'undefined' && 'showSaveFilePicker' in window && !isAndroid) {
    let handle: FileSystemFileHandle | null = null;
    try {
      const picker = (
        window as unknown as {
          showSaveFilePicker: (opts: {
            suggestedName: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const mime = blob.type.split(';')[0].trim() || 'application/octet-stream';
      const acceptExts = filter.extensions
        .filter((e) => e !== '*')
        .map((e) => `.${e}`);
      handle = await picker({
        suggestedName: safeName,
        types:
          acceptExts.length > 0
            ? [{ description: filter.name, accept: { [mime]: acceptExts } }]
            : undefined,
      });
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return { saved: false };
      }
      // Fall through to standard download if picker failed
      handle = null;
    }

    if (handle) {
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (writeErr) {
        await writable.abort().catch(() => {});
        throw writeErr;
      }
      return { saved: true, path: handle.name };
    }
  }

  // 3. Fallback: standard browser download (Downloads folder)
  triggerBrowserDownload(blob, safeName);
  return { saved: true };
}
