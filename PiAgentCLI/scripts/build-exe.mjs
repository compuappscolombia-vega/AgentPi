import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

const seaConfigPath = path.join(distDir, 'sea-config.json');
const seaBlobPath = path.join(distDir, 'sea-prep.blob');
const iconIco = path.join(rootDir, 'assets', 'icon.ico');

if (!fs.existsSync(seaConfigPath)) {
  throw new Error('Falta dist/sea-config.json. Ejecuta primero npm run build.');
}

fs.mkdirSync(releaseDir, { recursive: true });

console.log('[PiAgentCLI] Generando blob SEA con Node.js...');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  cwd: rootDir,
  stdio: 'inherit',
});

if (!fs.existsSync(seaBlobPath) || fs.statSync(seaBlobPath).size === 0) {
  throw new Error('No se genero dist/sea-prep.blob o quedo vacio.');
}

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const outBinary = path.join(releaseDir, isWin ? 'PiAgentCLI.exe' : 'piagent');

if (fs.existsSync(outBinary)) {
  try {
    fs.unlinkSync(outBinary);
  } catch (err) {
    throw new Error(
      `No se pudo reemplazar ${outBinary} (cierra PiAgentCLI si esta abierto): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

fs.copyFileSync(process.execPath, outBinary);
if (!isWin) {
  try {
    fs.chmodSync(outBinary, 0o755);
  } catch {
    // ignore
  }
}

if (isWin) {
  // Remove Authenticode signature if signtool exists (safe to skip if unavailable)
  try {
    spawnSync('signtool', ['remove', '/s', outBinary], { stdio: 'ignore' });
  } catch {
    // ignore
  }

  // Apply desktop icon & Windows metadata BEFORE postject injects NODE_SEA_BLOB
  if (fs.existsSync(iconIco)) {
    try {
      const rceditMod = await import('rcedit');
      const rcedit = rceditMod.rcedit || rceditMod.default;
      if (typeof rcedit === 'function') {
        await rcedit(outBinary, {
          icon: iconIco,
          'file-version': pkg.version,
          'product-version': pkg.version,
          'version-string': {
            ProductName: 'PiAgentCLI',
            FileDescription: 'PiAgentCLI - Agente Conversacional Autonomo de Consola',
            CompanyName: 'PiAgent',
            OriginalFilename: 'PiAgentCLI.exe',
          },
        });
        console.log('[PiAgentCLI] Icono y metadatos aplicados a release/PiAgentCLI.exe');
      }
    } catch (err) {
      console.warn(
        '[PiAgentCLI] Aviso aplicando rcedit (icono):',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
} else if (isMac) {
  try {
    execFileSync('codesign', ['--remove-signature', outBinary], { stdio: 'ignore' });
  } catch {
    // ignore
  }
}

console.log('[PiAgentCLI] Inyectando bundle SEA en el ejecutable...');
const localPostject = path.join(rootDir, 'node_modules', 'postject', 'dist', 'cli.js');
const parentPostject = path.join(rootDir, '..', 'node_modules', 'postject', 'dist', 'cli.js');
const postjectCli = fs.existsSync(localPostject)
  ? localPostject
  : fs.existsSync(parentPostject)
    ? parentPostject
    : null;

if (!postjectCli) {
  throw new Error(
    'Falta el paquete postject. Ejecuta "npm install --legacy-peer-deps" dentro de PiAgentCLI y vuelve a intentar.',
  );
}

const postjectArgs = [
  outBinary,
  'NODE_SEA_BLOB',
  seaBlobPath,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ...(isMac ? ['--macho-segment-name', 'NODE_SEA'] : []),
];

const pjRes = spawnSync(process.execPath, [postjectCli, ...postjectArgs], {
  cwd: rootDir,
  stdio: 'inherit',
});
if (pjRes.status !== 0) {
  throw new Error('postject fallo al generar el ejecutable PiAgentCLI.');
}

if (!fs.existsSync(outBinary) || fs.statSync(outBinary).size === 0) {
  throw new Error(`El ejecutable final ${outBinary} quedo vacio.`);
}

// Create friendly piagent.cmd alias alongside PiAgentCLI.exe
if (isWin) {
  fs.writeFileSync(
    path.join(releaseDir, 'piagent.cmd'),
    '@echo off\r\n"%~dp0PiAgentCLI.exe" %*\r\n',
    'utf8',
  );
  if (fs.existsSync(iconIco)) {
    fs.copyFileSync(iconIco, path.join(releaseDir, 'icon.ico'));
  }
}

console.log(`[PiAgentCLI] Ejecutable listo: ${outBinary}`);
