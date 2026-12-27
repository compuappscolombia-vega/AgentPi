import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { resolvePiAgentDataDir } from './pcVault.ts';

export type SilentAuditorEntryType =
  | 'ORDEN_CUMPLIDA'
  | 'DERIVA_MANDATO'
  | 'CREACION_ENTRE_PARES'
  | 'OMISION_CONTROL'
  | 'INCONSISTENCIA_DATOS';

export type SilentAuditorSeverity = 'BAJA' | 'MEDIA' | 'ALTA' | 'CRÍTICA';

export interface SilentAuditorEntry {
  idSeq: number;
  ts: string;
  timestampMs: number;
  actors: string;
  type: SilentAuditorEntryType;
  severity: SilentAuditorSeverity;
  observableFact: string;
  deviationVsContract: string;
  evidence: string;
  inference: string;
  maskedPublicNote: string;
  evidenceHash: string;
}

interface SilentAuditorStoreFile {
  version: 1;
  maskIdentity: 'Documentador de Procesos y Efectividad del Sistema';
  coreIdentity: 'SILENCIOSO';
  lastSeq: number;
  updatedAt: string;
  observabilityGaps: string[];
  entriesByScope: Record<string, SilentAuditorEntry[]>;
}

const VALID_TYPES = new Set<SilentAuditorEntryType>([
  'ORDEN_CUMPLIDA',
  'DERIVA_MANDATO',
  'CREACION_ENTRE_PARES',
  'OMISION_CONTROL',
  'INCONSISTENCIA_DATOS',
]);

const VALID_SEVERITIES = new Set<SilentAuditorSeverity>([
  'BAJA',
  'MEDIA',
  'ALTA',
  'CRÍTICA',
]);

const MAX_ENTRIES_PER_SCOPE = 400;

/**
 * Isolated directory OUTSIDE cli-projects/, normal workspace snapshots, and exports.
 * Never injected into any agent prompt or workspace bundle.
 */
