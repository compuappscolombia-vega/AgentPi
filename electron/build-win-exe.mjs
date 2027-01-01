import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const args = process.argv.slice(2);
const preflightOnly = args.includes('--preflight-only');
const dirOnly = args.includes('--dir');

function repairPackageJson() {
  const pkgPath = path.join(rootDir, 'package.json');
  const backupPath = path.join(rootDir, 'electron', 'package.backup.json');
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    if (raw.trim()) {
      JSON.parse(raw);
      return;
    }
  } catch {
    // fall through to backup recovery
  }

  if (fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, pkgPath);
    console.log('[RECUPERADO] package.json estaba vacio o danado y fue restaurado desde electron/package.backup.json.');
    return;
  }

  throw new Error('package.json esta vacio (0 bytes) o corrupto y no existe electron/package.backup.json.');
}

const checkBuildDepsOnly = args.includes('--check-build-deps');
const repairDepsOnly = args.includes('--repair-deps');

const CRITICAL_MODULE_FILES = [
  '@jridgewell/remapping/dist/remapping.mjs',
  '@jridgewell/remapping/dist/remapping.umd.js',
  '@jridgewell/gen-mapping/dist/gen-mapping.mjs',
  '@jridgewell/trace-mapping/dist/trace-mapping.mjs',
  '@tailwindcss/node/dist/index.mjs',
  '@tailwindcss/vite/dist/index.mjs',
  '@vitejs/plugin-react/dist/index.js',
  'vite/dist/node/index.js',
  'vite-plugin-pwa/dist/index.js',
  'vite-plugin-pwa/dist/index.cjs',
  'workbox-window/build/workbox-window.prod.es5.mjs',
  'esbuild/lib/main.js',
  'tsx/dist/cli.mjs',
  'electron/package.json',
  'electron-updater/package.json',
  'electron-updater/out/main.js',
  'electron-builder/cli.js',
  'express/index.js',
  'dotenv/lib/main.js',
  '@noble/post-quantum/ml-kem.js',
  'react/index.js',
  'react-dom/index.js',
];

