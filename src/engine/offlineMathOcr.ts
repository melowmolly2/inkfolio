export const DEFAULT_OFFLINE_MATH_MODEL = 'onnx-community/texify-ONNX';

export const OFFLINE_MATH_MODEL_OPTIONS = [
  {
    id: 'onnx-community/texify-ONNX',
    label: 'Texify ONNX (Equations & Multi-line, ~300 MB cached q8)',
  },
  {
    id: 'onnx-community/latex_finetuned-ONNX',
    label: 'TrOCR Handwritten LaTeX (Handwritten Math, ~370 MB cached q8)',
  },
] as const;

export interface MathOcrProgress {
  status: string;
  file: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

type WorkerResponse =
  | ({ type: 'progress'; id: number } & MathOcrProgress)
  | { type: 'result'; id: number; text: string }
  | { type: 'error'; id: number; message: string };

interface PendingRequest {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onProgress?: (p: MathOcrProgress) => void;
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();

function ensureWorker(): Worker {
  if (workerInstance) return workerInstance;
  const w = new Worker(new URL('./mathOcr.worker.ts', import.meta.url), {
    type: 'module',
  });
  w.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    const req = pending.get(msg.id);
    if (!req) return;
    if (msg.type === 'progress') {
      req.onProgress?.({
        status: msg.status,
        file: msg.file,
        progress: msg.progress,
        loaded: msg.loaded,
        total: msg.total,
      });
      return;
    }
    pending.delete(msg.id);
    if (msg.type === 'error') {
      req.reject(new Error(msg.message));
    } else {
      req.resolve(msg.text);
    }
  });
  const resetBrokenWorker = (message: string) => {
    if (workerInstance === w) {
      workerInstance = null;
    }
    try {
      w.terminate();
    } catch {
      // Ignore termination errors on already-dead workers
    }
    const error = new Error(message);
    for (const req of pending.values()) {
      req.reject(error);
    }
    pending.clear();
  };
  w.addEventListener('error', (err) => {
    resetBrokenWorker(err.message || 'Offline Math OCR worker error');
  });
  w.addEventListener('messageerror', () => {
    resetBrokenWorker('Offline Math OCR worker message deserialization error');
  });
  workerInstance = w;
  return w;
}

export async function preloadOfflineMathModel(opts?: {
  modelId?: string;
  onProgress?: (p: MathOcrProgress) => void;
}): Promise<void> {
  const modelId = opts?.modelId?.trim() || DEFAULT_OFFLINE_MATH_MODEL;
  const w = ensureWorker();
  const id = nextRequestId++;
  await new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: opts?.onProgress });
    try {
      w.postMessage({ type: 'preload', id, modelId });
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function runOfflineMathOcr(
  base64Png: string,
  opts?: {
    modelId?: string;
    onProgress?: (p: MathOcrProgress) => void;
  }
): Promise<string> {
  const modelId = opts?.modelId?.trim() || DEFAULT_OFFLINE_MATH_MODEL;
  const w = ensureWorker();
  const id = nextRequestId++;
  const dataUrl = base64Png.startsWith('data:')
    ? base64Png
    : `data:image/png;base64,${base64Png}`;

  return new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: opts?.onProgress });
    try {
      w.postMessage({ type: 'recognize', id, modelId, dataUrl });
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function clearOfflineMathModelCache(): Promise<boolean> {
  terminateOfflineMathWorker();
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      return await window.caches.delete('transformers-cache');
    }
  } catch {
    // Ignore restricted cache APIs
  }
  return false;
}

export function terminateOfflineMathWorker(): void {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
  for (const req of pending.values()) {
    req.reject(new Error('Offline Math OCR worker terminated'));
  }
  pending.clear();
}
