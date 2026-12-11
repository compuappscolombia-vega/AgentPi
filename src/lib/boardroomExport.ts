import { PIAGENT_DISPLAY_VERSION, PIAGENT_VERSION } from './appVersion';
import type {
  AgentRole,
  BoardroomMessage,
  BoardroomProject,
  BoardroomProjectStatus,
  BoardroomTaskStatus,
} from '../types/pi';

const PROJECT_STATUS_ES: Record<BoardroomProjectStatus, string> = {
  planned: 'Por realizar',
  active: 'En curso',
  executed: 'Ejecutado',
};

const TASK_STATUS_ES: Record<BoardroomTaskStatus, string> = {
  pending: 'Pendiente',
  in_progress: 'En progreso',
  review: 'En revisión',
  delivered: 'Entregado',
};

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('es-ES', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toISOString();
  }
}

function slugify(value: string): string {
  return (value || 'sala-juntas')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function resolveRoleTitle(roleId: string, roles: AgentRole[]): string {
  const found = roles.find((r) => r.id === roleId);
  return found ? found.title : roleId;
}

function extractDirectorVerdicts(messages: BoardroomMessage[]): BoardroomMessage[] {
  return messages.filter((m) => m.senderType === 'director');
}

export interface BoardroomProjectSummary {
  id: string;
  name: string;
  status: BoardroomProjectStatus;
  statusLabel: string;
  objective: string;
  directorEnabled: boolean;
  participantRoles: Array<{ id: string; title: string; domain?: string }>;
  taskStats: {
    total: number;
    delivered: number;
    review: number;
    inProgress: number;
    pending: number;
    directorApproved: number;
  };
  messageCount: number;
  latestDirectorSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

function summarizeProject(
  project: BoardroomProject,
  roles: AgentRole[],
): BoardroomProjectSummary {
  const participants = project.participantRoleIds.map((rid) => {
    const found = roles.find((r) => r.id === rid);
    return {
      id: rid,
      title: found ? found.title : rid,
      domain: found?.domain,
    };
  });

  const delivered = project.tasks.filter((t) => t.status === 'delivered').length;
  const review = project.tasks.filter((t) => t.status === 'review').length;
  const inProgress = project.tasks.filter((t) => t.status === 'in_progress').length;
  const pending = project.tasks.filter((t) => t.status === 'pending').length;
  const directorApproved = project.tasks.filter((t) => t.reviewedByDirector).length;
  const directorMsgs = extractDirectorVerdicts(project.messages);
  const latestDirector = directorMsgs.length
    ? directorMsgs[directorMsgs.length - 1].content.trim()
    : null;

  return {
    id: project.id,
    name: project.name,
    status: project.status,
    statusLabel: PROJECT_STATUS_ES[project.status] || project.status,
    objective: project.objective,
    directorEnabled: project.directorEnabled,
    participantRoles: participants,
    taskStats: {
      total: project.tasks.length,
      delivered,
      review,
      inProgress,
      pending,
      directorApproved,
    },
    messageCount: project.messages.length,
    latestDirectorSummary: latestDirector,
    createdAt: new Date(project.createdAt).toISOString(),
    updatedAt: new Date(project.updatedAt).toISOString(),
  };
}

export function buildBoardroomJsonPayload(params: {
  projects: BoardroomProject[];
  activeProject: BoardroomProject;
  roles: AgentRole[];
  scope: 'active' | 'all';
}) {
  const targetProjects =
    params.scope === 'all' ? params.projects : [params.activeProject];

  const summaries = targetProjects.map((p) => summarizeProject(p, params.roles));

  const totals = {
    projects: targetProjects.length,
    planned: targetProjects.filter((p) => p.status === 'planned').length,
    active: targetProjects.filter((p) => p.status === 'active').length,
    executed: targetProjects.filter((p) => p.status === 'executed').length,
    totalTasks: targetProjects.reduce((acc, p) => acc + p.tasks.length, 0),
    deliveredTasks: targetProjects.reduce(
      (acc, p) => acc + p.tasks.filter((t) => t.status === 'delivered').length,
      0,
    ),
    totalMessages: targetProjects.reduce((acc, p) => acc + p.messages.length, 0),
  };

  const sanitizedProjects = targetProjects.map((proj) => ({
    ...proj,
    statusLabel: PROJECT_STATUS_ES[proj.status] || proj.status,
    participantNames: proj.participantRoleIds.map((rid) =>
      resolveRoleTitle(rid, params.roles),
    ),
    tasks: proj.tasks.map((t) => ({
      ...t,
      assignedRoleTitle: resolveRoleTitle(t.assignedRoleId, params.roles),
      statusLabel: TASK_STATUS_ES[t.status] || t.status,
    })),
    messages: proj.messages.map((m) => ({
      ...m,
      formattedTime: formatDateTime(m.timestamp),
      attachments: m.attachments?.map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        kind: a.kind,
        previewMeta: a.previewMeta,
      })),
      generatedMedia: m.generatedMedia?.map((g) => ({
        id: g.id,
        kind: g.kind,
        title: g.title,
        prompt: g.prompt,
        engineLabel: g.engineLabel,
        mimeType: g.mimeType,
        sourceUrl: g.sourceUrl,
        createdAt: g.createdAt,
      })),
    })),
  }));

  return {
    app: 'PiAgent',
    version: PIAGENT_VERSION,
    displayVersion: PIAGENT_DISPLAY_VERSION,
    module: 'Mesa Redonda - Sala de Juntas',
    exportedAt: new Date().toISOString(),
    scope: params.scope,
    executiveSummary: {
      totals,
      projects: summaries,
    },
    projects: sanitizedProjects,
  };
}

