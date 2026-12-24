export const MIN_SYSTEM_VERSION = '3.2.6';
export const SYSTEM_VERSION_STORAGE_KEY = 'pi_31416_system_version_v1';

export interface SemverTuple {
  major: number;
  minor: number;
  patch: number;
}

export interface PersistedSystemVersionRecord {
  version: string;
  highestVersion: string;
  displayLabel: string;
  previousVersion: string | null;
  versionHistory: string[];
  updatedAt: string;
}

export function parseSemverTuple(raw: string | null | undefined): SemverTuple | null {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function compareSemverStrings(a: string | null | undefined, b: string | null | undefined): number {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  if (!ta && !tb) return 0;
  if (!ta) return -1;
  if (!tb) return 1;
  if (ta.major !== tb.major) return ta.major - tb.major;
  if (ta.minor !== tb.minor) return ta.minor - tb.minor;
  return ta.patch - tb.patch;
}

export function maxSemverString(...candidates: Array<string | null | undefined>): string {
  let best = MIN_SYSTEM_VERSION;
  for (const c of candidates) {
    if (typeof c === 'string' && parseSemverTuple(c) && compareSemverStrings(c, best) > 0) {
      best = c.trim().replace(/^v/i, '');
    }
  }
  return best;
}

export function formatDisplayVersion(version: string): string {
  const tuple = parseSemverTuple(version);
  if (!tuple) return `PiAgent ${MIN_SYSTEM_VERSION}`;
  return tuple.patch === 0
    ? `PiAgent ${tuple.major}.${tuple.minor}`
    : `PiAgent ${tuple.major}.${tuple.minor}.${tuple.patch}`;
}

export function readStoredSystemVersion(): PersistedSystemVersionRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SYSTEM_VERSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSystemVersionRecord>;
    const validVersion = maxSemverString(parsed.version, parsed.highestVersion, MIN_SYSTEM_VERSION);
    const history = Array.isArray(parsed.versionHistory)
      ? parsed.versionHistory.filter((item): item is string => typeof item === 'string' && Boolean(parseSemverTuple(item))).slice(-10)
      : [validVersion];
    return {
      version: validVersion,
      highestVersion: validVersion,
      displayLabel: formatDisplayVersion(validVersion),
      previousVersion:
        typeof parsed.previousVersion === 'string' && parseSemverTuple(parsed.previousVersion)
          ? parsed.previousVersion
          : null,
      versionHistory: history.length > 0 ? history : [validVersion],
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Persists the PiAgent version monotonically in localStorage.
 * Never overwrites a higher recorded version with an older build or stale tab.
 */
export function persistMonotonicSystemVersion(
  runtimeVersion: string,
  _runtimeDisplayLabel?: string,
): PersistedSystemVersionRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const existing = readStoredSystemVersion();
    const candidate = maxSemverString(runtimeVersion, MIN_SYSTEM_VERSION);
    const storedBest = existing?.highestVersion || MIN_SYSTEM_VERSION;
    const isUpgrade = !existing || compareSemverStrings(candidate, storedBest) > 0;
    const effectiveVersion = isUpgrade ? candidate : storedBest;

    const historySet = new Set<string>(existing?.versionHistory || []);
    if (parseSemverTuple(effectiveVersion)) {
      historySet.add(effectiveVersion);
    }
    const versionHistory = Array.from(historySet).slice(-10);

    const record: PersistedSystemVersionRecord = {
      version: effectiveVersion,
      highestVersion: effectiveVersion,
      displayLabel: formatDisplayVersion(effectiveVersion),
      previousVersion: isUpgrade && existing?.version && existing.version !== effectiveVersion
        ? existing.version
        : existing?.previousVersion || null,
      versionHistory,
      updatedAt: isUpgrade ? new Date().toISOString() : existing?.updatedAt || new Date().toISOString(),
    };

    if (!existing || isUpgrade || existing.version !== effectiveVersion || existing.displayLabel !== record.displayLabel) {
      window.localStorage.setItem(SYSTEM_VERSION_STORAGE_KEY, JSON.stringify(record));
    }
    return record;
  } catch {
    // Ignore storage quota / privacy mode restrictions
    return null;
  }
}
