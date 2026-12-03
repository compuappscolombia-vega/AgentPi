const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { app, BrowserWindow, Menu, shell, safeStorage } = require('electron');

app.setName('PiAgent');

let mainWindow = null;
let serverProcess = null;
let isQuitting = false;

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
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
    if (fs.existsSync(masterFile)) {
      const encryptedBuf = fs.readFileSync(masterFile);
      const decryptedB64 = safeStorage.decryptString(encryptedBuf).trim();
      const raw = Buffer.from(decryptedB64, 'base64');
      if (raw.length === 32) {
        return decryptedB64;
      }
    }
    const freshKeyB64 = crypto.randomBytes(32).toString('base64');
    const encrypted = safeStorage.encryptString(freshKeyB64);
    fs.writeFileSync(masterFile, encrypted, { mode: 0o600 });
    return freshKeyB64;
  } catch (err) {
    console.warn(
      '[electron] safeStorage unavailable, falling back to local 0600 vault.key:',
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
  const preferred = await tryBindPort(3000);
  if (preferred) return preferred;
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

function isAllowedAuthPopup(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'accounts.google.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.google.com')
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

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 680,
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

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(`http://localhost:${port}`);
}

app.whenReady().then(async () => {
  buildDesktopMenu();
  const userDataDir = app.getPath('userData');
  const masterKeyB64 = getOrCreateMasterKeyBase64(userDataDir);
  const port = await resolveLoopbackPort();
  startBackendServer(port, userDataDir, masterKeyB64);

  try {
    await waitForBackendHealth(port);
  } catch (err) {
    console.error('[electron] Failed waiting for backend:', err);
  }

  createMainWindow(port);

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
