import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const SERVER_SCRIPT = path.join(REPO_ROOT, 'launch', 'server.mjs');

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  port: number,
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
        port,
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

function waitForListeningPort(child: ChildProcess, timeoutMs = 8000): Promise<number> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for launch/server.mjs ephemeral port'));
    }, timeoutMs);

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timer);
      reject(new Error(`launch/server.mjs exited prematurely (code=${code}, signal=${signal})`));
    };

    child.once('exit', onExit);
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const match = /INKFOLIO_LISTENING_PORT=(\d+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        child.off('exit', onExit);
        resolve(Number(match[1]));
      }
    });
  });
}

async function stopChildAndWait(child: ChildProcess | null, timeoutMs = 5000): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

describe('launch/server.mjs security, local sync lifecycle, and SPA routing', () => {
  let child: ChildProcess | null = null;
  let port = 0;
  let tempRoot = '';
  let tempSyncDir = '';
  let tempDistDir = '';
  let tempSyncConfigPath = '';
  const fixtureLandingHtml = '<!doctype html><html><title>InkFolio</title><body>Landing</body></html>';
  const fixtureAppHtml = '<!doctype html><html><title>InkFolio App</title><body>App Shell</body></html>';

  beforeAll(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkfolio-sync-test-'));
    tempSyncDir = path.join(tempRoot, 'sync');
    tempDistDir = path.join(tempRoot, 'dist');
    tempSyncConfigPath = path.join(tempRoot, 'sync-config.json');

    fs.mkdirSync(tempSyncDir, { recursive: true });
    fs.mkdirSync(path.join(tempDistDir, 'app'), { recursive: true });
    fs.writeFileSync(path.join(tempDistDir, 'index.html'), fixtureLandingHtml, 'utf8');
    fs.writeFileSync(path.join(tempDistDir, 'app', 'index.html'), fixtureAppHtml, 'utf8');
    fs.writeFileSync(
      path.join(tempDistDir, 'manifest.webmanifest'),
      JSON.stringify({ name: 'InkFolio' }),
      'utf8'
    );

    child = spawn(process.execPath, [SERVER_SCRIPT, '--no-open'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        INKFOLIO_PORT: '0',
        INKFOLIO_SYNC_CONFIG: tempSyncConfigPath,
        INKFOLIO_DIST_DIR: tempDistDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    port = await waitForListeningPort(child);
  });

  afterAll(async () => {
    await stopChildAndWait(child);
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects untrusted Host, Origin, Sec-Fetch-Site, missing Origin/Referer on POST, wrong Content-Type, path traversal, and null bytes', async () => {
    // Bad Host header
    const badHost = await rawRequest(port, '/api/local-sync/status', {
      headers: { Host: `evil.com:${port}` },
    });
    expect(badHost.status).toBe(403);

    // Bad Origin
    const badOrigin = await rawRequest(port, '/api/local-sync/status', {
      headers: { Origin: 'https://evil.com' },
    });
    expect(badOrigin.status).toBe(403);

    // Sec-Fetch-Site: cross-site
    const crossSite = await rawRequest(port, '/api/local-sync/status', {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);

    // POST without Origin or Referer
    const noOriginPost = await rawRequest(port, '/api/local-sync/disconnect', {
      method: 'POST',
    });
    expect(noOriginPost.status).toBe(403);

    // POST with wrong Content-Type
    const badCt = await rawRequest(port, '/api/local-sync/set-folder', {
      method: 'POST',
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'text/plain',
      },
      body: '{}',
    });
    expect(badCt.status).toBe(415);

    // Static path traversal
    const traversal = await rawRequest(port, '/../../package.json');
    expect(traversal.status).toBe(403);

    // Encoded null byte returns 400 and does not crash server
    const nullByte = await rawRequest(port, '/%00index.html');
    expect(nullByte.status).toBe(400);
    const stillAlive = await rawRequest(port, '/api/local-sync/status');
    expect(stillAlive.status).toBe(200);
  });

  it('runs complete sync lifecycle (status -> set-folder -> sync-notebook -> list -> disconnect) and blocks invalid baseName', async () => {
    const validHeaders = {
      Origin: `http://127.0.0.1:${port}`,
      'Content-Type': 'application/json',
    };

    const status0 = await rawRequest(port, '/api/local-sync/status');
    expect(status0.status).toBe(200);
    expect(JSON.parse(status0.body).available).toBe(true);

    const setRes = await rawRequest(port, '/api/local-sync/set-folder', {
      method: 'POST',
      headers: validHeaders,
      body: JSON.stringify({ syncDir: tempSyncDir }),
    });
    expect(setRes.status).toBe(200);
    expect(JSON.parse(setRes.body)).toEqual({ ok: true, syncDir: tempSyncDir });

    // Reject traversal baseName
    const badBase = await rawRequest(port, '/api/local-sync/sync-notebook', {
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
    const syncRes = await rawRequest(port, '/api/local-sync/sync-notebook', {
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
    const listRes = await rawRequest(port, '/api/local-sync/list');
    expect(listRes.status).toBe(200);
    const listData = JSON.parse(listRes.body) as { files: { name: string; content: string }[] };
    expect(listData.files).toHaveLength(1);
    expect(listData.files[0].name).toBe('so-tay-demo_1.inkfolio.json');

    // Disconnect
    const discRes = await rawRequest(port, '/api/local-sync/disconnect', {
      method: 'POST',
      headers: { Origin: `http://127.0.0.1:${port}` },
    });
    expect(discRes.status).toBe(200);

    const status1 = await rawRequest(port, '/api/local-sync/status');
    expect(JSON.parse(status1.body).syncDir).toBeNull();
  });

  it('serves landing at / and SPA fallback at /app/ and /app/unknown', async () => {
    const landing = await rawRequest(port, '/');
    expect(landing.status).toBe(200);
    expect(landing.headers['content-type']).toContain('text/html');
    expect(landing.body).toBe(fixtureLandingHtml);

    const appRoot = await rawRequest(port, '/app/');
    expect(appRoot.status).toBe(200);
    expect(appRoot.body).toBe(fixtureAppHtml);

    const appUnknown = await rawRequest(port, '/app/unknown-route');
    expect(appUnknown.status).toBe(200);
    expect(appUnknown.body).toBe(fixtureAppHtml);
  });
});
