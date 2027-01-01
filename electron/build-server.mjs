import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'dist-desktop');
const outFile = path.join(outDir, 'server.mjs');
fs.mkdirSync(outDir, { recursive: true });

if (fs.existsSync(outFile)) {
  try {
    fs.unlinkSync(outFile);
  } catch {
    // will be overwritten
  }
}

await build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  minify: false,
  external: [
    'vite',
    'tsx',
    'electron',
    'electron-builder',
    'fsevents',
    'lightningcss',
    '@tailwindcss/oxide',
    '@tailwindcss/vite',
    '@vitejs/plugin-react',
  ],
  banner: {
    js: [
      "import { createRequire as __piCreateRequire } from 'node:module';",
      'const require = __piCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'info',
});

if (!fs.existsSync(outFile) || fs.statSync(outFile).size === 0) {
  throw new Error('dist-desktop/server.mjs no se genero o quedo vacio.');
}

const check = spawnSync(process.execPath, ['--check', outFile], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});
if (check.status !== 0) {
  throw new Error(
    `Error de sintaxis en dist-desktop/server.mjs: ${(check.stderr || '').trim() || 'desconocido'}`,
  );
}

const sizeMb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
console.log(`[PiAgent] Servidor empaquetado y validado: dist-desktop/server.mjs (${sizeMb} MB).`);
