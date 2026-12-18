import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'dist-desktop');
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  outfile: path.join(outDir, 'server.mjs'),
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

await build({
  entryPoints: [path.join(rootDir, 'cli', 'index.ts')],
  outfile: path.join(outDir, 'piagent-cli.mjs'),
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
  ],
  banner: {
    js: [
      "import { createRequire as __piCreateRequire } from 'node:module';",
      'const require = __piCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'info',
});
