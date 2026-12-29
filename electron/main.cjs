const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, session, shell, safeStorage } = require('electron');

// Prevent EPIPE / EBADF crashes on Windows GUI .exe launches where no console is attached.
for (const stream of [process.stdout, process.stderr]) {
  if (stream && typeof stream.on === 'function') {
    stream.on('error', () => {});
  }
}

let desktopUserDataDir = '';
const recentServerLogs = [];
let serverExitedInfo = null;
let lastResolvedPort = 3000;
let lastMasterKeyB64 = '';
let isBootstrappingBackend = false;

function getDesktopLogPath() {
  if (!desktopUserDataDir) return '';
  return path.join(desktopUserDataDir, 'piagent-desktop.log');
}

function appendDesktopLog(level, message) {
  const clean = String(message ?? '').replace(/\r/g, '').trimEnd();
  if (!clean) return;
  const stamp = new Date().toISOString();
  const formatted = `[${stamp}] [${level}] ${clean}\n`;

  try {
    const stream = level === 'ERROR' ? process.stderr : process.stdout;
    if (stream && stream.writable && !stream.destroyed) {
      stream.write(formatted);
    }
  } catch {
    // ignore broken stdout/stderr pipes in GUI builds
  }

  const logPath = getDesktopLogPath();
  if (!logPath) return;
  try {
    fs.mkdirSync(desktopUserDataDir, { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
      const prev = fs.readFileSync(logPath, 'utf8');
      fs.writeFileSync(logPath, prev.slice(-512 * 1024), 'utf8');
    }
    fs.appendFileSync(logPath, formatted, 'utf8');
  } catch {
    // non-fatal log write failure
  }
}

function recordServerLog(chunk, isErr = false) {
  const text = String(chunk ?? '').replace(/\r/g, '');
  if (!text) return;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    recentServerLogs.push(isErr ? `[ERR] ${trimmed}` : trimmed);
    if (recentServerLogs.length > 40) {
      recentServerLogs.shift();
    }
  }
  appendDesktopLog(isErr ? 'SERVER-ERR' : 'SERVER', text);
}

process.on('uncaughtException', (err) => {
  appendDesktopLog('ERROR', `uncaughtException: ${err && err.stack ? err.stack : String(err)}`);
});
process.on('unhandledRejection', (reason) => {
  appendDesktopLog(
    'ERROR',
    `unhandledRejection: ${reason instanceof Error && reason.stack ? reason.stack : String(reason)}`,
  );
});

let autoUpdater = null;
let autoUpdaterLoadError = '';
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (err) {
  autoUpdater = null;
  autoUpdaterLoadError = err instanceof Error ? err.message : String(err);
  appendDesktopLog('ERROR', `[electron] No se pudo cargar electron-updater: ${autoUpdaterLoadError}`);
}

app.setName('PiAgent');
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('com.piagent.desktop');
}

let mainWindow = null;
let serverProcess = null;
let isQuitting = false;

const isCliVaultBridge =
  process.argv.includes('--pi-cli-vault-bridge') ||
  process.env.PIAGENT_CLI_VAULT_BRIDGE === '1';

const singleInstanceLock = isCliVaultBridge
  ? true
  : app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else if (!isCliVaultBridge) {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getOrCreateMasterKeyBase64(userDataDir) {
  try {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
      return '';
    }
    fs.mkdirSync(userDataDir, { recursive: true });
    const masterFile = path.join(userDataDir, 'vault.master.bin');
    const legacyKeyFile = path.join(userDataDir, 'vault.key');
    if (fs.existsSync(masterFile)) {
      const encryptedBuf = fs.readFileSync(masterFile);
      const decryptedB64 = safeStorage.decryptString(encryptedBuf).trim();
      const raw = Buffer.from(decryptedB64, 'base64');
      if (raw.length === 32) {
        return decryptedB64;
      }
      console.warn(
        '[electron] vault.master.bin existente no tiene 32 bytes; se conserva sin sobrescribir y se usa fallback seguro.',
      );
      return '';
    }
    // If the user previously created secrets using vault.key (e.g. local server/Node mode),
    // adopt that exact key into vault.master.bin so keys persist seamlessly across modes/updates.
    let keyToProtectB64 = '';
    if (fs.existsSync(legacyKeyFile)) {
      const existingRaw = fs.readFileSync(legacyKeyFile, 'utf8').trim();
      if (Buffer.from(existingRaw, 'base64').length === 32) {
        keyToProtectB64 = existingRaw;
      }
    }
    if (!keyToProtectB64) {
      keyToProtectB64 = crypto.randomBytes(32).toString('base64');
    }
    const encrypted = safeStorage.encryptString(keyToProtectB64);
    fs.writeFileSync(masterFile, encrypted, { mode: 0o600 });
    return keyToProtectB64;
  } catch (err) {
    console.warn(
      '[electron] Almacenamiento seguro del sistema (safeStorage) no disponible; se conserva respaldo cifrado local en vault.key:',
      err instanceof Error ? err.message : String(err),
    );
    return '';
  }
}

