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
