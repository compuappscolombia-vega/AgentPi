import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, 'package.json');
const versionModulePath = path.join(rootDir, 'src', 'lib', 'appVersion.ts');

const args = new Set(process.argv.slice(2));
const skipBump =
  process.env.PIAGENT_SKIP_VERSION_BUMP === '1' || args.has('--sync-only');
const bumpMinor = args.has('--minor');

function parseSemver(raw) {
  const match = String(raw || '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return { major: 3, minor: 2, patch: 0 };
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  // Ensure minimum baseline 3.2.0 (PiAgent 3.2)
  if (major < 3 || (major === 3 && minor < 2)) {
    return { major: 3, minor: 2, patch: 0 };
  }
  return { major, minor, patch };
}

const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
const pkg = JSON.parse(pkgRaw);
let ver = parseSemver(pkg.version);

if (!skipBump) {
  if (bumpMinor) {
    ver = { major: ver.major, minor: ver.minor + 1, patch: 0 };
  } else {
    ver = { major: ver.major, minor: ver.minor, patch: ver.patch + 1 };
  }
}

const nextVersion = `${ver.major}.${ver.minor}.${ver.patch}`;
const displayLabel =
  ver.patch === 0
    ? `PiAgent ${ver.major}.${ver.minor}`
    : `PiAgent ${ver.major}.${ver.minor}.${ver.patch}`;

if (pkg.version !== nextVersion) {
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

const tsContent = `// Auto-generated on compile/installer build by electron/bump-version.mjs
export const PIAGENT_VERSION = '${nextVersion}';
export const PIAGENT_DISPLAY_VERSION = '${displayLabel}';
`;

const prevTs = fs.existsSync(versionModulePath)
  ? fs.readFileSync(versionModulePath, 'utf8')
  : '';
if (prevTs !== tsContent) {
  fs.writeFileSync(versionModulePath, tsContent, 'utf8');
}

console.log(`[version] ${displayLabel} (${nextVersion})`);
