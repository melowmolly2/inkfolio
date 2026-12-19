import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const SERVER_SCRIPT = path.join(REPO_ROOT, 'launch', 'server.mjs');
const SYNC_CONFIG_PATH = path.join(REPO_ROOT, 'launch', 'sync-config.json');
const PORT = 41735;

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  reqPath: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {}
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: reqPath,
        method: opts.method ?? 'GET',
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

async function waitForServer(timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rawRequest('/api/local-sync/status');
      if (res.status === 200) return;
    } catch {
      // Wait for listen
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('Timed out waiting for launch/server.mjs on port 41735');
}

describe('launch/server.mjs security, local sync lifecycle, and SPA routing', () => {
  let child: ChildProcess | null = null;
  let hadConfigBefore = false;
  let backupConfig: string | null = null;
  let tempSyncDir = '';

  beforeAll(async () => {
    hadConfigBefore = fs.existsSync(SYNC_CONFIG_PATH);
    if (hadConfigBefore) {
      backupConfig = fs.readFileSync(SYNC_CONFIG_PATH, 'utf8');
    }
    tempSyncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkfolio-sync-test-'));

    child = spawn(process.execPath, [SERVER_SCRIPT, '--no-open'], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
      windowsHide: true,
    });
    await waitForServer();
  });

  afterAll(() => {
    if (child && !child.killed) {
      child.kill();
    }
    if (hadConfigBefore && backupConfig !== null) {
      fs.writeFileSync(SYNC_CONFIG_PATH, backupConfig, 'utf8');
    } else if (fs.existsSync(SYNC_CONFIG_PATH)) {
      fs.unlinkSync(SYNC_CONFIG_PATH);
    }
    if (tempSyncDir && fs.existsSync(tempSyncDir)) {
      fs.rmSync(tempSyncDir, { recursive: true, force: true });
    }
  });

  it('rejects untrusted Host, Origin, Sec-Fetch-Site, missing Origin/Referer on POST, wrong Content-Type, and path traversal', async () => {
    // Bad Host header
    const badHost = await rawRequest('/api/local-sync/status', {
      headers: { Host: 'evil.com:41735' },
    });
    expect(badHost.status).toBe(403);

    // Bad Origin
    const badOrigin = await rawRequest('/api/local-sync/status', {
      headers: { Origin: 'https://evil.com' },
    });
    expect(badOrigin.status).toBe(403);

    // Sec-Fetch-Site: cross-site
    const crossSite = await rawRequest('/api/local-sync/status', {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);

    // POST without Origin or Referer
    const noOriginPost = await rawRequest('/api/local-sync/disconnect', {
      method: 'POST',
    });
    expect(noOriginPost.status).toBe(403);

    // POST with wrong Content-Type
    const badCt = await rawRequest('/api/local-sync/set-folder', {
      method: 'POST',
      headers: {
        Origin: `http://127.0.0.1:${PORT}`,
        'Content-Type': 'text/plain',
      },
      body: '{}',
    });
    expect(badCt.status).toBe(415);

    // Static path traversal
    const traversal = await rawRequest('/../../package.json');
    expect(traversal.status).toBe(403);
  });

  it('runs complete sync lifecycle (status -> set-folder -> sync-notebook -> list -> disconnect) and blocks invalid baseName', async () => {
    const validHeaders = {
      Origin: `http://127.0.0.1:${PORT}`,
      'Content-Type': 'application/json',
    };

    const status0 = await rawRequest('/api/local-sync/status');
    expect(status0.status).toBe(200);
    expect(JSON.parse(status0.body).available).toBe(true);

    const setRes = await rawRequest('/api/local-sync/set-folder', {
      method: 'POST',
      headers: validHeaders,
      body: JSON.stringify({ syncDir: tempSyncDir }),
    });
    expect(setRes.status).toBe(200);
    expect(JSON.parse(setRes.body)).toEqual({ ok: true, syncDir: tempSyncDir });

    // Reject traversal baseName
    const badBase = await rawRequest('/api/local-sync/sync-notebook', {
      method: 'POST',
      headers: validHeaders,
      body: JSON.stringify({
        baseName: '../pwned',
        jsonContent: '{}',
        mdContent: '# evil',
      }),
    });
    expect(badBase.status).toBe(400);

    // Valid sync-notebook writes both .inkfolio.json and .md
    const pkgJson = JSON.stringify({ format: 'inkfolio-v1', notebook: { id: 'nb1', title: 'Test' } });
    const mdText = '# Test\n\nBody';
    const syncRes = await rawRequest('/api/local-sync/sync-notebook', {
      method: 'POST',
      headers: validHeaders,
      body: JSON.stringify({
        baseName: 'so-tay-demo_1',
        jsonContent: pkgJson,
        mdContent: mdText,
      }),
    });
    expect(syncRes.status).toBe(200);
    expect(fs.existsSync(path.join(tempSyncDir, 'so-tay-demo_1.inkfolio.json'))).toBe(true);
    expect(fs.existsSync(path.join(tempSyncDir, 'so-tay-demo_1.md'))).toBe(true);

    // List synced notebooks
    const listRes = await rawRequest('/api/local-sync/list');
    expect(listRes.status).toBe(200);
    const listData = JSON.parse(listRes.body) as { files: { name: string; content: string }[] };
    expect(listData.files).toHaveLength(1);
    expect(listData.files[0].name).toBe('so-tay-demo_1.inkfolio.json');

    // Disconnect
    const discRes = await rawRequest('/api/local-sync/disconnect', {
      method: 'POST',
      headers: { Origin: `http://127.0.0.1:${PORT}` },
    });
    expect(discRes.status).toBe(200);

    const status1 = await rawRequest('/api/local-sync/status');
    expect(JSON.parse(status1.body).syncDir).toBeNull();
  });

  it('serves landing at / and SPA fallback at /app/ and /app/unknown', async () => {
    const landing = await rawRequest('/');
    expect(landing.status).toBe(200);
    expect(landing.headers['content-type']).toContain('text/html');
    expect(landing.body).toContain('InkFolio');

    const appIndex = fs.readFileSync(path.join(REPO_ROOT, 'dist', 'app', 'index.html'), 'utf8');
    const appRoot = await rawRequest('/app/');
    expect(appRoot.status).toBe(200);
    expect(appRoot.body).toBe(appIndex);

    const appUnknown = await rawRequest('/app/unknown-route');
    expect(appUnknown.status).toBe(200);
    expect(appUnknown.body).toBe(appIndex);
  });
});