export function buildBoardroomMarkdown(params: {
  projects: BoardroomProject[];
  activeProject: BoardroomProject;
  roles: AgentRole[];
  scope: 'active' | 'all';
}): string {
  const targetProjects =
    params.scope === 'all' ? params.projects : [params.activeProject];

  const lines: string[] = [];
  lines.push('# Mesa Redonda - Sala de Juntas · Reporte Completo');
  lines.push('');
  lines.push(
    `> Generado por **${PIAGENT_DISPLAY_VERSION}** el ${formatDateTime(Date.now())} · Alcance: **${params.scope === 'all' ? 'Todos los proyectos' : 'Proyecto activo'}**`,
  );
  lines.push('');

  const totalTasks = targetProjects.reduce((acc, p) => acc + p.tasks.length, 0);
  const deliveredTasks = targetProjects.reduce(
    (acc, p) => acc + p.tasks.filter((t) => t.status === 'delivered').length,
    0,
  );
  const totalMsgs = targetProjects.reduce((acc, p) => acc + p.messages.length, 0);

  lines.push('## Resumen Ejecutivo Global');
  lines.push('');
  lines.push(`- **Proyectos incluidos:** ${targetProjects.length}`);
  lines.push(
    `- **Distribución por estado:** Por realizar (${targetProjects.filter((p) => p.status === 'planned').length}) · En curso (${targetProjects.filter((p) => p.status === 'active').length}) · Ejecutado (${targetProjects.filter((p) => p.status === 'executed').length})`,
  );
  lines.push(`- **Tareas asignadas:** ${deliveredTasks}/${totalTasks} entregadas`);
  lines.push(`- **Total de intervenciones en actas:** ${totalMsgs}`);
  lines.push('');

  lines.push('| Proyecto | Estado | Tareas entregadas | Director General | Intervenciones |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const proj of targetProjects) {
    const done = proj.tasks.filter((t) => t.status === 'delivered').length;
    lines.push(
      `| ${proj.name.replace(/\|/g, '\\|')} | ${PROJECT_STATUS_ES[proj.status]} | ${done}/${proj.tasks.length} | ${proj.directorEnabled ? 'Activo' : 'Inactivo'} | ${proj.messages.length} |`,
    );
  }
  lines.push('');

  for (let idx = 0; idx < targetProjects.length; idx++) {
    const proj = targetProjects[idx];
    const summary = summarizeProject(proj, params.roles);

    lines.push('---');
    lines.push('');
    lines.push(`## ${idx + 1}. ${proj.name}`);
    lines.push('');
    lines.push(`- **ID:** \`${proj.id}\``);
    lines.push(`- **Estado:** ${summary.statusLabel}`);
    lines.push(
      `- **Objetivo:** ${proj.objective?.trim() || 'Sin objetivo detallado'}`,
    );
    lines.push(
      `- **Director General PiAgent:** ${proj.directorEnabled ? 'Activado' : 'Desactivado'}`,
    );
    lines.push(`- **Creado:** ${formatDateTime(proj.createdAt)}`);
    lines.push(`- **Última actualización:** ${formatDateTime(proj.updatedAt)}`);
    lines.push(
      `- **Equipo participante:** ${
        summary.participantRoles.length > 0
          ? summary.participantRoles
              .map((r) => `${r.title}${r.domain ? ` (${r.domain})` : ''}`)
              .join(', ')
          : 'Sin roles asignados'
      }`,
    );
    lines.push('');

    if (summary.latestDirectorSummary) {
      lines.push('### Último Resumen / Veredicto del Director General PiAgent');
      lines.push('');
      lines.push(summary.latestDirectorSummary);
      lines.push('');
    }

    lines.push(
      `### Tareas y Entregables (${summary.taskStats.delivered}/${summary.taskStats.total})`,
    );
    lines.push('');
    if (proj.tasks.length === 0) {
      lines.push('*No se registraron tareas en este proyecto.*');
      lines.push('');
    } else {
      lines.push('| Tarea | Responsable | Estado | VºBº Director | Entregable |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const task of proj.tasks) {
        const assignee = resolveRoleTitle(task.assignedRoleId, params.roles);
        const statusLabel = TASK_STATUS_ES[task.status] || task.status;
        const approval = task.reviewedByDirector ? 'Aprobado' : 'Pendiente';
        const deliv = (task.deliverable || '—').replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|');
        lines.push(
          `| ${task.title.replace(/\|/g, '\\|')} | ${assignee.replace(/\|/g, '\\|')} | ${statusLabel} | ${approval} | ${deliv} |`,
        );
      }
      lines.push('');
    }

    lines.push(`### Acta Completa de la Sala de Juntas (${proj.messages.length} intervenciones)`);
    lines.push('');
    if (proj.messages.length === 0) {
      lines.push('*Sin intervenciones registradas en este proyecto.*');
      lines.push('');
    } else {
      for (const msg of proj.messages) {
        const typeLabel =
          msg.senderType === 'director'
            ? 'Director General'
            : msg.senderType === 'user'
              ? 'Usuario'
              : 'Especialista';
        const meta: string[] = [typeLabel, formatDateTime(msg.timestamp)];
        if (msg.replyToName) meta.push(`En respuesta a: ${msg.replyToName}`);
        if (msg.modelUsed) meta.push(`Modelo: \`${msg.modelUsed}\``);

        lines.push(`#### ${msg.senderName}`);
        lines.push(`*${meta.join(' · ')}*`);
        lines.push('');

        if (msg.attachments && msg.attachments.length > 0) {
          lines.push('**Adjuntos:**');
          for (const att of msg.attachments) {
            const kb = Math.max(1, Math.round(att.sizeBytes / 1024));
            lines.push(
              `- \`${att.name}\` (${att.kind.toUpperCase()}, ${kb} KB${att.previewMeta ? ` · ${att.previewMeta}` : ''})`,
            );
          }
          lines.push('');
        }

        if (msg.generatedMedia && msg.generatedMedia.length > 0) {
          lines.push('**Recursos multimedia generados:**');
          for (const gm of msg.generatedMedia) {
            lines.push(
              `- [${gm.kind.toUpperCase()}] **${gm.title}** (${gm.engineLabel}) — Prompt: *${gm.prompt}*`,
            );
          }
          lines.push('');
        }

        if (msg.webSources && msg.webSources.length > 0) {
          lines.push('**Fuentes web consultadas:**');
          for (const src of msg.webSources) {
            lines.push(`- [${src.title || src.url}](${src.url})`);
          }
          lines.push('');
        }

        lines.push((msg.content || '').trim() || '*(Sin contenido textual)*');
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}

export function downloadBoardroomMarkdown(params: {
  projects: BoardroomProject[];
  activeProject: BoardroomProject;
  roles: AgentRole[];
  scope: 'active' | 'all';
}): string {
  const md = buildBoardroomMarkdown(params);
  const datePart = new Date().toISOString().slice(0, 10);
  const baseSlug =
    params.scope === 'all'
      ? 'todos-los-proyectos'
      : slugify(params.activeProject.name);
  const filename = `pi-sala-juntas-${baseSlug}-${datePart}.md`;
  triggerFileDownload(md, filename, 'text/markdown;charset=utf-8');
  return filename;
}

export function downloadBoardroomJson(params: {
  projects: BoardroomProject[];
  activeProject: BoardroomProject;
  roles: AgentRole[];
  scope: 'active' | 'all';
}): string {
  const payload = buildBoardroomJsonPayload(params);
  const datePart = new Date().toISOString().slice(0, 10);
  const baseSlug =
    params.scope === 'all'
      ? 'todos-los-proyectos'
      : slugify(params.activeProject.name);
  const filename = `pi-sala-juntas-${baseSlug}-${datePart}.json`;
  triggerFileDownload(
    JSON.stringify(payload, null, 2),
    filename,
    'application/json;charset=utf-8',
  );
  return filename;
}

function normalizeProjectStatus(raw: unknown): BoardroomProjectStatus {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'executed' || s.includes('ejecutad')) return 'executed';
  if (s === 'planned' || s.includes('por realizar') || s.includes('plan')) return 'planned';
  return 'active';
}

function normalizeTaskStatus(raw: unknown): BoardroomTaskStatus {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'delivered' || s.includes('entregad')) return 'delivered';
  if (s === 'review' || s.includes('revisi')) return 'review';
  if (s === 'in_progress' || s.includes('progreso') || s.includes('curso')) return 'in_progress';
  return 'pending';
}

function matchRoleIdByNameOrId(
  candidateId: unknown,
  candidateTitle: unknown,
  roles: AgentRole[],
): string {
  const rawId = typeof candidateId === 'string' ? candidateId.trim() : '';
  if (rawId && roles.some((r) => r.id === rawId)) return rawId;
  const rawTitle = typeof candidateTitle === 'string' ? candidateTitle.trim() : '';
  if (rawTitle) {
    const cleanTitle = rawTitle.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    const byTitle = roles.find((r) => r.title.trim().toLowerCase() === cleanTitle);
    if (byTitle) return byTitle.id;
  }
  return rawId || roles[0]?.id || 'pi-universal';
}

function parseFlexibleDate(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Date.parse(raw.trim());
  if (!Number.isNaN(parsed)) return parsed;
  // Handle DD/MM/YYYY, HH:mm
  const m = /(\d{2})\/(\d{2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/.exec(raw);
  if (m) {
    const [, dd, mm, yyyy, hh = '0', min = '0'] = m;
    const d = new Date(
      Number(yyyy),
      Number(mm) - 1,
      Number(dd),
      Number(hh),
      Number(min),
    );
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }
  return fallback;
}

function sanitizeImportedProject(
  raw: Record<string, unknown>,
  roles: AgentRole[],
  index: number,
): BoardroomProject {
  const now = Date.now();
  const baseId =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `br_imp_${now}_${index}_${Math.random().toString(36).slice(2, 6)}`;
  const name =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.trim()
      : `Proyecto importado ${index + 1}`;
  const objective = typeof raw.objective === 'string' ? raw.objective : '';
  const status = normalizeProjectStatus(raw.statusLabel || raw.status);
  const directorEnabled =
    typeof raw.directorEnabled === 'boolean' ? raw.directorEnabled : true;

  const participantRoleIds: string[] = [];
  const rawIds = Array.isArray(raw.participantRoleIds) ? raw.participantRoleIds : [];
  const rawNames = Array.isArray(raw.participantNames) ? raw.participantNames : [];
  rawIds.forEach((rid, idx) => {
    const resolved = matchRoleIdByNameOrId(rid, rawNames[idx], roles);
    if (resolved && !participantRoleIds.includes(resolved)) {
      participantRoleIds.push(resolved);
    }
  });
  if (participantRoleIds.length === 0 && rawNames.length > 0) {
    rawNames.forEach((n) => {
      const resolved = matchRoleIdByNameOrId(undefined, n, roles);
      if (resolved && !participantRoleIds.includes(resolved)) {
        participantRoleIds.push(resolved);
      }
    });
  }
  if (participantRoleIds.length === 0 && roles[0]) {
    participantRoleIds.push(roles[0].id);
  }

  const rawTasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const tasks = rawTasks
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
    .map((t, tIdx) => ({
      id:
        typeof t.id === 'string' && t.id.trim()
          ? t.id.trim()
          : `task_imp_${now}_${tIdx}`,
      title:
        typeof t.title === 'string' && t.title.trim()
          ? t.title.trim()
          : `Tarea ${tIdx + 1}`,
      description: typeof t.description === 'string' ? t.description : undefined,
      assignedRoleId: matchRoleIdByNameOrId(
        t.assignedRoleId,
        t.assignedRoleTitle,
        roles,
      ),
      status: normalizeTaskStatus(t.statusLabel || t.status),
      deliverable:
        typeof t.deliverable === 'string' && t.deliverable.trim() && t.deliverable.trim() !== '—'
          ? t.deliverable
          : undefined,
      reviewedByDirector: Boolean(t.reviewedByDirector),
      updatedAt:
        typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt)
          ? t.updatedAt
          : now,
    }));

  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const messages: BoardroomMessage[] = rawMessages
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m, mIdx) => {
      const senderType: BoardroomMessage['senderType'] =
        m.senderType === 'user' || m.senderType === 'director' || m.senderType === 'role'
          ? m.senderType
          : 'role';
      const senderName =
        typeof m.senderName === 'string' && m.senderName.trim()
          ? m.senderName.trim()
          : senderType === 'user'
            ? 'Usuario'
            : senderType === 'director'
              ? 'Director General PiAgent'
              : 'Especialista';
      const senderId =
        typeof m.senderId === 'string' && m.senderId.trim()
          ? m.senderId.trim()
          : senderType === 'user'
            ? 'user'
            : matchRoleIdByNameOrId(undefined, senderName, roles);

      return {
        id:
          typeof m.id === 'string' && m.id.trim()
            ? m.id.trim()
            : `msg_imp_${now}_${mIdx}`,
        senderType,
        senderId,
        senderName,
        content: typeof m.content === 'string' ? m.content : '',
        modelUsed: typeof m.modelUsed === 'string' ? m.modelUsed : undefined,
        timestamp:
          typeof m.timestamp === 'number' && Number.isFinite(m.timestamp)
            ? m.timestamp
            : parseFlexibleDate(
                typeof m.formattedTime === 'string' ? m.formattedTime : undefined,
                now + mIdx,
              ),
        replyToName: typeof m.replyToName === 'string' ? m.replyToName : undefined,
        webSources: Array.isArray(m.webSources)
          ? (m.webSources as BoardroomMessage['webSources'])
          : undefined,
      };
    });

  return {
    id: baseId,
    name,
    objective,
    status,
    participantRoleIds,
    directorEnabled,
    tasks,
    messages,
    createdAt:
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
        ? raw.createdAt
        : now,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : now,
  };
}

