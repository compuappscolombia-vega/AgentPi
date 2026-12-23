const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, safeStorage } = require('electron');

let autoUpdater = null;
let autoUpdaterLoadError = '';
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (err) {
  autoUpdater = null;
  autoUpdaterLoadError = err instanceof Error ? err.message : String(err);
  console.error('[electron] No se pudo cargar electron-updater:', autoUpdaterLoadError);
}

app.setName('PiAgent');
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('com.piagent.desktop');
}

let mainWindow = null;
let serverProcess = null;
let isQuitting = false;
let desktopUserDataDir = '';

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
    if (mainWindow) {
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

function waitForBackendHealth(port, timeoutMs = 25000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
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

  serverProcess = spawn(command, args, {
    cwd: app.isPackaged ? userDataDir : appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProcess.stdout?.on('data', (chunk) => {
    process.stdout.write(`[PiAgent Server] ${chunk}`);
  });
  serverProcess.stderr?.on('data', (chunk) => {
    process.stderr.write(`[PiAgent Server] ${chunk}`);
  });
  serverProcess.on('exit', (code) => {
    if (!isQuitting) {
      console.error(`[electron] Backend exited unexpectedly with code ${code}`);
    }
    serverProcess = null;
  });
}

function stopBackendServer() {
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill('SIGTERM');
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

function createMainWindow(port) {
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

  void mainWindow.loadURL(`http://localhost:${port}`);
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

const MIN_DESKTOP_VERSION = '3.2.4';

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
      setImmediate(() => autoUpdater.quitAndInstall(false, true));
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
  configureAutoUpdater(userDataDir);
  registerDesktopIpcHandlers();

  const masterKeyB64 = getOrCreateMasterKeyBase64(userDataDir);
  const port = await resolveLoopbackPort();
  startBackendServer(port, userDataDir, masterKeyB64);

  try {
    await waitForBackendHealth(port);
  } catch (err) {
    console.error('[electron] Failed waiting for backend:', err);
  }

  createMainWindow(port);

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
      createMainWindow(port);
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopBackendServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