function tryBindPort(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(null));
    tester.once('listening', () => {
      const addr = tester.address();
      const chosen =
        addr && typeof addr === 'object' ? addr.port : port;
      tester.close(() => resolve(chosen));
    });
    tester.listen(port, '127.0.0.1');
  });
}

async function resolveLoopbackPort() {
  // Retry preferred port 3000 briefly after auto-update restarts so Chromium keeps the exact same
  // localStorage / IndexedDB origin without falling back prematurely to a random port.
  for (let attempt = 0; attempt < 8; attempt++) {
    const preferred = await tryBindPort(3000);
    if (preferred) return preferred;
    await new Promise((r) => setTimeout(r, 250));
  }
  for (const stablePort of [31416, 31417, 31418, 31419]) {
    const chosen = await tryBindPort(stablePort);
    if (chosen) return chosen;
  }
  const fallback = await tryBindPort(0);
  return fallback || 3416;
}

function probeHealthUrl(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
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

async function resolveReachableAppUrl(port) {
  // Prefer localhost first so existing Chromium localStorage / IndexedDB origins remain untouched.
  // If localhost stalls on Windows (IPv6 ::1 vs IPv4 127.0.0.1 mismatch or proxy hook), fall back seamlessly.
  const localhostUrl = `http://localhost:${port}`;
  const ipv4Url = `http://127.0.0.1:${port}`;
  const okLocalhost = await probeHealthUrl(`${localhostUrl}/api/health`, 1400);
  if (okLocalhost) return localhostUrl;
  appendDesktopLog('INFO', `[electron] localhost:${port} no respondió rápido; usando ${ipv4Url}`);
  return ipv4Url;
}

function waitForBackendHealth(port, timeoutMs = 25000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (serverExitedInfo) {
        reject(
          new Error(
            serverExitedInfo.error
              ? `Error al iniciar el servidor interno: ${serverExitedInfo.error}`
              : `El servidor interno se cerró prematuramente (código ${serverExitedInfo.code ?? 'desconocido'}).`,
          ),
        );
        return;
      }

      const req = http.get(
        `http://127.0.0.1:${port}/api/health`,
        { timeout: 1500 },
        (res) => {
          res.resume();
          if (res.statusCode === 200) {
            resolve();
            return;
          }
          retry();
        },
      );
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (serverExitedInfo) {
        reject(
          new Error(
            serverExitedInfo.error
              ? `Error al iniciar el servidor interno: ${serverExitedInfo.error}`
              : `El servidor interno se cerró prematuramente (código ${serverExitedInfo.code ?? 'desconocido'}).`,
          ),
        );
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error('El servidor interno de PiAgent no respondió a tiempo.'));
        return;
      }
      setTimeout(poll, 220);
    };

    poll();
  });
}