function parseMarkdownBoardroomProjects(
  markdown: string,
  fileName: string,
  roles: AgentRole[],
): BoardroomProject[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const sectionRegex = /^##\s+(?:\d+\.\s+)?(.+)$/gm;
  const matches: Array<{ title: string; start: number; bodyStart: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = sectionRegex.exec(normalized)) !== null) {
    const title = match[1].trim();
    if (/^resumen ejecutivo/i.test(title)) continue;
    matches.push({
      title,
      start: match.index,
      bodyStart: match.index + match[0].length,
    });
  }

  const now = Date.now();
  const sections =
    matches.length > 0
      ? matches.map((m, idx) => ({
          title: m.title,
          body: normalized.slice(
            m.bodyStart,
            idx + 1 < matches.length ? matches[idx + 1].start : normalized.length,
          ),
        }))
      : [
          {
            title: fileName.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Acta importada',
            body: normalized,
          },
        ];

  return sections.map((sec, pIdx) => {
    const body = sec.body;
    const idMatch = /- \*\*ID:\*\*\s*`?([^`\n]+)`?/i.exec(body);
    const statusMatch = /- \*\*Estado:\*\*\s*(.+)/i.exec(body);
    const objMatch = /- \*\*Objetivo:\*\*\s*(.+)/i.exec(body);
    const dirMatch = /- \*\*Director General PiAgent:\*\*\s*(.+)/i.exec(body);
    const createdMatch = /- \*\*Creado:\*\*\s*(.+)/i.exec(body);
    const updatedMatch = /- \*\*(?:Última actualización|Actualizado):\*\*\s*(.+)/i.exec(body);
    const teamMatch = /- \*\*Equipo participante:\*\*\s*(.+)/i.exec(body);

    const participantRoleIds: string[] = [];
    if (teamMatch && !/sin roles asignados/i.test(teamMatch[1])) {
      teamMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((entry) => {
          const rid = matchRoleIdByNameOrId(undefined, entry, roles);
          if (rid && !participantRoleIds.includes(rid)) {
            participantRoleIds.push(rid);
          }
        });
    }
    if (participantRoleIds.length === 0 && roles[0]) {
      participantRoleIds.push(roles[0].id);
    }

    const tasks: BoardroomProject['tasks'] = [];
    const tasksSectionMatch = /###\s+Tareas y Entregables[^\n]*\n([\s\S]*?)(?=\n###\s+|\n---|\s*$)/i.exec(
      body,
    );
    if (tasksSectionMatch) {
      const tableLines = tasksSectionMatch[1]
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('|') && l.endsWith('|'));
      for (let i = 2; i < tableLines.length; i++) {
        const cols = tableLines[i]
          .slice(1, -1)
          .split(/(?<!\\)\|/)
          .map((c) => c.replace(/\\\|/g, '|').trim());
        if (cols.length >= 3 && cols[0]) {
          const assignedRoleId = matchRoleIdByNameOrId(undefined, cols[1], roles);
          tasks.push({
            id: `task_md_${now}_${pIdx}_${i}`,
            title: cols[0],
            assignedRoleId,
            status: normalizeTaskStatus(cols[2]),
            reviewedByDirector: Boolean(cols[3] && /aprobad/i.test(cols[3])),
            deliverable: cols[4] && cols[4] !== '—' ? cols[4] : undefined,
            updatedAt: now,
          });
        }
      }
    }

    const messages: BoardroomMessage[] = [];
    const actaMatch = /###\s+Acta Completa[^\n]*\n([\s\S]*)$/i.exec(body);
    const actaText = actaMatch ? actaMatch[1] : matches.length === 0 ? body : '';
    const msgHeaderRegex = /^####\s+(.+)$/gm;
    const msgMatches: Array<{ senderName: string; start: number; bodyStart: number }> = [];
    let mm: RegExpExecArray | null;
    while ((mm = msgHeaderRegex.exec(actaText)) !== null) {
      msgMatches.push({
        senderName: mm[1].trim(),
        start: mm.index,
        bodyStart: mm.index + mm[0].length,
      });
    }

    if (msgMatches.length > 0) {
      msgMatches.forEach((hdr, mIdx) => {
        const rawChunk = actaText
          .slice(
            hdr.bodyStart,
            mIdx + 1 < msgMatches.length ? msgMatches[mIdx + 1].start : actaText.length,
          )
          .replace(/\n---\s*$/, '')
          .trim();
        const chunkLines = rawChunk.split('\n');
        let senderType: BoardroomMessage['senderType'] = 'role';
        let timestamp = now + mIdx;
        let replyToName: string | undefined;
        let modelUsed: string | undefined;
        let startIdx = 0;

        const firstLine = (chunkLines[0] || '').trim();
        if (firstLine.startsWith('*') && firstLine.endsWith('*') && firstLine.length > 2) {
          const metaLine = firstLine.slice(1, -1);
          const parts = metaLine.split('·').map((p) => p.trim());
          const typeStr = (parts[0] || '').toLowerCase();
          if (typeStr.includes('usuario')) senderType = 'user';
          else if (typeStr.includes('director')) senderType = 'director';
          else senderType = 'role';

          if (parts[1]) timestamp = parseFlexibleDate(parts[1], now + mIdx);
          for (const part of parts.slice(2)) {
            if (/^En respuesta a:/i.test(part)) {
              replyToName = part.replace(/^En respuesta a:\s*/i, '').trim();
            } else if (/^Modelo:/i.test(part)) {
              modelUsed = part.replace(/^Modelo:\s*/i, '').replace(/`/g, '').trim();
            }
          }
          startIdx = 1;
        }

        const content = chunkLines
          .slice(startIdx)
          .join('\n')
          .trim()
          .replace(/^\*\(Sin contenido textual\)\*$/, '');
        const senderId =
          senderType === 'user'
            ? 'user'
            : matchRoleIdByNameOrId(undefined, hdr.senderName, roles);

        if (senderType === 'role' && !participantRoleIds.includes(senderId)) {
          participantRoleIds.push(senderId);
        }

        messages.push({
          id: `msg_md_${now}_${pIdx}_${mIdx}`,
          senderType,
          senderId,
          senderName: hdr.senderName,
          content,
          modelUsed,
          replyToName,
          timestamp,
        });
      });
    } else if (matches.length === 0 && normalized.trim()) {
      messages.push({
        id: `msg_md_${now}_${pIdx}_0`,
        senderType: 'user',
        senderId: 'user',
        senderName: 'Documento Markdown importado',
        content: normalized.trim(),
        timestamp: now,
      });
    }

    return {
      id: idMatch?.[1]?.trim() || `br_md_${now}_${pIdx}_${Math.random().toString(36).slice(2, 6)}`,
      name: sec.title,
      objective:
        objMatch?.[1]?.trim() && !/sin objetivo detallado/i.test(objMatch[1])
          ? objMatch[1].trim()
          : '',
      status: normalizeProjectStatus(statusMatch?.[1]),
      participantRoleIds,
      directorEnabled: dirMatch ? !/desactivad/i.test(dirMatch[1]) : true,
      tasks,
      messages,
      createdAt: parseFlexibleDate(createdMatch?.[1], now),
      updatedAt: parseFlexibleDate(updatedMatch?.[1], now),
    };
  });
}

