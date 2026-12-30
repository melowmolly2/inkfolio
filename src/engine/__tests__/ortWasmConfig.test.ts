import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ORT_MJS_FILENAME,
  ORT_WASM_FILENAME,
  computeSha256Hex,
  resolveLocalOrtWasmPaths,
  verifyLocalOrtWasmIntegrity,
} from '../ortWasmConfig';

describe('local onnxruntime-web WASM config', () => {
  it('resolves same-origin URLs without any external CDN', () => {
    const rootPaths = resolveLocalOrtWasmPaths('http://tauri.localhost', '/');
    expect(rootPaths.mjs).toBe(`http://tauri.localhost/ort/${ORT_MJS_FILENAME}`);
    expect(rootPaths.wasm).toBe(`http://tauri.localhost/ort/${ORT_WASM_FILENAME}`);
    expect(rootPaths.mjs).not.toContain('jsdelivr');
    expect(rootPaths.wasm).not.toContain('jsdelivr');

    const ghPagesPaths = resolveLocalOrtWasmPaths(
      'https://melowmolly2.github.io',
      '/inkfolio'
    );
    expect(ghPagesPaths.mjs).toBe(
      `https://melowmolly2.github.io/inkfolio/ort/${ORT_MJS_FILENAME}`
    );
    expect(ghPagesPaths.wasm).toBe(
      `https://melowmolly2.github.io/inkfolio/ort/${ORT_WASM_FILENAME}`
    );
  });

  it('verifies SHA-256 integrity of local WASM and MJS assets and rejects tampering', async () => {
    const mjsBytes = new TextEncoder().encode('export default function init() {}');
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const [mjsSha256, wasmSha256] = await Promise.all([
      computeSha256Hex(mjsBytes),
      computeSha256Hex(wasmBytes),
    ]);

    const paths = resolveLocalOrtWasmPaths('http://tauri.localhost', '/');
    const mockFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s === paths.mjs) return new Response(mjsBytes, { status: 200 });
      if (s === paths.wasm) return new Response(wasmBytes, { status: 200 });
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    await expect(
      verifyLocalOrtWasmIntegrity(
        paths,
        { version: 'test', mjsSha256, wasmSha256 },
        mockFetch
      )
    ).resolves.toBeUndefined();

    // Tampered hash must throw
    await expect(
      verifyLocalOrtWasmIntegrity(
        paths,
        { version: 'test', mjsSha256, wasmSha256: '0'.repeat(64) },
        mockFetch
      )
    ).rejects.toThrow(/Integrity check failed/);
  });

  it('keeps Tauri CSP free of cdn.jsdelivr.net', () => {
    const confPath = resolve(process.cwd(), 'src-tauri/tauri.conf.json');
    const raw = readFileSync(confPath, 'utf-8');
    const parsed = JSON.parse(raw) as { app?: { security?: { csp?: string } } };
    const csp = parsed.app?.security?.csp ?? '';
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' blob:");
    expect(csp).not.toContain('jsdelivr');
  });
});
