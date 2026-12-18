import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

fs.mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  outfile: path.join(distDir, 'piagent-cli.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});

const seaConfig = {
  main: 'dist/piagent-cli.cjs',
  output: 'dist/sea-prep.blob',
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
};

fs.writeFileSync(
  path.join(distDir, 'sea-config.json'),
  `${JSON.stringify(seaConfig, null, 2)}\n`,
  'utf8',
);

console.log('[PiAgentCLI] Bundle CJS y sea-config.json generados en dist/.');