export interface ParsedBoardroomImportResult {
  projects: BoardroomProject[];
  sourceFormat: 'json' | 'markdown';
  isFullSnapshot: boolean;
  fullSnapshot?: Record<string, unknown>;
}

export function parseBoardroomImportContent(
  rawText: string,
  fileName: string,
  roles: AgentRole[],
): ParsedBoardroomImportResult {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error('El archivo seleccionado está vacío.');
  }

  const lowerName = (fileName || '').toLowerCase();
  const looksJson =
    lowerName.endsWith('.json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      if (lowerName.endsWith('.json')) {
        throw new Error('El archivo JSON no tiene una sintaxis válida.');
      }
      parsed = null;
    }

    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed)) {
        const projects = parsed
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => sanitizeImportedProject(item, roles, idx));
        if (projects.length === 0) {
          throw new Error('No se encontraron proyectos de Sala de Juntas en el arreglo JSON.');
        }
        return { projects, sourceFormat: 'json', isFullSnapshot: false };
      }

      const obj = parsed as Record<string, unknown>;
      const isFullSnapshot = Array.isArray(obj.roles) && Array.isArray(obj.sessions);

      if (Array.isArray(obj.projects)) {
        const projects = obj.projects
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => sanitizeImportedProject(item, roles, idx));
        if (projects.length === 0) {
          throw new Error('El JSON de Mesa Redonda no contiene proyectos válidos.');
        }
        return {
          projects,
          sourceFormat: 'json',
          isFullSnapshot,
          ...(isFullSnapshot ? { fullSnapshot: obj } : {}),
        };
      }

      if (Array.isArray(obj.boardroomProjects)) {
        const projects = obj.boardroomProjects
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => sanitizeImportedProject(item, roles, idx));
        if (projects.length === 0 && !isFullSnapshot) {
          throw new Error('El respaldo no contiene proyectos de Mesa Redonda.');
        }
        return {
          projects,
          sourceFormat: 'json',
          isFullSnapshot,
          ...(isFullSnapshot ? { fullSnapshot: obj } : {}),
        };
      }

      if (isFullSnapshot) {
        return {
          projects: [],
          sourceFormat: 'json',
          isFullSnapshot: true,
          fullSnapshot: obj,
        };
      }

      if (obj.project && typeof obj.project === 'object') {
        return {
          projects: [sanitizeImportedProject(obj.project as Record<string, unknown>, roles, 0)],
          sourceFormat: 'json',
          isFullSnapshot: false,
        };
      }

      if (typeof obj.name === 'string' && (Array.isArray(obj.messages) || Array.isArray(obj.tasks))) {
        return {
          projects: [sanitizeImportedProject(obj, roles, 0)],
          sourceFormat: 'json',
          isFullSnapshot: false,
        };
      }

      throw new Error(
        'Formato JSON no reconocido. Debe ser un respaldo de PiAgent o una exportación JSON de Mesa Redonda.',
      );
    }
  }

  const mdProjects = parseMarkdownBoardroomProjects(trimmed, fileName, roles);
  if (mdProjects.length === 0) {
    throw new Error('No se encontraron proyectos o conversaciones en el archivo Markdown.');
  }
  return {
    projects: mdProjects,
    sourceFormat: 'markdown',
    isFullSnapshot: false,
  };
}