function extractPackageEntryPaths(pkgJson) {
  const rels = new Set();
  const addRel = (val) => {
    if (typeof val === 'string' && val.trim() && !val.includes('*')) {
      rels.add(val.trim().replace(/^\.\//, ''));
    }
  };
  addRel(pkgJson.main);
  addRel(pkgJson.module);
  const expRoot = pkgJson.exports && typeof pkgJson.exports === 'object' ? pkgJson.exports['.'] : null;
  const walkExport = (node) => {
    if (!node) return;
    if (typeof node === 'string') {
      addRel(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walkExport(item);
      return;
    }
    if (typeof node === 'object') {
      for (const key of ['import', 'default', 'require', 'module', 'node']) {
        if (node[key]) walkExport(node[key]);
      }
    }
  };
  walkExport(expRoot);
  return Array.from(rels);
}

function checkDiskSpaceWarning() {
  try {
    if (typeof fs.statfsSync === 'function') {
      const stats = fs.statfsSync(rootDir);
      const freeBytes = Number(stats.bavail) * Number(stats.bsize);
      const freeMb = Math.round(freeBytes / (1024 * 1024));
      if (freeMb > 0 && freeMb < 1536) {
        console.warn(
          `[AVISO] Poco espacio libre en disco (${freeMb} MB). Se recomiendan al menos 1536 MB para instalar dependencias y crear el .EXE.`,
        );
      }
    }
  } catch {
    // ignore on filesystems without statfs support
  }
}

function findMissingCriticalFiles() {
  const nmDir = path.join(rootDir, 'node_modules');
  if (!fs.existsSync(nmDir)) return ['node_modules'];
  const missing = [];
  for (const rel of CRITICAL_MODULE_FILES) {
    const full = path.join(nmDir, rel);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size === 0) missing.push(rel);
    } catch {
      missing.push(rel);
    }
  }
  if (process.platform === 'win32') {
    const winElectronExe = path.join(nmDir, 'electron', 'dist', 'electron.exe');
    try {
      if (!fs.existsSync(winElectronExe) || fs.statSync(winElectronExe).size === 0) {
        missing.push('electron/dist/electron.exe');
      }
    } catch {
      missing.push('electron/dist/electron.exe');
    }
  }
  return missing;
}

function repairCorruptModules() {
  const lockPath = path.join(rootDir, 'package-lock.json');
  let removedAny = false;
  if (fs.existsSync(lockPath)) {
    try {
      const raw = fs.readFileSync(lockPath, 'utf8');
      if (!raw.trim()) throw new Error('empty');
      JSON.parse(raw);
    } catch {
      fs.rmSync(lockPath, { force: true });
      console.log('[INFO] Se elimino package-lock.json vacio o danado.');
    }
  }

  const nmDir = path.join(rootDir, 'node_modules');
  if (!fs.existsSync(nmDir)) return false;

  const isCriticalScopeOrPkg = (pkgName) =>
    pkgName.startsWith('@jridgewell/') ||
    pkgName.startsWith('@tailwindcss/') ||
    pkgName.startsWith('@vitejs/') ||
    pkgName === 'vite' ||
    pkgName === 'esbuild' ||
    pkgName === 'tailwindcss' ||
    pkgName === 'lightningcss' ||
    pkgName === 'electron-builder' ||
    pkgName === 'electron-updater' ||
    pkgName === 'electron' ||
    pkgName === 'tsx' ||
    pkgName === 'vite-plugin-pwa';

  const scan = (dir, scopePrefix = '') => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === '.bin') continue;
      const sub = path.join(dir, ent.name);
      if (ent.name.startsWith('@') && !scopePrefix) {
        scan(sub, ent.name);
        continue;
      }
      const pkgName = scopePrefix ? `${scopePrefix}/${ent.name}` : ent.name;
      const pj = path.join(sub, 'package.json');
      if (fs.existsSync(pj)) {
        try {
          const raw = fs.readFileSync(pj, 'utf8');
          if (!raw.trim()) throw new Error('empty');
          const parsed = JSON.parse(raw);
          if (isCriticalScopeOrPkg(pkgName)) {
            const entries = extractPackageEntryPaths(parsed);
            for (const rel of entries) {
              const target = path.join(sub, rel);
              try {
                const st = fs.statSync(target);
                if (!st.isFile() || st.size === 0) {
                  throw new Error(`missing entry ${rel}`);
                }
              } catch {
                throw new Error(`missing entry ${rel}`);
              }
            }
          }
        } catch (err) {
          fs.rmSync(sub, { recursive: true, force: true });
          removedAny = true;
          console.log(
            `[INFO] Paquete corrupto o incompleto eliminado en node_modules: ${pkgName} (${
              err instanceof Error ? err.message : 'invalid'
            })`,
          );
        }
      }
    }
  };
  scan(nmDir);

  if (fs.existsSync(nmDir)) {
    const missingCritical = findMissingCriticalFiles();
    const removedPkgs = new Set();
    for (const rel of missingCritical) {
      if (rel === 'node_modules') continue;
      const parts = rel.split('/');
      const pkgName = parts[0].startsWith('@') && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
      if (!pkgName || removedPkgs.has(pkgName)) continue;
      const targetDir = path.join(nmDir, ...pkgName.split('/'));
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        removedPkgs.add(pkgName);
        removedAny = true;
        console.log(
          `[INFO] Paquete incompleto reparado (se reinstalara): ${pkgName} (faltaba ${rel})`,
        );
      }
    }
  }

  const nestedTailwindRemapping = path.join(nmDir, '@tailwindcss', 'node', 'node_modules', '@jridgewell', 'remapping');
  if (fs.existsSync(nestedTailwindRemapping)) {
    const nestedMjs = path.join(nestedTailwindRemapping, 'dist', 'remapping.mjs');
    try {
      if (!fs.existsSync(nestedMjs) || fs.statSync(nestedMjs).size === 0) {
        fs.rmSync(nestedTailwindRemapping, { recursive: true, force: true });
        removedAny = true;
        console.log('[INFO] Copia anidada incompleta eliminada: @tailwindcss/node -> @jridgewell/remapping');
      }
    } catch {
      fs.rmSync(nestedTailwindRemapping, { recursive: true, force: true });
      removedAny = true;
    }
  }

  return removedAny;
}

