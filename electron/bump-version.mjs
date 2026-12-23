import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, 'package.json');
const backupPkgPath = path.join(rootDir, 'electron', 'package.backup.json');
const versionModulePath = path.join(rootDir, 'src', 'lib', 'appVersion.ts');
const versionFloorPath = path.join(rootDir, '.piagent-version.json');

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs);
const setIdx = rawArgs.indexOf('--set');
const explicitSetVersion = setIdx >= 0 ? String(rawArgs[setIdx + 1] || '').trim() : '';
const skipBump =
  process.env.PIAGENT_SKIP_VERSION_BUMP === '1' || args.has('--sync-only') || Boolean(explicitSetVersion);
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

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function readFloorVersion() {
  if (!fs.existsSync(versionFloorPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(versionFloorPath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parseSemver(parsed.version);
    }
  } catch {
    // ignore corrupt floor file
  }
  return null;
}

function readBackupVersion() {
  if (!fs.existsSync(backupPkgPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(backupPkgPath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parseSemver(parsed.version);
    }
  } catch {
    // ignore
  }
  return null;
}

const pkg = readPackageJsonSafe();
let ver = explicitSetVersion ? parseSemver(explicitSetVersion) : parseSemver(pkg.version);
const floorVer = readFloorVersion();
const backupVer = readBackupVersion();

if (floorVer && compareSemver(floorVer, ver) > 0) {
  console.warn(
    `[version] Se detecto rollback (${ver.major}.${ver.minor}.${ver.patch} < ${floorVer.major}.${floorVer.minor}.${floorVer.patch}); manteniendo version persistente.`,
  );
  ver = floorVer;
}
if (backupVer && compareSemver(backupVer, ver) > 0) {
  ver = backupVer;
}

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

// Persist monotonic version floor record
try {
  let prevRecord = null;
  if (fs.existsSync(versionFloorPath)) {
    try {
      prevRecord = JSON.parse(fs.readFileSync(versionFloorPath, 'utf8'));
    } catch {
      prevRecord = null;
    }
  }
  if (!prevRecord || prevRecord.version !== nextVersion) {
    const floorPayload = {
      version: nextVersion,
      displayLabel,
      previousVersion:
        prevRecord && typeof prevRecord.version === 'string'
          ? prevRecord.version
          : null,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteUtf8(versionFloorPath, `${JSON.stringify(floorPayload, null, 2)}\n`);
  }
} catch {
  // Non-fatal floor write warning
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
