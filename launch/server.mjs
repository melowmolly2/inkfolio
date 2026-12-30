import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function readCliArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const inline = process.argv.find((arg) => arg.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : null;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(
  readCliArg('--dist-dir') || process.env.INKFOLIO_DIST_DIR || path.resolve(__dirname, '../dist')
);
const SYNC_CONFIG_PATH = path.resolve(
  readCliArg('--sync-config') ||
    process.env.INKFOLIO_SYNC_CONFIG ||
    path.join(__dirname, 'sync-config.json')
);
const HOST = '127.0.0.1';
const rawPortOverride = readCliArg('--port') ?? process.env.INKFOLIO_PORT;
const parsedPort =
  rawPortOverride !== undefined && rawPortOverride !== null && rawPortOverride !== ''
    ? Number(rawPortOverride)
    : 41735;
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 41735;
let activePort = PORT;
const ALLOWED_HOSTS = new Set();
const ALLOWED_ORIGINS = new Set();
const NO_OPEN = process.argv.includes('--no-open');
const MAX_JSON_BODY_BYTES = 50 * 1024 * 1024; // 50MB

function updateAllowedBindings(port) {
  activePort = port;
  ALLOWED_HOSTS.clear();
  ALLOWED_HOSTS.add(`${HOST}:${port}`);
  ALLOWED_HOSTS.add(`localhost:${port}`);
  ALLOWED_ORIGINS.clear();
  ALLOWED_ORIGINS.add(`http://${HOST}:${port}`);
  ALLOWED_ORIGINS.add(`http://localhost:${port}`);
}

if (PORT > 0) {
  updateAllowedBindings(PORT);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function readSyncConfig() {
  try {
    if (!fs.existsSync(SYNC_CONFIG_PATH)) {
      return { syncDir: null };
    }
    const raw = fs.readFileSync(SYNC_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const dir = typeof parsed?.syncDir === 'string' && parsed.syncDir.trim() ? parsed.syncDir : null;
    if (dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      return { syncDir: dir };
    }
    return { syncDir: null };
  } catch {
    return { syncDir: null };
  }
}

function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

function writeSyncConfig(syncDir) {
  writeFileAtomic(
    SYNC_CONFIG_PATH,
    JSON.stringify({ syncDir: syncDir || null }, null, 2)
  );
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function openNativeFolderDialog(initialDir) {
  return new Promise((resolve, reject) => {
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.ShowInTaskbar = $false
$owner.WindowState = 'Minimized'
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Chon thu muc dong bo cho InkFolio (OneDrive, Obsidian...)'
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $true
$initDir = $env:INKFOLIO_INITIAL_DIR
if ($initDir -and (Test-Path -LiteralPath $initDir)) {
  $dlg.SelectedPath = $initDir
}
$result = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
  [Console]::Out.Write($dlg.SelectedPath)
}
`;
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        env: { ...process.env, INKFOLIO_INITIAL_DIR: typeof initialDir === 'string' ? initialDir : '' },
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const selected = (stdout || '').trim();
        resolve(selected || null);
      }
    );
  });
}

function isAllowedLocalRequest(req) {
  const remote = req.socket.remoteAddress || '';
  if (remote && remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
    return false;
  }

  const host = String(req.headers.host || '').toLowerCase();
  if (host && !ALLOWED_HOSTS.has(host)) {
    return false;
  }

  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(String(origin).toLowerCase())) {
    return false;
  }

  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const hasValidOrigin = Boolean(origin && ALLOWED_ORIGINS.has(String(origin).toLowerCase()));
    const referer = String(req.headers.referer || '').toLowerCase();
    const hasValidReferer = Array.from(ALLOWED_ORIGINS).some((allowed) =>
      referer.startsWith(`${allowed}/`)
    );
    if (!hasValidOrigin && !hasValidReferer) {
      return false;
    }
  }

  return true;
}

function isJsonContentType(req) {
  return String(req.headers['content-type'] || '')
    .toLowerCase()
    .includes('application/json');
}

async function handleApiRequest(req, res, urlPath) {
  if (!isAllowedLocalRequest(req)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/local-sync/status') {
    const cfg = readSyncConfig();
    sendJson(res, 200, { available: true, syncDir: cfg.syncDir });
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/local-sync/pick-folder') {
    try {
      const cfg = readSyncConfig();
      const picked = await openNativeFolderDialog(cfg.syncDir);
      if (!picked) {
        sendJson(res, 200, { ok: false, cancelled: true, syncDir: cfg.syncDir });
        return true;
      }
      if (!fs.existsSync(picked) || !fs.statSync(picked).isDirectory()) {
        sendJson(res, 400, { ok: false, error: 'Invalid directory' });
        return true;
      }
      writeSyncConfig(picked);
      sendJson(res, 200, { ok: true, syncDir: picked });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err) });
    }
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/local-sync/set-folder') {
    if (!isJsonContentType(req)) {
      sendJson(res, 415, { ok: false, error: 'Content-Type must be application/json' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const syncDir = typeof body?.syncDir === 'string' ? body.syncDir.trim() : '';
      if (!syncDir || !fs.existsSync(syncDir) || !fs.statSync(syncDir).isDirectory()) {
        sendJson(res, 400, { ok: false, error: 'Thư mục không tồn tại' });
        return true;
      }
      writeSyncConfig(syncDir);
      sendJson(res, 200, { ok: true, syncDir });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: String(err) });
    }
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/local-sync/disconnect') {
    writeSyncConfig(null);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/local-sync/sync-notebook') {
    if (!isJsonContentType(req)) {
      sendJson(res, 415, { ok: false, error: 'Content-Type must be application/json' });
      return true;
    }
    try {
      const cfg = readSyncConfig();
      if (!cfg.syncDir) {
        sendJson(res, 400, { ok: false, error: 'Chưa chọn thư mục đồng bộ' });
        return true;
      }
      const body = await readJsonBody(req);
      const baseName = typeof body?.baseName === 'string' ? body.baseName.trim() : '';
      if (!/^[a-zA-Z0-9_-]+$/.test(baseName)) {
        sendJson(res, 400, { ok: false, error: 'Invalid baseName' });
        return true;
      }
      const jsonContent = typeof body?.jsonContent === 'string' ? body.jsonContent : '';
      const mdContent = typeof body?.mdContent === 'string' ? body.mdContent : '';
      const rawSegments = Array.isArray(body?.folderSegments) ? body.folderSegments : [];
      const safeSegments = rawSegments
        .slice(0, 8)
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter(
          (s) =>
            s.length > 0 &&
            s.length <= 60 &&
            s !== '.' &&
            s !== '..' &&
            !/[<>:"/\\|?*]/.test(s) &&
            !Array.from(s).some((ch) => ch.charCodeAt(0) < 32)
        );

      const resolvedRoot = path.resolve(cfg.syncDir);
      const targetDir = path.resolve(resolvedRoot, ...safeSegments);
      if (targetDir !== resolvedRoot && !targetDir.startsWith(`${resolvedRoot}${path.sep}`)) {
        sendJson(res, 400, { ok: false, error: 'Invalid folderSegments' });
        return true;
      }
      fs.mkdirSync(targetDir, { recursive: true });

      const jsonName = `${baseName}.inkfolio.json`;
      const mdName = `${baseName}.md`;
      const jsonPath = path.join(targetDir, jsonName);
      const mdPath = path.join(targetDir, mdName);
      writeFileAtomic(jsonPath, jsonContent);
      writeFileAtomic(mdPath, mdContent);

      if (Array.isArray(body?.svgAttachments) && body.svgAttachments.length > 0) {
        const attDir = path.join(cfg.syncDir, 'attachments');
        fs.mkdirSync(attDir, { recursive: true });
        for (const att of body.svgAttachments) {
          const attName = typeof att?.name === 'string' ? att.name.trim() : '';
          const attContent = typeof att?.content === 'string' ? att.content : '';
          if (!/^[a-zA-Z0-9_-]+\.svg$/.test(attName) || !attContent) continue;
          writeFileAtomic(path.join(attDir, attName), attContent);
        }
      }

      // Remove stale renamed or moved copies sharing the same notebook ID suffix (-<alnumId>)
      const suffixMatch = baseName.match(/-([a-zA-Z0-9]{4,12})$/);
      if (suffixMatch) {
        const idSuffix = suffixMatch[1];
        const samePath = (a, b) =>
          process.platform === 'win32'
            ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
            : path.resolve(a) === path.resolve(b);
        const cleanupStale = (dir, depth) => {
          if (depth > 8) return;
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isSymbolicLink()) continue;
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                if (entry.name === 'attachments' || entry.name.startsWith('.')) continue;
                cleanupStale(full, depth + 1);
              } else if (entry.isFile()) {
                if (
                  (entry.name.endsWith(`-${idSuffix}.inkfolio.json`) && !samePath(full, jsonPath)) ||
                  (entry.name.endsWith(`-${idSuffix}.md`) && !samePath(full, mdPath))
                ) {
                  fs.unlinkSync(full);
                }
              }
            }
          } catch {
            // Ignore cleanup failure
          }
        };
        cleanupStale(resolvedRoot, 0);
      }

      sendJson(res, 200, { ok: true, syncDir: cfg.syncDir });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err) });
    }
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/local-sync/list') {
    try {
      const cfg = readSyncConfig();
      if (!cfg.syncDir) {
        sendJson(res, 200, { ok: true, syncDir: null, files: [] });
        return true;
      }
      const files = [];
      const collectSyncedFiles = (dir, depth) => {
        if (depth > 8) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === 'attachments' || entry.name.startsWith('.')) continue;
            collectSyncedFiles(fullPath, depth + 1);
            continue;
          }
          if (!entry.isFile() || !entry.name.endsWith('.inkfolio.json')) continue;
          try {
            files.push({
              name: entry.name,
              content: fs.readFileSync(fullPath, 'utf8'),
            });
          } catch {
            // Skip unreadable file
          }
        }
      };
      collectSyncedFiles(cfg.syncDir, 0);
      sendJson(res, 200, { ok: true, syncDir: cfg.syncDir, files });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err) });
    }
    return true;
  }

  return false;
}

function isServerAlreadyRunning() {
  const healthUrl = `http://${HOST}:${activePort}/manifest.webmanifest`;
  return new Promise((resolve) => {
    const req = http.get(healthUrl, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function findChromiumBrowser() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const candidates = [
    path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];

  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function openAppWindow() {
  if (NO_OPEN) return;
  const appUrl = `http://${HOST}:${activePort}/app/`;
  const browserPath = findChromiumBrowser();
  if (browserPath) {
    const child = spawn(browserPath, [`--app=${appUrl}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return;
  }

  const fallback = spawn('cmd.exe', ['/c', 'start', '', appUrl], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  fallback.unref();
}

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath.startsWith('/api/local-sync/')) {
      void handleApiRequest(req, res, urlPath).then((handled) => {
        if (!handled) {
          sendJson(res, 404, { ok: false, error: 'Not found' });
        }
      });
      return;
    }

    let relPath;
    try {
      relPath = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    if (relPath.includes('\0')) {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    relPath = relPath.replace(/^\/+/, '');
    let filePath = path.resolve(DIST_DIR, relPath);

    // Prevent path traversal outside DIST_DIR
    if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      const dirIndex = path.join(filePath, 'index.html');
      filePath = fs.existsSync(dirIndex) ? dirIndex : path.join(DIST_DIR, 'index.html');
    } else if (!fs.existsSync(filePath)) {
      filePath =
        urlPath === '/app' || urlPath.startsWith('/app/')
          ? path.join(DIST_DIR, 'app', 'index.html')
          : path.join(DIST_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const isNoCache =
        ext === '.html' || ext === '.webmanifest' || path.basename(filePath) === 'sw.js';
      const isHashedAsset = urlPath.startsWith('/assets/');
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': isNoCache
          ? 'no-cache'
          : isHashedAsset
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600, must-revalidate',
      });
      res.end(data);
    });
  });

  server.listen(PORT, HOST, () => {
    const addr = server.address();
    const listeningPort = typeof addr === 'object' && addr ? addr.port : PORT;
    updateAllowedBindings(listeningPort);
    if (NO_OPEN || rawPortOverride !== undefined) {
      process.stdout.write(`INKFOLIO_LISTENING_PORT=${listeningPort}\n`);
    }
    openAppWindow();
  });
}

const hasExplicitPort = rawPortOverride !== undefined && rawPortOverride !== null && rawPortOverride !== '';
const alreadyUp = PORT > 0 && !hasExplicitPort ? await isServerAlreadyRunning() : false;
if (alreadyUp) {
  openAppWindow();
  process.exit(0);
} else {
  startStaticServer();
}