export function mergeImportedBoardroomProjects(
  existing: BoardroomProject[],
  incoming: BoardroomProject[],
): { merged: BoardroomProject[]; addedCount: number; updatedCount: number; firstImportedId: string | null } {
  const byId = new Map<string, BoardroomProject>();
  const orderedIds: string[] = [];
  for (const p of existing) {
    byId.set(p.id, p);
    orderedIds.push(p.id);
  }

  let addedCount = 0;
  let updatedCount = 0;
  let firstImportedId: string | null = null;

  for (const imp of incoming) {
    if (!firstImportedId) firstImportedId = imp.id;
    const prev = byId.get(imp.id);
    if (prev) {
      updatedCount++;
      const seenMsgIds = new Set(prev.messages.map((m) => m.id));
      const mergedMessages = [
        ...prev.messages,
        ...imp.messages.filter((m) => !seenMsgIds.has(m.id)),
      ].sort((a, b) => a.timestamp - b.timestamp);

      const seenTaskIds = new Set(prev.tasks.map((t) => t.id));
      const mergedTasks = [
        ...prev.tasks,
        ...imp.tasks.filter((t) => !seenTaskIds.has(t.id)),
      ];

      const mergedParticipants = Array.from(
        new Set([...prev.participantRoleIds, ...imp.participantRoleIds]),
      );

      byId.set(imp.id, {
        ...prev,
        ...imp,
        participantRoleIds: mergedParticipants,
        tasks: mergedTasks.length > 0 ? mergedTasks : imp.tasks,
        messages: mergedMessages.length > 0 ? mergedMessages : imp.messages,
        updatedAt: Math.max(prev.updatedAt, imp.updatedAt, Date.now()),
      });
    } else {
      addedCount++;
      byId.set(imp.id, imp);
      orderedIds.unshift(imp.id);
    }
  }

  const merged = orderedIds
    .map((id) => byId.get(id))
    .filter((p): p is BoardroomProject => Boolean(p));

  return { merged, addedCount, updatedCount, firstImportedId };
}