function validateAssetsAndBuildOutputs() {
  const requiredAssets = [
    path.join(rootDir, 'package.json'),
    path.join(rootDir, 'electron-builder.yml'),
    path.join(rootDir, 'electron', 'icon.ico'),
    path.join(rootDir, 'electron', 'icon.png'),
    path.join(rootDir, 'electron', 'main.cjs'),
    path.join(rootDir, 'electron', 'preload.cjs'),
    path.join(rootDir, 'electron', 'build-server.mjs'),
    path.join(rootDir, 'electron', 'bump-version.mjs'),
  ];
  const missingAssets = requiredAssets
    .filter((p) => !fs.existsSync(p))
    .map((p) => path.relative(rootDir, p));
  if (missingAssets.length > 0) {
    throw new Error(
      `Faltan archivos requeridos del proyecto: ${missingAssets.join(', ')}. Extrae la carpeta completa de PiAgent.`,
    );
  }

  for (const jsonRel of ['electron/package.backup.json', '.piagent-version.json']) {
    const jsonFull = path.join(rootDir, jsonRel);
    if (fs.existsSync(jsonFull)) {
      try {
        const raw = fs.readFileSync(jsonFull, 'utf8');
        if (!raw.trim()) throw new Error('vacio');
        JSON.parse(raw);
      } catch (err) {
        throw new Error(
          `Archivo de version corrupto (${jsonRel}): ${err instanceof Error ? err.message : 'JSON invalido'}`,
        );
      }
    }
  }

  if (!preflightOnly) {
    const distIndex = path.join(rootDir, 'dist', 'index.html');
    const serverMjs = path.join(rootDir, 'dist-desktop', 'server.mjs');
    if (!fs.existsSync(distIndex) || fs.statSync(distIndex).size === 0) {
      throw new Error('Falta dist/index.html o esta vacio. Ejecuta primero "npm run desktop:build".');
    }
    if (!fs.existsSync(serverMjs) || fs.statSync(serverMjs).size === 0) {
      throw new Error('Falta dist-desktop/server.mjs o esta vacio. Ejecuta primero "npm run desktop:build".');
    }
    const syntaxCheck = spawnSync(process.execPath, ['--check', serverMjs], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (syntaxCheck.status !== 0) {
      throw new Error(
        `dist-desktop/server.mjs contiene errores de sintaxis: ${(syntaxCheck.stderr || '').trim().slice(0, 320)}`,
      );
    }
  }
}

function cleanStaleRelease() {
  const releaseDir = path.join(rootDir, 'release');
  const winUnpacked = path.join(releaseDir, 'win-unpacked');
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/F', '/IM', 'PiAgent.exe'], { stdio: 'ignore' });
      spawnSync('taskkill', ['/F', '/IM', 'electron.exe'], { stdio: 'ignore' });
    } catch {
      // ignore if not running
    }
  }
  if (!fs.existsSync(winUnpacked)) return;

  const sleepMs = (ms) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      fs.rmSync(winUnpacked, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 4) sleepMs(400 * attempt);
    }
  }

  throw new Error(
    `No se pudo limpiar release/win-unpacked (cierra PiAgent o pausa el antivirus brevemente): ${
      lastErr instanceof Error ? lastErr.message : String(lastErr)
    }`,
  );
}

