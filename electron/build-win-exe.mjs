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

function repairCorruptModules() {
  const lockPath = path.join(rootDir, 'package-lock.json');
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
  if (!fs.existsSync(nmDir)) return;

  const scan = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === '.bin') continue;
      const sub = path.join(dir, ent.name);
      if (ent.name.startsWith('@')) {
        scan(sub);
        continue;
      }
      const pj = path.join(sub, 'package.json');
      if (fs.existsSync(pj)) {
        try {
          const raw = fs.readFileSync(pj, 'utf8');
          if (!raw.trim()) throw new Error('empty');
          JSON.parse(raw);
        } catch {
          fs.rmSync(sub, { recursive: true, force: true });
          console.log(`[INFO] Paquete corrupto eliminado en node_modules: ${ent.name}`);
        }
      }
    }
  };
  scan(nmDir);
}

function validateAssetsAndBuildOutputs() {
  const requiredAssets = [
    path.join(rootDir, 'electron', 'icon.ico'),
    path.join(rootDir, 'electron', 'icon.png'),
    path.join(rootDir, 'electron', 'main.cjs'),
    path.join(rootDir, 'electron', 'preload.cjs'),
  ];
  for (const p of requiredAssets) {
    if (!fs.existsSync(p)) {
      throw new Error(`Falta archivo requerido: ${path.relative(rootDir, p)}`);
    }
  }

  if (!preflightOnly) {
    const distIndex = path.join(rootDir, 'dist', 'index.html');
    const serverMjs = path.join(rootDir, 'dist-desktop', 'server.mjs');
    if (!fs.existsSync(distIndex)) {
      throw new Error('Falta dist/index.html. Ejecuta primero "npm run desktop:build".');
    }
    if (!fs.existsSync(serverMjs)) {
      throw new Error('Falta dist-desktop/server.mjs. Ejecuta primero "npm run desktop:build".');
    }
  }
}

function cleanStaleRelease() {
  const releaseDir = path.join(rootDir, 'release');
  const winUnpacked = path.join(releaseDir, 'win-unpacked');
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/F', '/IM', 'PiAgent.exe'], { stdio: 'ignore' });
    } catch {
      // ignore if not running
    }
  }
  if (fs.existsSync(winUnpacked)) {
    try {
      fs.rmSync(winUnpacked, { recursive: true, force: true });
    } catch (err) {
      throw new Error(
        `No se pudo limpiar release/win-unpacked (cierra PiAgent si esta abierto): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}

function runElectronBuilder(extraArgs = []) {
  return new Promise((resolve) => {
    const ebCli = path.join(rootDir, 'node_modules', 'electron-builder', 'cli.js');
    const cmd = fs.existsSync(ebCli) ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const cmdArgs = fs.existsSync(ebCli)
      ? [ebCli, '--win', '--config', 'electron-builder.yml', ...(dirOnly ? ['--dir'] : []), ...extraArgs]
      : ['electron-builder', '--win', '--config', 'electron-builder.yml', ...(dirOnly ? ['--dir'] : []), ...extraArgs];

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
  repairPackageJson();
  repairCorruptModules();
  validateAssetsAndBuildOutputs();

  if (preflightOnly) {
    console.log('[OK] Preflight validado.');
    return;
  }

  cleanStaleRelease();

  console.log('[PiAgent] Empaquetando aplicacion Windows (.EXE) con electron-builder...');
  let res = await runElectronBuilder([]);

  if (res.code !== 0) {
    const isWinCodeSignSymlinkError =
      /cannot create symbolic link|required privilege is not held|winCodeSign|errno=1314/i.test(
        res.output,
      );
    const isMissingWineError = /spawn wine ENOENT/i.test(res.output);

    if (isWinCodeSignSymlinkError) {
      console.log('');
      console.log(
        '[AVISO] Windows bloqueo enlaces simbolicos de winCodeSign (usuario sin permisos de administrador).',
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
