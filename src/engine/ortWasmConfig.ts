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
  baseUrl = '/',
  version?: string
): OrtWasmPaths {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const root = new URL(normalizedBase, origin);
  const query = version ? `?v=${encodeURIComponent(version)}` : '';
  return {
    mjs: new URL(`ort/${ORT_MJS_FILENAME}${query}`, root).href,
    wasm: new URL(`ort/${ORT_WASM_FILENAME}${query}`, root).href,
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

async function fetchVerifiedAssetBytes(
  label: string,
  url: string,
  expected: string,
  fetchFn: typeof fetch
): Promise<ArrayBuffer> {
  const res = await fetchFn(url, { cache: 'no-store' });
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
  return buf;
}

/**
 * Verifies that the locally served onnxruntime-web `.mjs` and `.wasm` files match
 * the build-time SHA-256 digests embedded from `node_modules/onnxruntime-web/dist/`.
 * Fails closed if build-time integrity digests or Web Crypto are missing.
 */
export async function verifyLocalOrtWasmIntegrity(
  paths: OrtWasmPaths,
  integrity: OrtWasmIntegrity | undefined,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  if (!integrity?.mjsSha256 || !integrity?.wasmSha256) {
    throw new Error('Missing build-time SHA-256 integrity digests for local ONNX runtime assets.');
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API is unavailable for WASM integrity verification.');
  }

  await Promise.all([
    fetchVerifiedAssetBytes(ORT_MJS_FILENAME, paths.mjs, integrity.mjsSha256, fetchFn),
    fetchVerifiedAssetBytes(ORT_WASM_FILENAME, paths.wasm, integrity.wasmSha256, fetchFn),
  ]);
}

/**
 * Fetches, verifies SHA-256 integrity, and returns same-origin Blob URLs for the verified
 * `.mjs` and `.wasm` bytes so onnxruntime-web executes the exact verified payload without TOCTOU.
 */
export async function loadVerifiedLocalOrtWasmPaths(
  paths: OrtWasmPaths,
  integrity: OrtWasmIntegrity | undefined,
  fetchFn: typeof fetch = fetch
): Promise<OrtWasmPaths> {
  if (!integrity?.mjsSha256 || !integrity?.wasmSha256) {
    throw new Error('Missing build-time SHA-256 integrity digests for local ONNX runtime assets.');
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API is unavailable for WASM integrity verification.');
  }

  const [mjsBuf, wasmBuf] = await Promise.all([
    fetchVerifiedAssetBytes(ORT_MJS_FILENAME, paths.mjs, integrity.mjsSha256, fetchFn),
    fetchVerifiedAssetBytes(ORT_WASM_FILENAME, paths.wasm, integrity.wasmSha256, fetchFn),
  ]);

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return {
      mjs: URL.createObjectURL(new Blob([mjsBuf], { type: 'text/javascript' })),
      wasm: URL.createObjectURL(new Blob([wasmBuf], { type: 'application/wasm' })),
    };
  }
  return paths;
}
