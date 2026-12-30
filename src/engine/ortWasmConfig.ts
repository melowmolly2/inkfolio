export const ORT_MJS_FILENAME = 'ort-wasm-simd-threaded.asyncify.mjs';
export const ORT_WASM_FILENAME = 'ort-wasm-simd-threaded.asyncify.wasm';

export interface OrtWasmPaths {
  mjs: string;
  wasm: string;
}

export interface OrtWasmIntegrity {
  version: string;
  mjsSha256: string;
  wasmSha256: string;
}

/**
 * Resolves same-origin local URLs for bundled onnxruntime-web WASM assets,
 * respecting Vite's BASE_URL (e.g. '/', '/inkfolio/') and Tauri origins.
 */
export function resolveLocalOrtWasmPaths(
  origin: string,
  baseUrl = '/'
): OrtWasmPaths {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const root = new URL(normalizedBase, origin);
  return {
    mjs: new URL(`ort/${ORT_MJS_FILENAME}`, root).href,
    wasm: new URL(`ort/${ORT_WASM_FILENAME}`, root).href,
  };
}

export async function computeSha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API is unavailable for WASM integrity verification.');
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Verifies that the locally served onnxruntime-web `.mjs` and `.wasm` files match
 * the build-time SHA-256 digests embedded from `node_modules/onnxruntime-web/dist/`.
 */
export async function verifyLocalOrtWasmIntegrity(
  paths: OrtWasmPaths,
  integrity: OrtWasmIntegrity | undefined,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  if (!integrity?.mjsSha256 || !integrity?.wasmSha256) return;
  if (typeof crypto === 'undefined' || !crypto.subtle) return;

  const checks: Array<{ label: string; url: string; expected: string }> = [
    { label: ORT_MJS_FILENAME, url: paths.mjs, expected: integrity.mjsSha256 },
    { label: ORT_WASM_FILENAME, url: paths.wasm, expected: integrity.wasmSha256 },
  ];

  await Promise.all(
    checks.map(async ({ label, url, expected }) => {
      const res = await fetchFn(url);
      if (!res.ok) {
        throw new Error(`Failed to load local ONNX runtime asset ${label} (HTTP ${res.status}).`);
      }
      const buf = await res.arrayBuffer();
      const actual = await computeSha256Hex(buf);
      if (actual.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(
          `Integrity check failed for ${label}: expected ${expected.slice(0, 12)}..., got ${actual.slice(0, 12)}...`
        );
      }
    })
  );
}