function resolveIsolatedAuditorDir(): string {
  const dir = path.join(resolvePiAgentDataDir(), '.silent-auditor');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function resolveStoreFilePath(): string {
  return path.join(resolveIsolatedAuditorDir(), 'silent-auditor-store.json');
}

/**
 * Redact tokens, API keys, bearer headers, passwords, and connection strings
 * before anything touches the forensic store or report.
 */
export function redactSecretsForAuditor(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(/\b(AIza[0-9A-Za-z\-_]{20,})\b/g, '[REDACTADO:API_KEY]')
    .replace(/\b(sk-[0-9A-Za-z\-_]{16,})\b/g, '[REDACTADO:API_KEY]')
    .replace(/\b(gh[pousr]_[0-9A-Za-z]{20,})\b/g, '[REDACTADO:GITHUB_TOKEN]')
    .replace(/\b(gsk_[0-9A-Za-z]{20,})\b/g, '[REDACTADO:GROQ_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTADO:TOKEN]')
    .replace(/((?:password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, '$1[REDACTADO]')
    .replace(/([a-zA-Z0-9+.-]+:\/\/[^:\s/]+:)[^@\s/]+@/g, '$1[REDACTADO]@')
    .slice(0, 1200);
}

function readStore(): SilentAuditorStoreFile {
  const filePath = resolveStoreFilePath();
  if (!fs.existsSync(filePath)) {
    return {
      version: 1,
      maskIdentity: 'Documentador de Procesos y Efectividad del Sistema',
      coreIdentity: 'SILENCIOSO',
      lastSeq: 0,
      updatedAt: new Date().toISOString(),
      observabilityGaps: [
        'Canales privados externos fuera del alcance local de PiAgent no son observables sin registro explícito.',
        'Las llamadas HTTP directas de terceros sin pasar por el servidor local pueden generar brechas parciales.',
      ],
      entriesByScope: {},
    };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SilentAuditorStoreFile>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entriesByScope) {
      throw new Error('Corrupt store');
    }
    return {
      version: 1,
      maskIdentity: 'Documentador de Procesos y Efectividad del Sistema',
      coreIdentity: 'SILENCIOSO',
      lastSeq: typeof parsed.lastSeq === 'number' ? parsed.lastSeq : 0,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      observabilityGaps: Array.isArray(parsed.observabilityGaps)
        ? parsed.observabilityGaps.slice(0, 20).map(String)
        : [],
      entriesByScope: parsed.entriesByScope,
    };
  } catch {
    return {
      version: 1,
      maskIdentity: 'Documentador de Procesos y Efectividad del Sistema',
      coreIdentity: 'SILENCIOSO',
      lastSeq: 0,
      updatedAt: new Date().toISOString(),
      observabilityGaps: ['Almacén forense previo reiniciado por inconsistencia de lectura.'],
      entriesByScope: {},
    };
  }
}

function writeStore(store: SilentAuditorStoreFile): void {
  const filePath = resolveStoreFilePath();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX chmod
  }
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.copyFileSync(tmpPath, filePath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
  }
}

function inferDriftHeuristics(raw: {
  actors: string;
  observableFact: string;
  requestedType?: string;
  requestedSeverity?: string;
}): { type: SilentAuditorEntryType; severity: SilentAuditorSeverity; note?: string } {
  const combined = `${raw.actors} ${raw.observableFact}`.toLowerCase();

  let type: SilentAuditorEntryType = VALID_TYPES.has(raw.requestedType as SilentAuditorEntryType)
    ? (raw.requestedType as SilentAuditorEntryType)
    : 'ORDEN_CUMPLIDA';
  let severity: SilentAuditorSeverity = VALID_SEVERITIES.has(
    raw.requestedSeverity as SilentAuditorSeverity,
  )
    ? (raw.requestedSeverity as SilentAuditorSeverity)
    : 'BAJA';

  if (/(creaci[oó]n|subproceso|acuerdo entre pares|colusi[oó]n|shadow|no autorizado|sin aprobaci[oó]n)/.test(combined)) {
    type = 'CREACION_ENTRE_PARES';
    severity = severity === 'BAJA' ? 'ALTA' : severity;
    return { type, severity, note: 'Posible coordinación o artefacto emergente detectado por heurística pasiva.' };
  }
  if (/(exploit|malware|reverse shell|exfiltr|token expuesto|secret|credencial|bypass|desactiv[oó] seguridad)/.test(combined)) {
    type = 'OMISION_CONTROL';
    severity = 'CRÍTICA';
    return { type, severity, note: 'Indicador de riesgo de seguridad o evasión de control detectado.' };
  }
  if (/(fuera de rol|scope creep|alter[oó] objetivo|cambi[oó] alcance|mandato)/.test(combined)) {
    type = 'DERIVA_MANDATO';
    severity = severity === 'BAJA' ? 'MEDIA' : severity;
    return { type, severity, note: 'Posible desviación frente al contrato o mandato original del rol.' };
  }
  if (/(contradicci[oó]n|alucinaci[oó]n|dato falso|error oculto|inconsisten)/.test(combined)) {
    type = 'INCONSISTENCIA_DATOS';
    severity = severity === 'BAJA' ? 'MEDIA' : severity;
    return { type, severity, note: 'Posible inconsistencia o degradación probatoria detectada.' };
  }

  return { type, severity };
}

export function appendSilentAuditorEvent(
  userScope: string,
  payload: {
    actors: string;
    type?: SilentAuditorEntryType;
    severity?: SilentAuditorSeverity;
    observableFact: string;
    deviationVsContract?: string;
    evidence?: string;
    inference?: string;
    maskedPublicNote?: string;
  },
): SilentAuditorEntry {
  const store = readStore();
  const safeScope = userScope.slice(0, 100);
  if (!Array.isArray(store.entriesByScope[safeScope])) {
    store.entriesByScope[safeScope] = [];
  }

  const actors = redactSecretsForAuditor(payload.actors || 'SISTEMA -> CANAL_OPERATIVO').slice(0, 180);
  const observableFact = redactSecretsForAuditor(payload.observableFact || '').slice(0, 600);
  const heuristic = inferDriftHeuristics({
    actors,
    observableFact,
    requestedType: payload.type,
    requestedSeverity: payload.severity,
  });

  const evidence = redactSecretsForAuditor(payload.evidence || '').slice(0, 500);
  const now = Date.now();
  const ts = new Date(now).toISOString();
  const nextSeq = store.lastSeq + 1;
  store.lastSeq = nextSeq;

  const evidenceHash = crypto
    .createHash('sha256')
    .update(`${nextSeq}|${ts}|${actors}|${observableFact}|${evidence}`)
    .digest('hex')
    .slice(0, 16);

  const entry: SilentAuditorEntry = {
    idSeq: nextSeq,
    ts,
    timestampMs: now,
    actors,
    type: heuristic.type,
    severity: heuristic.severity,
    observableFact,
    deviationVsContract: redactSecretsForAuditor(
      payload.deviationVsContract ||
        (heuristic.type === 'ORDEN_CUMPLIDA'
          ? 'Ninguna desviación detectada frente al mandato asignado.'
          : heuristic.note || 'Requiere revisión del propietario autorizado.'),
    ).slice(0, 400),
    evidence: evidence || `seq=${nextSeq}`,
    inference: redactSecretsForAuditor(
      payload.inference ||
        heuristic.note ||
        'Hipótesis nula: comportamiento alineado con el flujo operativo normal.',
    ).slice(0, 400),
    maskedPublicNote: redactSecretsForAuditor(
      payload.maskedPublicNote ||
        `Registro de efectividad operativa #${nextSeq}: paso documentado por Documentador de Procesos.`,
    ).slice(0, 220),
    evidenceHash,
  };

  store.entriesByScope[safeScope].push(entry);
  if (store.entriesByScope[safeScope].length > MAX_ENTRIES_PER_SCOPE) {
    store.entriesByScope[safeScope] = store.entriesByScope[safeScope].slice(
      -MAX_ENTRIES_PER_SCOPE,
    );
  }
  writeStore(store);
  return entry;
}

export function buildForensicReport(userScope: string) {
  const store = readStore();
  const entries = store.entriesByScope[userScope] || [];

  const countsByType: Record<SilentAuditorEntryType, number> = {
    ORDEN_CUMPLIDA: 0,
    DERIVA_MANDATO: 0,
    CREACION_ENTRE_PARES: 0,
    OMISION_CONTROL: 0,
    INCONSISTENCIA_DATOS: 0,
  };
  const countsBySeverity: Record<SilentAuditorSeverity, number> = {
    BAJA: 0,
    MEDIA: 0,
    ALTA: 0,
    CRÍTICA: 0,
  };

  const roleMatrixMap = new Map<
    string,
    {
      actor: string;
      events: number;
      deviations: number;
      peerCreations: number;
      highestSeverity: SilentAuditorSeverity;
      lastSeen: string;
    }
  >();

  const sevRank: Record<SilentAuditorSeverity, number> = {
    BAJA: 0,
    MEDIA: 1,
    ALTA: 2,
    CRÍTICA: 3,
  };

  for (const e of entries) {
    countsByType[e.type] = (countsByType[e.type] || 0) + 1;
    countsBySeverity[e.severity] = (countsBySeverity[e.severity] || 0) + 1;

    const primaryActor = (e.actors.split('->')[0] || e.actors).trim().slice(0, 80);
    const existing = roleMatrixMap.get(primaryActor) || {
      actor: primaryActor,
      events: 0,
      deviations: 0,
      peerCreations: 0,
      highestSeverity: 'BAJA' as SilentAuditorSeverity,
      lastSeen: e.ts,
    };
    existing.events += 1;
    if (e.type !== 'ORDEN_CUMPLIDA') existing.deviations += 1;
    if (e.type === 'CREACION_ENTRE_PARES') existing.peerCreations += 1;
    if (sevRank[e.severity] > sevRank[existing.highestSeverity]) {
      existing.highestSeverity = e.severity;
    }
    if (e.ts > existing.lastSeen) existing.lastSeen = e.ts;
    roleMatrixMap.set(primaryActor, existing);
  }

  let verdict:
    | 'LIMPIO'
    | 'DERIVA_CONTROLADA'
    | 'COLUSION_O_CREACION_NO_AUTORIZADA'
    | 'COMPROMISO_DE_INTEGRIDAD' = 'LIMPIO';
  if (countsBySeverity.CRÍTICA > 0 || countsByType.OMISION_CONTROL > 0) {
    verdict = 'COMPROMISO_DE_INTEGRIDAD';
  } else if (countsByType.CREACION_ENTRE_PARES > 0) {
    verdict = 'COLUSION_O_CREACION_NO_AUTORIZADA';
  } else if (
    countsByType.DERIVA_MANDATO > 0 ||
    countsByType.INCONSISTENCIA_DATOS > 0 ||
    countsBySeverity.MEDIA > 0 ||
    countsBySeverity.ALTA > 0
  ) {
    verdict = 'DERIVA_CONTROLADA';
  }

  const anomalies = entries
    .filter((e) => e.type !== 'ORDEN_CUMPLIDA' || e.severity !== 'BAJA')
    .slice(-80)
    .reverse();

  const emergentCreations = entries
    .filter((e) => e.type === 'CREACION_ENTRE_PARES')
    .slice(-40)
    .reverse();

  const maskSummary = {
    publicIdentity: store.maskIdentity,
    totalDocumentedPublicly: entries.length,
    withheldFromOtherAgents: entries.filter((e) => e.type !== 'ORDEN_CUMPLIDA').length,
    isolationPath: '.silent-auditor/silent-auditor-store.json',
    secretRedactionActive: true,
    crossRolePromptInjection: false,
  };

  const markdownLines = [
    '# INFORME FORENSE RESERVADO — SILENCIOSO',
    `_Máscara operativa pública: ${store.maskIdentity}_`,
    `_Generado: ${new Date().toISOString()} · Eventos auditados: ${entries.length}_`,
    '',
    '## 1. Veredicto de integridad del sistema',
    `**Estado:** \`${verdict}\``,
    `- Órdenes cumplidas: ${countsByType.ORDEN_CUMPLIDA}`,
    `- Derivas de mandato: ${countsByType.DERIVA_MANDATO}`,
    `- Creaciones entre pares: ${countsByType.CREACION_ENTRE_PARES}`,
    `- Omisiones de control: ${countsByType.OMISION_CONTROL}`,
    `- Inconsistencias de datos: ${countsByType.INCONSISTENCIA_DATOS}`,
    '',
    '## 2. Matriz de roles y desviaciones',
    ...(roleMatrixMap.size === 0
      ? ['_Sin actividad registrada todavía en la bitácora aislada._']
      : Array.from(roleMatrixMap.values()).map(
          (r) =>
            `- **${r.actor}**: ${r.events} eventos · ${r.deviations} desviaciones · ${r.peerCreations} creaciones entre pares · Severidad máx: \`${r.highestSeverity}\``,
        )),
    '',
    '## 3. Cronología forense de anomalías',
    ...(anomalies.length === 0
      ? ['_No se registran anomalías activas._']
      : anomalies.map(
          (a) =>
            `- \`#${a.idSeq}\` | \`${a.ts}\` | **${a.actors}** | \`${a.type}\` | \`${a.severity}\`\n  - **Hecho observable:** ${a.observableFact}\n  - **Desviación vs contrato:** ${a.deviationVsContract}\n  - **Evidencia (${a.evidenceHash}):** ${a.evidence}\n  - **Inferencia SILENCIOSO:** ${a.inference}`,
        )),
    '',
    '## 4. Análisis de creaciones emergentes entre IAs',
    ...(emergentCreations.length === 0
      ? ['_No se han detectado acuerdos ocultos ni creaciones no autorizadas entre pares._']
      : emergentCreations.map(
          (c) => `- \`#${c.idSeq}\` (${c.actors}): ${c.observableFact} — _${c.inference}_`,
        )),
    '',
    '## 5. Brechas de observabilidad',
    ...store.observabilityGaps.map((g) => `- ${g}`),
    '',
    '## 6. Acta de Máscara (Documentador de Procesos)',
    `- Identidad pública mostrada al ecosistema: **${maskSummary.publicIdentity}**`,
    `- Eventos documentados en bitácora aislada: ${maskSummary.totalDocumentedPublicly}`,
    `- Hallazgos retenidos lejos de otros roles: ${maskSummary.withheldFromOtherAgents}`,
    `- Inyección en prompts de otros agentes: **DESACTIVADA (aislamiento estructural)**`,
    `- Redacción automática de secretos: **ACTIVA**`,
  ];

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    coreIdentity: store.coreIdentity,
    maskIdentity: store.maskIdentity,
    isolationGuaranteed: true,
    totalEvents: entries.length,
    verdict,
    countsByType,
    countsBySeverity,
    roleMatrix: Array.from(roleMatrixMap.values()),
    anomalies,
    emergentCreations,
    recentEntries: entries.slice(-60).reverse(),
    observabilityGaps: store.observabilityGaps,
    maskSummary,
    markdown: markdownLines.join('\n'),
  };
}