function startBackendServer(port, userDataDir, masterKeyB64) {
  stopBackendServer();
  serverExitedInfo = null;
  recentServerLogs.length = 0;

  const appRoot = app.getAppPath();
  const documentsOutputDir = path.join(
    app.getPath('documents'),
    'PiAgent',
    'Outputs',
  );
  try {
    fs.mkdirSync(documentsOutputDir, { recursive: true });
  } catch {
    // non-fatal
  }

  const baseEnv = {
    ...process.env,
    PORT: String(port),
    PIAGENT_HOST: '127.0.0.1',
    PIAGENT_DESKTOP_APP: '1',
    PIAGENT_DATA_DIR: userDataDir,
    GFLOW_CLI_OUTPUT_DIR: documentsOutputDir,
  };
  if (masterKeyB64) {
    baseEnv.PIAGENT_VAULT_MASTER_KEY = masterKeyB64;
  }

  const packagedServer = path.join(
    process.resourcesPath,
    'dist-desktop',
    'server.mjs',
  );
  const packagedDist = path.join(process.resourcesPath, 'dist');
  const localBundledServer = path.join(appRoot, 'dist-desktop', 'server.mjs');
  const localDist = path.join(appRoot, 'dist');

  let command = process.execPath;
  let args = [];
  let env = { ...baseEnv };

  if (app.isPackaged && fs.existsSync(packagedServer)) {
    args = [packagedServer];
    env = {
      ...env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PIAGENT_DIST_DIR: packagedDist,
    };
  } else if (
    process.env.PIAGENT_DESKTOP_MODE !== 'dev' &&
    fs.existsSync(localBundledServer) &&
    fs.existsSync(path.join(localDist, 'index.html'))
  ) {
    args = [localBundledServer];
    env = {
      ...env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PIAGENT_DIST_DIR: localDist,
    };
  } else {
    const tsxCli = path.join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const serverTs = path.join(appRoot, 'server.ts');
    args = fs.existsSync(tsxCli) ? [tsxCli, serverTs] : [serverTs];
    env = {
      ...env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'development',
    };
  }

  appendDesktopLog('INFO', `[electron] Iniciando servidor interno en puerto ${port} (${args[0] || 'unknown'})`);

  try {
    const proc = spawn(command, args, {
      cwd: app.isPackaged ? userDataDir : appRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    serverProcess = proc;

    proc.stdout?.on('data', (chunk) => recordServerLog(chunk, false));
    proc.stderr?.on('data', (chunk) => recordServerLog(chunk, true));
    proc.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      appendDesktopLog('ERROR', `[electron] Error al lanzar proceso del servidor: ${msg}`);
      if (serverProcess === proc) {
        serverExitedInfo = { code: null, signal: null, error: msg };
        serverProcess = null;
      }
    });
    proc.on('exit', (code, signal) => {
      if (!isQuitting && serverProcess === proc) {
        appendDesktopLog('ERROR', `[electron] Backend exited unexpectedly (code=${code}, signal=${signal})`);
        serverExitedInfo = { code, signal, error: '' };
      }
      if (serverProcess === proc) {
        serverProcess = null;
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    appendDesktopLog('ERROR', `[electron] Falló spawn del servidor interno: ${msg}`);
    serverExitedInfo = { code: null, signal: null, error: msg };
    serverProcess = null;
  }
}

function stopBackendServer() {
  const proc = serverProcess;
  serverProcess = null;
  if (!proc) return;
  const pid = proc.pid;
  try {
    if (!proc.killed) {
      proc.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
    try {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {
      // ignore
    }
  }
}

function getCleanDesktopUserAgent() {
  const base = app.userAgentFallback || '';
  const cleaned = base
    .replace(/\s+PiAgent\/[^\s]+/gi, '')
    .replace(/\s+Electron\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return (
    cleaned ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
  );
}

function isAllowedAuthPopup(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'accounts.google.com' ||
      host === 'apis.google.com' ||
      host === 'ssl.gstatic.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.google.com') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.gstatic.com')
    );
  } catch {
    return false;
  }
}

function buildDesktopMenu() {
  const template = [
    {
      label: 'PiAgent',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'forceReload', label: 'Forzar recarga' },
        { role: 'toggleDevTools', label: 'Herramientas de desarrollador' },
        { type: 'separator' },
        { role: 'quit', label: 'Salir' },
      ],
    },
    {
      label: 'Edición',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Vista',
      submenu: [
        { role: 'resetZoom', label: 'Zoom normal' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSplashDataUrl(versionLabel) {
  const safeVer = escapeHtml(versionLabel || '3.2.8');
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>PiAgent</title><style>
    *{box-sizing:border-box}body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
    .card{text-align:center;padding:36px 40px;border:1px solid #1e293b;border-radius:20px;background:#111c33;max-width:420px;width:90%}
    .ring{width:44px;height:44px;margin:0 auto 18px;border-radius:999px;border:3px solid #1e293b;border-top-color:#38bdf8;animation:spin .85s linear infinite}
    h1{margin:0 0 6px;font-size:20px;font-weight:700;color:#fff}
    p{margin:0;font-size:13px;color:#94a3b8}
    .ver{margin-top:14px;font-family:monospace;font-size:11px;color:#38bdf8}
    @keyframes spin{to{transform:rotate(360deg)}}
  </style></head><body><div class="card"><div class="ring"></div><h1>Iniciando PiAgent</h1><p>Preparando servidor local y bóveda cifrada...</p><div class="ver">v${safeVer}</div></div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function buildRecoveryDataUrl(errorMessage, logsText) {
  const safeErr = escapeHtml(errorMessage || 'No se pudo iniciar PiAgent.');
  const safeLogs = escapeHtml(logsText || 'Sin registros adicionales.');
  const safeLogPath = escapeHtml(getDesktopLogPath() || '');
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>PiAgent · Recuperación</title><style>
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px}
    .card{max-width:640px;width:100%;border:1px solid #334155;border-radius:18px;background:#111c33;padding:28px}
    h1{margin:0 0 8px;font-size:19px;color:#fff}
    p{margin:0 0 14px;font-size:13px;color:#cbd5e1;line-height:1.5}
    pre{margin:0 0 16px;padding:12px;border-radius:10px;background:#020617;border:1px solid #1e293b;color:#94a3b8;font-size:11px;max-height:200px;overflow:auto;white-space:pre-wrap;word-break:break-word}
    .actions{display:flex;flex-wrap:wrap;gap:10px}
    a.btn{display:inline-flex;align-items:center;padding:9px 16px;border-radius:10px;font-size:13px;font-weight:600;text-decoration:none}
    a.primary{background:#0284c7;color:#fff}
    a.secondary{background:#1e293b;color:#e2e8f0;border:1px solid #334155}
    .hint{margin-top:12px;font-size:11px;color:#64748b;word-break:break-all}
  </style></head><body><div class="card"><h1>PiAgent tuvo un problema al iniciar</h1><p>${safeErr}</p><pre>${safeLogs}</pre><div class="actions"><a class="btn primary" href="piagent-recovery://retry">Reintentar inicio</a><a class="btn secondary" href="piagent-recovery://open-logs">Abrir carpeta de registros</a></div>${safeLogPath ? `<div class="hint">Registro: ${safeLogPath}</div>` : ''}</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function clearStaleDesktopServiceWorkers() {
  try {
    // Only clear compiled SW/asset caches so updates never freeze on stale chunks.
    // Bounded by a short timeout so locked cache handles after an upgrade never stall launch.
    let timer = null;
    await Promise.race([
      session.defaultSession.clearStorageData({
        storages: ['serviceworkers', 'cachestorage'],
      }),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 2500);
      }),
    ]);
    if (timer) clearTimeout(timer);
    appendDesktopLog('INFO', '[electron] Cachés de Service Worker obsoletos limpiados (datos de usuario intactos).');
  } catch (err) {
    appendDesktopLog(
      'WARN',
      `[electron] No se pudieron limpiar cachés de Service Worker: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function showRecoveryScreen(errorMessage) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const logsTail = recentServerLogs.slice(-18).join('\n');
  void mainWindow.loadURL(buildRecoveryDataUrl(errorMessage, logsTail));
}

async function bootstrapAndLoadApp() {
  if (isBootstrappingBackend || !desktopUserDataDir) return;
  isBootstrappingBackend = true;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadURL(buildSplashDataUrl(updaterState.currentVersion));
    }
    const port = await resolveLoopbackPort();
    lastResolvedPort = port;
    startBackendServer(port, desktopUserDataDir, lastMasterKeyB64);

    await waitForBackendHealth(port, 25000);
    if (!mainWindow || mainWindow.isDestroyed()) return;

    const targetUrl = await resolveReachableAppUrl(port);
    appendDesktopLog('INFO', `[electron] Cargando interfaz desde ${targetUrl}`);
    mainWindow.__piFallbackTried = targetUrl.includes('127.0.0.1');
    await mainWindow.loadURL(targetUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    appendDesktopLog('ERROR', `[electron] Failed waiting for backend: ${msg}`);
    showRecoveryScreen(msg);
  } finally {
    isBootstrappingBackend = false;
  }
}

function ensureMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'PiAgent',
    icon: path.join(__dirname, iconFile),
    backgroundColor: '#0f172a',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const cleanUa = getCleanDesktopUserAgent();
  mainWindow.webContents.setUserAgent(cleanUa);

  const allowedPermissions = new Set([
    'media',
    'camera',
    'microphone',
    'audioCapture',
    'videoCapture',
    'clipboard-read',
    'clipboard-write',
    'clipboard-sanitized-write',
    'mediaKeySystem',
    'display-capture',
    'notifications',
  ]);
  const isLocalPiOrigin = (rawUrl) => {
    if (!rawUrl) return true;
    try {
      const u = new URL(rawUrl);
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch {
      return false;
    }
  };
  const winSession = mainWindow.webContents.session;
  winSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    return allowedPermissions.has(permission) && isLocalPiOrigin(requestingOrigin);
  });
  winSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = (details && details.requestingUrl) || wc.getURL() || '';
    callback(allowedPermissions.has(permission) && isLocalPiOrigin(origin));
  });
  if (typeof winSession.setDevicePermissionHandler === 'function') {
    winSession.setDevicePermissionHandler((details) => {
      return isLocalPiOrigin(details?.origin || '');
    });
  }

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl === 'piagent-recovery://retry') {
      event.preventDefault();
      void bootstrapAndLoadApp();
      return;
    }
    if (targetUrl === 'piagent-recovery://open-logs') {
      event.preventDefault();
      if (desktopUserDataDir) {
        void shell.openPath(desktopUserDataDir);
      }
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith('data:')) return;
    appendDesktopLog(
      'ERROR',
      `[electron] did-fail-load code=${errorCode} desc=${errorDescription} url=${validatedURL}`,
    );
    if (
      validatedURL &&
      validatedURL.startsWith(`http://localhost:${lastResolvedPort}`) &&
      !mainWindow.__piFallbackTried
    ) {
      mainWindow.__piFallbackTried = true;
      const fallbackUrl = `http://127.0.0.1:${lastResolvedPort}`;
      appendDesktopLog('INFO', `[electron] Reintentando carga en ${fallbackUrl}`);
      void mainWindow.loadURL(fallbackUrl);
      return;
    }
    showRecoveryScreen(`Error cargando la interfaz (${errorDescription || errorCode}).`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appendDesktopLog(
      'ERROR',
      `[electron] render-process-gone reason=${details?.reason} exitCode=${details?.exitCode}`,
    );
    if (!isQuitting && details?.reason !== 'clean-exit') {
      showRecoveryScreen(`La ventana gráfica de PiAgent se detuvo (${details?.reason || 'error'}).`);
    }
  });

  mainWindow.on('unresponsive', () => {
    appendDesktopLog('WARN', '[electron] Ventana marcada como no responsiva.');
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 700,
          title: 'Iniciar sesión con Google · PiAgent',
          autoHideMenuBar: true,
          parent: mainWindow,
          modal: false,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWindow) => {
    childWindow.webContents.setUserAgent(cleanUa);
    childWindow.setAutoHideMenuBar(true);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(buildSplashDataUrl(updaterState.currentVersion));
  return mainWindow;
}

function getUpdateConfigPath(userDataDir) {
  return path.join(userDataDir, 'update-config.json');
}

function readUpdateConfig(userDataDir) {
  const defaultFeed = (process.env.PIAGENT_UPDATE_URL || '').trim();
  const cfgPath = getUpdateConfigPath(userDataDir);
  if (!fs.existsSync(cfgPath)) {
    return { feedUrl: defaultFeed, autoCheck: true };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return {
      feedUrl:
        typeof parsed?.feedUrl === 'string' ? parsed.feedUrl.trim() : defaultFeed,
      autoCheck: parsed?.autoCheck !== false,
    };
  } catch {
    return { feedUrl: defaultFeed, autoCheck: true };
  }
}

function writeUpdateConfig(userDataDir, feedUrl) {
  const cfgPath = getUpdateConfigPath(userDataDir);
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ feedUrl, autoCheck: true, updatedAt: Date.now() }, null, 2),
    { mode: 0o600 },
  );
}

function validateUpdateFeedUrl(rawUrl) {
  const clean = (rawUrl || '').trim();
  if (!clean) return { ok: true, url: '' };
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'La URL de actualizaciones debe usar https://.' };
    }
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1'
    ) {
      return {
        ok: false,
        error: 'Usa https:// para servidores de actualización remotos.',
      };
    }
    return { ok: true, url: clean.replace(/\/+$/, '') };
  } catch {
    return { ok: false, error: 'URL de servidor de actualizaciones inválida.' };
  }
}

const MIN_DESKTOP_VERSION = '3.2.8';

function parseDesktopSemver(raw) {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareDesktopSemver(a, b) {
  const ta = parseDesktopSemver(a);
  const tb = parseDesktopSemver(b);
  if (!ta && !tb) return 0;
  if (!ta) return -1;
  if (!tb) return 1;
  if (ta[0] !== tb[0]) return ta[0] - tb[0];
  if (ta[1] !== tb[1]) return ta[1] - tb[1];
  return ta[2] - tb[2];
}

function resolveMonotonicAppVersion(userDataDir) {
  const candidates = [MIN_DESKTOP_VERSION];
  if (app.isPackaged) {
    const appVer = app.getVersion();
    if (parseDesktopSemver(appVer)) candidates.push(appVer);
  }
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && typeof pkg.version === 'string') candidates.push(pkg.version);
    }
  } catch {
    // ignore
  }
  try {
    const floorPath = path.join(app.getAppPath(), '.piagent-version.json');
    if (fs.existsSync(floorPath)) {
      const floor = JSON.parse(fs.readFileSync(floorPath, 'utf8'));
      if (floor && typeof floor.version === 'string') candidates.push(floor.version);
    }
  } catch {
    // ignore
  }

  let existing = null;
  const statePath = userDataDir ? path.join(userDataDir, 'version-state.json') : '';
  if (statePath && fs.existsSync(statePath)) {
    try {
      existing = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (existing && typeof existing.highestVersion === 'string') candidates.push(existing.highestVersion);
      if (existing && typeof existing.version === 'string') candidates.push(existing.version);
    } catch {
      existing = null;
    }
  }

  let best = MIN_DESKTOP_VERSION;
  for (const c of candidates) {
    if (parseDesktopSemver(c) && compareDesktopSemver(c, best) > 0) {
      best = c.trim().replace(/^v/i, '');
    }
  }

  if (statePath) {
    try {
      const prevBest = existing && (existing.highestVersion || existing.version);
      const isUpgrade = !prevBest || compareDesktopSemver(best, prevBest) > 0;
      if (isUpgrade || !fs.existsSync(statePath)) {
        fs.mkdirSync(userDataDir, { recursive: true });
        const history = Array.from(
          new Set([
            ...(Array.isArray(existing && existing.versionHistory) ? existing.versionHistory : []),
            best,
          ]),
        ).slice(-12);
        const payload = {
          version: best,
          highestVersion: best,
          displayVersion: `PiAgent ${best}`,
          previousVersion: isUpgrade && prevBest && prevBest !== best ? prevBest : (existing && existing.previousVersion) || null,
          versionHistory: history,
          updatedAt: new Date().toISOString(),
        };
        const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
        try {
          fs.renameSync(tmp, statePath);
        } catch {
          fs.copyFileSync(tmp, statePath);
          try { fs.unlinkSync(tmp); } catch {}
        }
      }
    } catch {
      // non-fatal desktop version state write warning
    }
  }

  return best;
}

const updaterState = {
  status: 'idle',
  currentVersion: resolveMonotonicAppVersion(''),
  availableVersion: null,
  progressPercent: 0,
  feedUrl: '',
  isPackaged: app.isPackaged,
  message: '',
  checkedAt: null,
};

function broadcastUpdaterState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pi-updater:status', { ...updaterState });
  }
}

function configureAutoUpdater(userDataDir) {
  const cfg = readUpdateConfig(userDataDir);
  updaterState.feedUrl = cfg.feedUrl;
  updaterState.currentVersion = resolveMonotonicAppVersion(userDataDir);
  updaterState.isPackaged = app.isPackaged;

  if (!autoUpdater) {
    updaterState.status = 'unsupported';
    updaterState.message = autoUpdaterLoadError
      ? `Módulo electron-updater no disponible: ${autoUpdaterLoadError}`
      : 'Módulo electron-updater no disponible en esta ejecución.';
    return;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    updaterState.status = 'checking';
    updaterState.message = 'Buscando nuevas versiones de PiAgent...';
    broadcastUpdaterState();
  });

  autoUpdater.on('update-available', (info) => {
    updaterState.status = 'available';
    updaterState.availableVersion = info?.version || null;
    updaterState.checkedAt = Date.now();
    updaterState.message = `Nueva versión v${info?.version || ''} disponible para descargar.`;
    broadcastUpdaterState();
  });

  autoUpdater.on('update-not-available', () => {
    updaterState.status = 'up-to-date';
    updaterState.availableVersion = null;
    updaterState.checkedAt = Date.now();
    updaterState.message = `PiAgent v${updaterState.currentVersion} está actualizado.`;
    broadcastUpdaterState();
  });

  autoUpdater.on('download-progress', (progress) => {
    updaterState.status = 'downloading';
    updaterState.progressPercent = Math.round(progress?.percent || 0);
    updaterState.message = `Descargando actualización (${updaterState.progressPercent}%)...`;
    broadcastUpdaterState();
  });

  autoUpdater.on('update-downloaded', (info) => {
    updaterState.status = 'downloaded';
    updaterState.progressPercent = 100;
    updaterState.availableVersion = info?.version || updaterState.availableVersion;
    updaterState.message = `Versión v${updaterState.availableVersion || ''} lista. Reinicia para instalar sin perder tus datos ni llaves.`;
    broadcastUpdaterState();
  });

  autoUpdater.on('error', (err) => {
    updaterState.status = 'error';
    updaterState.checkedAt = Date.now();
    updaterState.message =
      err instanceof Error ? err.message : 'Error comprobando actualizaciones.';
    broadcastUpdaterState();
  });
}

async function runUpdateCheck() {
  if (!app.isPackaged) {
    updaterState.status = 'idle';
    updaterState.checkedAt = Date.now();
    updaterState.message =
      'Estás ejecutando en modo desarrollo. Para probar auto-actualizaciones, empaqueta con npm run desktop:pack:win e instala el .exe.';
    broadcastUpdaterState();
    return { ...updaterState };
  }

  if (!autoUpdater) {
    updaterState.status = 'unsupported';
    updaterState.message = autoUpdaterLoadError
      ? `electron-updater no está disponible: ${autoUpdaterLoadError}`
      : 'electron-updater no está disponible.';
    return { ...updaterState };
  }

  const hasAppUpdateYml = fs.existsSync(
    path.join(process.resourcesPath, 'app-update.yml'),
  );
  if (updaterState.feedUrl) {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: updaterState.feedUrl,
    });
  } else if (!hasAppUpdateYml) {
    updaterState.status = 'idle';
    updaterState.checkedAt = Date.now();
    updaterState.message =
      'Configura una URL de canal de actualizaciones (HTTPS / GitHub Releases) o ejecuta un nuevo PiAgent Setup.exe para actualizar.';
    broadcastUpdaterState();
    return { ...updaterState };
  }

  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    updaterState.status = 'error';
    updaterState.message =
      err instanceof Error ? err.message : 'No se pudo consultar actualizaciones.';
    broadcastUpdaterState();
  }
  return { ...updaterState };
}

function registerDesktopIpcHandlers() {
  ipcMain.handle('pi-desktop:open-data-dir', async () => {
    if (desktopUserDataDir) {
      await shell.openPath(desktopUserDataDir);
      return { ok: true, path: desktopUserDataDir };
    }
    return { ok: false };
  });

  ipcMain.handle('pi-desktop:pick-model-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Seleccionar carpeta con modelos locales (.gguf)',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { canceled: true, path: '' };
    }
    return { canceled: false, path: res.filePaths[0] };
  });

  ipcMain.handle('pi-desktop:pick-model-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Seleccionar modelo local (.gguf)',
      filters: [
        { name: 'Modelos locales GGUF', extensions: ['gguf'] },
        { name: 'Todos los archivos', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { canceled: true, path: '' };
    }
    return { canceled: false, path: res.filePaths[0] };
  });

  ipcMain.handle('pi-desktop:open-external-auth', async (_event, rawUrl) => {
    try {
      const parsed = new URL(typeof rawUrl === 'string' ? rawUrl : '');
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'accounts.google.com') {
        return { ok: false, error: 'URL de autenticación externa no permitida.' };
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    } catch {
      return { ok: false, error: 'URL de autenticación inválida.' };
    }
  });

  ipcMain.handle('pi-desktop:copy-text', (_event, rawText) => {
    try {
      clipboard.writeText(typeof rawText === 'string' ? rawText : String(rawText ?? ''));
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('pi-desktop:notify', (_event, payload) => {
    try {
      if (!Notification || typeof Notification.isSupported !== 'function' || !Notification.isSupported()) {
        return { ok: false, error: 'Notificaciones nativas no soportadas.' };
      }
      const title = String(payload?.title || 'PiAgent').slice(0, 120);
      const body = String(payload?.body || '').slice(0, 280);
      const iconPath = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
      const notif = new Notification({
        title,
        body,
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        silent: false,
      });
      notif.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      notif.show();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('pi-updater:get-state', () => ({ ...updaterState }));

  ipcMain.handle('pi-updater:set-feed', (_event, rawUrl) => {
    const validated = validateUpdateFeedUrl(
      typeof rawUrl === 'string' ? rawUrl : '',
    );
    if (!validated.ok) {
      return { ok: false, error: validated.error, state: { ...updaterState } };
    }
    writeUpdateConfig(desktopUserDataDir, validated.url);
    updaterState.feedUrl = validated.url;
    updaterState.message = validated.url
      ? `Canal guardado: ${validated.url}`
      : 'Canal de actualización limpiado.';
    broadcastUpdaterState();
    return { ok: true, state: { ...updaterState } };
  });

  ipcMain.handle('pi-updater:check', async () => runUpdateCheck());

  ipcMain.handle('pi-updater:download', async () => {
    if (!autoUpdater || !app.isPackaged) {
      return { ok: false, state: { ...updaterState } };
    }
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true, state: { ...updaterState } };
    } catch (err) {
      updaterState.status = 'error';
      updaterState.message =
        err instanceof Error ? err.message : 'Error descargando actualización.';
      broadcastUpdaterState();
      return { ok: false, state: { ...updaterState } };
    }
  });

  ipcMain.handle('pi-updater:install', () => {
    if (autoUpdater && app.isPackaged && updaterState.status === 'downloaded') {
      isQuitting = true;
      stopBackendServer();
      // Give Windows a brief moment to release port 3000 before launching the updated installer.
      setTimeout(() => {
        autoUpdater.quitAndInstall(false, true);
      }, 300);
      return { ok: true };
    }
    return { ok: false };
  });
}

app.whenReady().then(async () => {
  if (isCliVaultBridge) {
    const bridgeDir =
      (process.env.PIAGENT_DATA_DIR || '').trim() || app.getPath('userData');
    const masterKeyB64 = getOrCreateMasterKeyBase64(bridgeDir);
    const payloadJson = JSON.stringify({
      ok: Boolean(masterKeyB64),
      userDataDir: bridgeDir,
      masterKeyB64,
    });
    const outFile = (process.env.PIAGENT_CLI_BRIDGE_OUT || '').trim();
    if (outFile) {
      try {
        fs.writeFileSync(outFile, payloadJson, { encoding: 'utf8', mode: 0o600 });
      } catch {
        // ignore write failure; stdout still carries payload
      }
    }
    process.stdout.write(`__PI_BRIDGE_START__${payloadJson}__PI_BRIDGE_END__\n`);
    app.exit(0);
    return;
  }

  const cleanUa = getCleanDesktopUserAgent();
  app.userAgentFallback = cleanUa;
  session.defaultSession.setUserAgent(cleanUa);

  buildDesktopMenu();
  const userDataDir = app.getPath('userData');
  desktopUserDataDir = userDataDir;
  appendDesktopLog('INFO', `[electron] PiAgent iniciando (isPackaged=${app.isPackaged}, platform=${process.platform}, arch=${process.arch})`);
  configureAutoUpdater(userDataDir);
  registerDesktopIpcHandlers();

  ensureMainWindow();
  await clearStaleDesktopServiceWorkers();

  lastMasterKeyB64 = getOrCreateMasterKeyBase64(userDataDir);
  await bootstrapAndLoadApp();

  const hasAppUpdateYml =
    app.isPackaged &&
    fs.existsSync(path.join(process.resourcesPath || '', 'app-update.yml'));
  if (app.isPackaged && (updaterState.feedUrl || hasAppUpdateYml)) {
    setTimeout(() => {
      void runUpdateCheck();
    }, 3500);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      ensureMainWindow();
      void bootstrapAndLoadApp();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopBackendServer();
});

app.on('will-quit', () => {
  isQuitting = true;
  stopBackendServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
