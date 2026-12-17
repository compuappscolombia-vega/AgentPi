import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, 'package.json');
const backupPkgPath = path.join(rootDir, 'electron', 'package.backup.json');
const versionModulePath = path.join(rootDir, 'src', 'lib', 'appVersion.ts');

const args = new Set(process.argv.slice(2));
const skipBump =
  process.env.PIAGENT_SKIP_VERSION_BUMP === '1' || args.has('--sync-only');
const bumpMinor = args.has('--minor');

function atomicWriteUtf8(targetPath, content) {
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function readPackageJsonSafe() {
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    if (raw.trim()) {
      return JSON.parse(raw);
    }
  } catch {
    // Fall through to backup recovery
  }

  if (fs.existsSync(backupPkgPath)) {
    const backupRaw = fs.readFileSync(backupPkgPath, 'utf8');
    const parsedBackup = JSON.parse(backupRaw);
    atomicWriteUtf8(pkgPath, `${JSON.stringify(parsedBackup, null, 2)}\n`);
    console.warn('[version] package.json estaba vacio/corrupto; restaurado desde electron/package.backup.json.');
    return parsedBackup;
  }

  throw new Error('package.json esta vacio o dañado y no existe electron/package.backup.json.');
}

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

const pkg = readPackageJsonSafe();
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
  const serialized = `${JSON.stringify(pkg, null, 2)}\n`;
  JSON.parse(serialized);
  atomicWriteUtf8(pkgPath, serialized);
}

// Keep verified backup in sync atomically
try {
  const latestPkgRaw = `${JSON.stringify(pkg, null, 2)}\n`;
  atomicWriteUtf8(backupPkgPath, latestPkgRaw);
} catch {
  // Non-fatal backup write warning
}

const tsContent = `// Auto-generated on compile/installer build by electron/bump-version.mjs
export const PIAGENT_VERSION = '${nextVersion}';
export const PIAGENT_DISPLAY_VERSION = '${displayLabel}';
`;

const prevTs = fs.existsSync(versionModulePath)
  ? fs.readFileSync(versionModulePath, 'utf8')
  : '';
if (prevTs !== tsContent) {
  atomicWriteUtf8(versionModulePath, tsContent);
}

console.log(`[version] ${displayLabel} (${nextVersion})`);