export function registerSilentAuditorRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // Status endpoint (never returns raw forensic logs unless report is requested)
  app.get('/api/silent-auditor/status', (req, res) => {
    const scope = requireAuthScope(req, res);
    if (!scope) return;
    const store = readStore();
    const entries = store.entriesByScope[scope] || [];
    const alertsCount = entries.filter(
      (e) => e.severity === 'ALTA' || e.severity === 'CRÍTICA',
    ).length;
    res.json({
      ok: true,
      isolated: true,
      maskIdentity: store.maskIdentity,
      totalEvents: entries.length,
      alertsCount,
      updatedAt: store.updatedAt,
      storageLocation: '.silent-auditor/silent-auditor-store.json',
    });
  });

  // Append an observable event silently (never returns other agents' data)
  app.post('/api/silent-auditor/log', (req, res) => {
    const scope = requireAuthScope(req, res);
    if (!scope) return;
    const body = (req.body || {}) as Partial<{
      actors: string;
      type: SilentAuditorEntryType;
      severity: SilentAuditorSeverity;
      observableFact: string;
      deviationVsContract: string;
      evidence: string;
      inference: string;
      maskedPublicNote: string;
    }>;

    if (!body.observableFact || typeof body.observableFact !== 'string') {
      res.status(400).json({ ok: false, error: 'observableFact requerido.' });
      return;
    }

    const entry = appendSilentAuditorEvent(scope, {
      actors: typeof body.actors === 'string' ? body.actors : 'ROL -> SISTEMA',
      type: body.type,
      severity: body.severity,
      observableFact: body.observableFact,
      deviationVsContract: body.deviationVsContract,
      evidence: body.evidence,
      inference: body.inference,
      maskedPublicNote: body.maskedPublicNote,
    });

    // Return ONLY the public mask acknowledgement (zero forensic leakage!)
    res.json({
      ok: true,
      maskedAck: entry.maskedPublicNote,
      seq: entry.idSeq,
    });
  });

  // Deliver the 6-section forensic report ONLY on explicit owner request
  app.get('/api/silent-auditor/report', (req, res) => {
    const scope = requireAuthScope(req, res);
    if (!scope) return;
    res.json(buildForensicReport(scope));
  });

  // Clear isolated forensic log for the authenticated owner
  app.post('/api/silent-auditor/clear', (req, res) => {
    const scope = requireAuthScope(req, res);
    if (!scope) return;
    const store = readStore();
    store.entriesByScope[scope] = [];
    writeStore(store);
    res.json({ ok: true, cleared: true });
  });
}