function runElectronBuilder(extraArgs = []) {
  return new Promise((resolve) => {
    const ebCli = path.join(rootDir, 'node_modules', 'electron-builder', 'cli.js');
    const cmd = fs.existsSync(ebCli) ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const ebFlags = [
      '--win',
      '--config',
      'electron-builder.yml',
      '--config.npmRebuild=false',
      '--config.buildDependenciesFromSource=false',
      ...(dirOnly ? ['--dir'] : []),
      ...extraArgs,
    ];
    const cmdArgs = fs.existsSync(ebCli)
      ? [ebCli, ...ebFlags]
      : ['electron-builder', ...ebFlags];

    const env = {
      ...process.env,
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    };

    let output = '';
    const child = spawn(cmd, cmdArgs, {
      cwd: rootDir,
      env,
      shell: !fs.existsSync(ebCli) && process.platform === 'win32',
      stdio: ['inherit', 'pipe', 'pipe'],
    });

    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stdout.write(text);
    });
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stderr.write(text);
    });
    child.on('error', (err) => {
      resolve({ code: 1, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

async function main() {
  checkDiskSpaceWarning();
  repairPackageJson();

  if (checkBuildDepsOnly) {
    const missing = findMissingCriticalFiles();
    if (missing.length > 0) {
      console.error(
        `[FALTA] Modulos o archivos incompletos en node_modules: ${missing.join(', ')}`,
      );
      process.exit(2);
    }
    console.log('[OK] Dependencias criticas verificadas.');
    return;
  }

  if (repairDepsOnly) {
    const repaired = repairCorruptModules();
    console.log(
      repaired
        ? '[OK] Paquetes corruptos/incompletos eliminados para su reinstalacion limpia.'
        : '[OK] No se detectaron paquetes corruptos en node_modules.',
    );
    return;
  }

  validateAssetsAndBuildOutputs();

  if (preflightOnly) {
    console.log('[OK] Preflight validado (todos los archivos requeridos estan presentes).');
    return;
  }

  repairCorruptModules();

  cleanStaleRelease();

  console.log('[PiAgent] Empaquetando aplicacion Windows (.EXE) con electron-builder...');
  let res = await runElectronBuilder([]);

  if (res.code !== 0) {
    const isWinCodeSignSymlinkError =
      /cannot create symbolic link|required privilege is not held|winCodeSign|errno=1314|ERR_ELECTRON_BUILDER_CANNOT_EXECUTE|rcedit/i.test(
        res.output,
      );
    const isMissingWineError = /spawn wine ENOENT/i.test(res.output);

    if (isWinCodeSignSymlinkError) {
      console.log('');
      console.log(
        '[AVISO] Windows bloqueo herramientas de firma/iconos (winCodeSign o rcedit).',
      );
      console.log(
        '[AVISO] Reintentando empaquetado sin firma de ejecutable (el instalador NSIS conserva el icono oficial)...',
      );
      cleanStaleRelease();
      res = await runElectronBuilder(['--config.win.signAndEditExecutable=false']);
    } else if (isMissingWineError) {
      throw new Error(
        'En Linux/macOS se requiere Wine para compilar el instalador NSIS de Windows. Ejecuta CREAR-INSTALADOR-EXE.bat en Windows o usa GitHub Actions (release.yml).',
      );
    }
  }

  if (res.code !== 0) {
    throw new Error(
      `electron-builder fallo (codigo ${res.code}). Revisa el mensaje exacto arriba.`,
    );
  }

  const releaseDir = path.join(rootDir, 'release');
  if (fs.existsSync(releaseDir)) {
    const exes = fs
      .readdirSync(releaseDir)
      .filter((f) => f.toLowerCase().endsWith('.exe'));
    if (exes.length > 0) {
      console.log('');
      console.log('[OK] Instaladores .EXE generados en release\\:');
      for (const exe of exes) {
        const sizeMb = (fs.statSync(path.join(releaseDir, exe)).size / (1024 * 1024)).toFixed(1);
        console.log(`  - ${exe} (${sizeMb} MB)`);
      }
    }
  }
}

main().catch((err) => {
  console.error('');
  console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
