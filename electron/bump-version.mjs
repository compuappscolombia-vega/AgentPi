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
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    fs.copyFileSync(tmpPath, targetPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure on Windows antivirus lock
    }
  }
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

const MIN_BASELINE = { major: 3, minor: 2, patch: 7 };
const BUILDS_PER_VERSION_BUMP = 3;

function parseSemver(raw) {
  const match = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return { ...MIN_BASELINE };
  const parsed = {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
  // Strict monotonic floor: never drop below 3.2.7
  if (compareSemver(parsed, MIN_BASELINE) < 0) {
    return { ...MIN_BASELINE };
  }
  return parsed;
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function readFloorRecord() {
  if (!fs.existsSync(versionFloorPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(versionFloorPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // ignore corrupt floor file
  }
  return null;
}

function readFloorVersion() {
  const parsed = readFloorRecord();
  if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
    return parseSemver(parsed.version);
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

function readAppVersionModule() {
  if (!fs.existsSync(versionModulePath)) return null;
  try {
    const raw = fs.readFileSync(versionModulePath, 'utf8');
    const match = raw.match(/PIAGENT_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (match?.[1]) return parseSemver(match[1]);
  } catch {
    // ignore
  }
  return null;
}

const pkg = readPackageJsonSafe();
const prevRecord = readFloorRecord();
let buildCount =
  prevRecord && Number.isInteger(prevRecord.buildCount) && prevRecord.buildCount >= 0
    ? prevRecord.buildCount
    : 0;
let ver = explicitSetVersion ? parseSemver(explicitSetVersion) : parseSemver(pkg.version);
const floorVer = readFloorVersion();
const backupVer = readBackupVersion();
const moduleVer = readAppVersionModule();

for (const [label, candidate] of [
  ['.piagent-version.json', floorVer],
  ['electron/package.backup.json', backupVer],
  ['src/lib/appVersion.ts', moduleVer],
  ['baseline minimo', MIN_BASELINE],
]) {
  if (candidate && compareSemver(candidate, ver) > 0) {
    console.warn(
      `[version] Se detecto rollback (${ver.major}.${ver.minor}.${ver.patch} < ${candidate.major}.${candidate.minor}.${candidate.patch} en ${label}); manteniendo version superior persistente.`,
    );
    ver = candidate;
  }
}

if (explicitSetVersion) {
  buildCount = 0;
} else if (!skipBump) {
  if (bumpMinor) {
    ver = { major: ver.major, minor: ver.minor + 1, patch: 0 };
    buildCount = 0;
  } else {
    buildCount += 1;
    if (buildCount >= BUILDS_PER_VERSION_BUMP) {
      ver = { major: ver.major, minor: ver.minor, patch: ver.patch + 1 };
      buildCount = 0;
    }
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

// Persist monotonic version floor + 3-build cadence counter
try {
  const versionChanged = !prevRecord || prevRecord.version !== nextVersion;
  const counterChanged = !prevRecord || prevRecord.buildCount !== buildCount;
  const ruleChanged = !prevRecord || prevRecord.buildsPerBump !== BUILDS_PER_VERSION_BUMP;
  if (versionChanged || counterChanged || ruleChanged) {
    const floorPayload = {
      version: nextVersion,
      displayLabel,
      previousVersion:
        versionChanged && prevRecord && typeof prevRecord.version === 'string'
          ? prevRecord.version
          : prevRecord?.previousVersion || null,
      buildCount,
      buildsPerBump: BUILDS_PER_VERSION_BUMP,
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
export const PIAGENT_BUILD_COUNT = ${buildCount};
export const PIAGENT_BUILDS_PER_BUMP = ${BUILDS_PER_VERSION_BUMP};
`;

const prevTs = fs.existsSync(versionModulePath)
  ? fs.readFileSync(versionModulePath, 'utf8')
  : '';
if (prevTs !== tsContent) {
  atomicWriteUtf8(versionModulePath, tsContent);
}

console.log(
  `[version] ${displayLabel} (${nextVersion}) · compilacion ${buildCount}/${BUILDS_PER_VERSION_BUMP}`,
);
