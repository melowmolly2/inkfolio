import { env, pipeline } from '@huggingface/transformers';
import {
  loadVerifiedLocalOrtWasmPaths,
  resolveLocalOrtWasmPaths,
  type OrtWasmPaths,
} from './ortWasmConfig';

env.allowLocalModels = false;
env.useBrowserCache = true;

// Bind onnxruntime-web WASM assets strictly to same-origin bundled files (no external CDN).
const ortIntegrity =
  typeof __ORT_WASM_INTEGRITY__ !== 'undefined' ? __ORT_WASM_INTEGRITY__ : undefined;
let localOrtPaths: OrtWasmPaths | null = null;
if (typeof self !== 'undefined' && self.location?.origin) {
  localOrtPaths = resolveLocalOrtWasmPaths(
    self.location.origin,
    import.meta.env.BASE_URL || '/',
    ortIntegrity?.version
  );
  if (env.backends.onnx.wasm) {
    env.backends.onnx.wasm.wasmPaths = { ...localOrtPaths };
  }
}

let wasmIntegrityPromise: Promise<void> | null = null;
function ensureLocalWasmIntegrity(): Promise<void> {
  if (!localOrtPaths) return Promise.resolve();
  if (!wasmIntegrityPromise) {
    wasmIntegrityPromise = loadVerifiedLocalOrtWasmPaths(localOrtPaths, ortIntegrity)
      .then((verifiedPaths) => {
        if (env.backends.onnx.wasm) {
          env.backends.onnx.wasm.wasmPaths = { ...verifiedPaths };
        }
      })
      .catch((err) => {
        wasmIntegrityPromise = null;
        throw err;
      });
  }
  return wasmIntegrityPromise;
}

type WorkerRequest =
  | { type: 'preload'; id: number; modelId: string }
  | { type: 'recognize'; id: number; modelId: string; dataUrl: string };

interface ProgressPayload {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

type ImageToTextFn = ((
  image: string,
  options?: { max_new_tokens?: number }
) => Promise<Array<{ generated_text?: string }> | { generated_text?: string }>) & {
  dispose?: () => Promise<void>;
};

let cachedModelId: string | null = null;
let cachedPipePromise: Promise<ImageToTextFn> | null = null;
let taskQueue: Promise<void> = Promise.resolve();

async function detectDevice(): Promise<'webgpu' | 'wasm'> {
  try {
    if (typeof self !== 'undefined' && 'navigator' in self && 'gpu' in self.navigator) {
      const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }).gpu;
      const adapter = await gpu?.requestAdapter?.();
      if (adapter) return 'webgpu';
    }
  } catch {
    // Fall back to WASM CPU execution
  }
  return 'wasm';
}

function getPipeline(modelId: string, requestId: number): Promise<ImageToTextFn> {
  if (cachedPipePromise && cachedModelId === modelId) {
    return cachedPipePromise;
  }

  const prevPromise = cachedPipePromise;
  cachedModelId = modelId;
  let currentPromise!: Promise<ImageToTextFn>;
  currentPromise = (async () => {
    if (prevPromise) {
      try {
        const prevPipe = await prevPromise;
        await prevPipe.dispose?.();
      } catch {
        // Ignore cleanup errors from a failed or already-disposed pipeline
      }
    }
    await ensureLocalWasmIntegrity();
    const device = await detectDevice();
    const pipe = await pipeline('image-to-text', modelId, {
      dtype: 'q8',
      device,
      progress_callback: (info: ProgressPayload) => {
        self.postMessage({
          type: 'progress',
          id: requestId,
          status: info.status ?? '',
          file: info.file ?? '',
          progress: typeof info.progress === 'number' ? info.progress : undefined,
          loaded: typeof info.loaded === 'number' ? info.loaded : undefined,
          total: typeof info.total === 'number' ? info.total : undefined,
        });
      },
    });
    return pipe as unknown as ImageToTextFn;
  })().catch((err) => {
    if (cachedPipePromise === currentPromise) {
      cachedModelId = null;
      cachedPipePromise = null;
    }
    throw err;
  });
  cachedPipePromise = currentPromise;
  return currentPromise;
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  // Serialize preload/inference on a single queue so onnxruntime-web sessions never overlap.
  taskQueue = taskQueue.then(async () => {
    try {
      const pipe = await getPipeline(msg.modelId, msg.id);
      if (msg.type === 'preload') {
        self.postMessage({ type: 'result', id: msg.id, text: '' });
        return;
      }
      const out = await pipe(msg.dataUrl, { max_new_tokens: 256 });
      const first = Array.isArray(out) ? out[0] : out;
      self.postMessage({
        type: 'result',
        id: msg.id,
        text: typeof first?.generated_text === 'string' ? first.generated_text : '',
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
});
