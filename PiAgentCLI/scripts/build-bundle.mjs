import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const parentRootDir = path.resolve(rootDir, '..');
const distDir = path.join(rootDir, 'dist');

function loadEsbuild() {
  const localReq = createRequire(path.join(rootDir, 'package.json'));
  try {
    return localReq('esbuild');
  } catch {
    const parentReq = createRequire(path.join(parentRootDir, 'package.json'));
    return parentReq('esbuild');
  }
}

const { build } = loadEsbuild();

fs.mkdirSync(distDir, { recursive: true });
const pkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'),
);
const cliVersion = String(pkg.version || '1.0.0').trim();
const outBundle = path.join(distDir, 'piagent-cli.cjs');
const outSeaConfig = path.join(distDir, 'sea-config.json');

if (fs.existsSync(outBundle)) {
  try {
    fs.unlinkSync(outBundle);
  } catch {
    // will be overwritten by esbuild
  }
}

await build({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  outfile: outBundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  define: {
    __PIAGENT_CLI_VERSION__: JSON.stringify(cliVersion),
  },
});

if (!fs.existsSync(outBundle) || fs.statSync(outBundle).size === 0) {
  throw new Error('El bundle dist/piagent-cli.cjs no se genero o quedo vacio.');
}

const seaConfig = {
  main: 'dist/piagent-cli.cjs',
  output: 'dist/sea-prep.blob',
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
};

fs.writeFileSync(
  outSeaConfig,
  `${JSON.stringify(seaConfig, null, 2)}\n`,
  'utf8',
);

const sizeKb = (fs.statSync(outBundle).size / 1024).toFixed(1);
console.log(`[PiAgentCLI] Bundle CJS (${sizeKb} KB) y sea-config.json generados en dist/.`);
