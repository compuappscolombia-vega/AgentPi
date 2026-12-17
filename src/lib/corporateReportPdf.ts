import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION } from './appVersion';
import { detectMessageSentiment } from './sentimentEngine';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  UserProfile,
} from '../types/pi';

export interface RolePerformanceMetric {
  roleId: string;
  title: string;
  domain: string;
  voiceId: string;
  isCustom: boolean;
  sessionsCount: number;
  chatMessagesCount: number;
  boardroomMessagesCount: number;
  avgLatencyMs: number | null;
  memoriesCount: number;
  pinnedMemoriesCount: number;
  reinforcementsTotal: number;
  tasksAssigned: number;
  tasksDelivered: number;
  tasksApproved: number;
  positiveOrAnalyticCount: number;
}

export interface CorporateMetricsSnapshot {
  generatedAt: number;
  totalRoles: number;
  customRolesCount: number;
  totalSessions: number;
  totalChatMessages: number;
  totalAssistantMessages: number;
  globalAvgLatencyMs: number | null;
  totalMemories: number;
  pinnedMemories: number;
  autoLearnedMemories: number;
  manualMemories: number;
  avgMemoryImportance: number;
  memoriesByCategory: Record<MemoryCategory, number>;
  totalBoardroomProjects: number;
  totalBoardroomTasks: number;
  deliveredTasks: number;
  approvedTasks: number;
  roleMetrics: RolePerformanceMetric[];
}

export function computeRoleAndMemoryMetrics(params: {
  roles: AgentRole[];
  sessions: ConversationSession[];
  boardroomProjects: BoardroomProject[];
  memories: MemoryItem[];
}): CorporateMetricsSnapshot {
  const { roles, sessions, boardroomProjects, memories } = params;

  const memoriesByCategory: Record<MemoryCategory, number> = {
    preferencias: 0,
    conocimiento: 0,
    tecnico: 0,
    proyectos: 0,
    adaptacion: 0,
  };

  let pinnedMemories = 0;
  let autoLearnedMemories = 0;
  let manualMemories = 0;
  let importanceSum = 0;

  for (const mem of memories) {
    if (mem.category in memoriesByCategory) {
      memoriesByCategory[mem.category] += 1;
    }
    if (mem.pinned) pinnedMemories += 1;
    if (mem.origin === 'manual') manualMemories += 1;
    else autoLearnedMemories += 1;
    importanceSum += Number(mem.importance) || 0;
  }

  let totalChatMessages = 0;
  let totalAssistantMessages = 0;
  const globalLatencies: number[] = [];

  for (const s of sessions) {
    totalChatMessages += s.messages.length;
    for (const m of s.messages) {
      if (m.role === 'assistant') {
        totalAssistantMessages += 1;
        if (typeof m.latencyMs === 'number' && m.latencyMs > 0) {
          globalLatencies.push(m.latencyMs);
        }
      }
    }
  }

  const allTasks = boardroomProjects.flatMap((p) => p.tasks || []);
  const deliveredTasks = allTasks.filter((t) => t.status === 'delivered').length;
  const approvedTasks = allTasks.filter((t) => Boolean(t.reviewedByDirector)).length;

  const roleMetrics: RolePerformanceMetric[] = roles.map((role) => {
    const titleLower = role.title.trim().toLowerCase();

    const roleSessions = sessions.filter(
      (s) =>
        s.roleId === role.id ||
        (Array.isArray(s.roleIds) && s.roleIds.includes(role.id)),
    );

    const roleChatMsgs = sessions.flatMap((s) =>
      s.messages.filter(
        (m) =>
          m.role === 'assistant' &&
          (m.roleId === role.id ||
            (m.roleTitle || '').trim().toLowerCase() === titleLower),
      ),
    );

    const latencies = roleChatMsgs
      .map((m) => m.latencyMs)
      .filter((v): v is number => typeof v === 'number' && v > 0);

    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;

    const positiveOrAnalyticCount = roleChatMsgs.filter((m) => {
      const s = m.sentiment || (m.content ? detectMessageSentiment(m.content) : 'neutral');
      return s === 'positivo' || s === 'analitico' || s === 'empatico';
    }).length;

    const roleMemories = memories.filter(
      (mem) => (mem.sourceRole || '').trim().toLowerCase() === titleLower,
    );

    const boardroomMessagesCount = boardroomProjects.reduce(
      (acc, proj) =>
        acc +
        proj.messages.filter(
          (bm) =>
            bm.senderType !== 'user' &&
            (bm.senderId === role.id ||
              bm.senderName.trim().toLowerCase() === titleLower),
        ).length,
      0,
    );

    const assignedTasks = allTasks.filter((t) => t.assignedRoleId === role.id);

    return {
      roleId: role.id,
      title: role.title,
      domain: role.domain,
      voiceId: role.voiceId || 'Auto',
      isCustom: Boolean(role.isCustom),
      sessionsCount: roleSessions.length,
      chatMessagesCount: roleChatMsgs.length,
      boardroomMessagesCount,
      avgLatencyMs,
      memoriesCount: roleMemories.length,
      pinnedMemoriesCount: roleMemories.filter((m) => m.pinned).length,
      reinforcementsTotal: roleMemories.reduce(
        (acc, m) => acc + Math.max(1, m.reinforcements || 1),
        0,
      ),
      tasksAssigned: assignedTasks.length,
      tasksDelivered: assignedTasks.filter((t) => t.status === 'delivered').length,
      tasksApproved: assignedTasks.filter((t) => Boolean(t.reviewedByDirector)).length,
      positiveOrAnalyticCount,
    };
  });

  roleMetrics.sort(
    (a, b) =>
      b.chatMessagesCount +
      b.boardroomMessagesCount +
      b.memoriesCount +
      b.tasksAssigned -
      (a.chatMessagesCount +
        a.boardroomMessagesCount +
        a.memoriesCount +
        a.tasksAssigned),
  );

  return {
    generatedAt: Date.now(),
    totalRoles: roles.length,
    customRolesCount: roles.filter((r) => Boolean(r.isCustom)).length,
    totalSessions: sessions.length,
    totalChatMessages,
    totalAssistantMessages,
    globalAvgLatencyMs:
      globalLatencies.length > 0
        ? Math.round(
            globalLatencies.reduce((a, b) => a + b, 0) / globalLatencies.length,
          )
        : null,
    totalMemories: memories.length,
    pinnedMemories,
    autoLearnedMemories,
    manualMemories,
    avgMemoryImportance:
      memories.length > 0
        ? Number((importanceSum / memories.length).toFixed(2))
        : 0,
    memoriesByCategory,
    totalBoardroomProjects: boardroomProjects.length,
    totalBoardroomTasks: allTasks.length,
    deliveredTasks,
    approvedTasks,
    roleMetrics,
  };
}

async function loadReportLogo(url?: string): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const target = (url || '').trim() || '/assets/pi-agent-logo-3d.png';
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = target;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 256;
    canvas.height = img.naturalHeight || 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function drawCorporateHeaderFooter(
  doc: jsPDF,
  sectionName: string,
  pageNumber: number,
  logoData: string | null,
) {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 15, 'F');
  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 10, 2.5, 10, 10);
    } catch {
      // ignore logo error
    }
  }
  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  REPORTE CORPORATIVO DE MEMORIAS Y ROLES`,
    logoData ? 23 : 14,
    9.5,
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`${sectionName}  |  Pág. ${pageNumber}`, 196, 9.5, { align: 'right' });

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION} · Informe Corporativo Consolidado · CompuApps SecureDev - CEO Diego Monroy`,
    105,
    291,
    { align: 'center' },
  );
}

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preferencias: 'Preferencias',
  conocimiento: 'Conocimiento',
  tecnico: 'Técnico',
  proyectos: 'Proyectos',
  adaptacion: 'Adaptación',
};

export async function generateCorporateReportPdf(params: {
  roles: AgentRole[];
  sessions: ConversationSession[];
  boardroomProjects: BoardroomProject[];
  memories: MemoryItem[];
  userProfile?: UserProfile | null;
  logoSrc?: string;
}): Promise<string> {
  const { roles, sessions, boardroomProjects, memories, userProfile, logoSrc } = params;
  const metrics = computeRoleAndMemoryMetrics({
    roles,
    sessions,
    boardroomProjects,
    memories,
  });
  const logoData = await loadReportLogo(logoSrc);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  let pageNumber = 1;
  let currentSection = 'Resumen Ejecutivo';
  drawCorporateHeaderFooter(doc, currentSection, pageNumber, logoData);

  const ensureSpace = (needed: number, yRef: { y: number }, nextSection?: string): number => {
    if (yRef.y + needed > 277) {
      doc.addPage();
      pageNumber += 1;
      if (nextSection) currentSection = nextSection;
      drawCorporateHeaderFooter(doc, currentSection, pageNumber, logoData);
      yRef.y = 22;
    }
    return yRef.y;
  };

  // ==================== COVER / EXECUTIVE HEADER ====================
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(14, 20, 182, 32, 3, 3, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 20, 182, 32, 3, 3, 'S');

  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 19, 25, 21, 21);
    } catch {
      // ignore
    }
  }

  const textStartX = logoData ? 45 : 19;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text('Reporte Corporativo de Memorias y Métricas', textStartX, 29);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  const issuedStr = new Date(metrics.generatedAt).toLocaleString('es-ES', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const ownerLabel = userProfile
    ? `${userProfile.name} (${userProfile.email})`
    : 'Espacio Local Privado';
  doc.text(`Titular: ${ownerLabel}`, textStartX, 36.5);
  doc.text(
    `Emisión: ${issuedStr}  ·  Versión: ${PIAGENT_DISPLAY_VERSION}`,
    textStartX,
    42.5,
  );
  doc.setTextColor(37, 99, 235);
  doc.text(
    'Consolidado auditable de memoria a largo plazo, rendimiento por rol y actividad operativa',
    textStartX,
    48.5,
  );

  // ==================== KPI GRID ====================
  let y = 59;
  const kpis: Array<{ label: string; value: string; sub: string }> = [
    {
      label: 'Memorias Consolidadas',
      value: `${metrics.totalMemories}`,
      sub: `${metrics.pinnedMemories} fijadas · ${metrics.autoLearnedMemories} auto · ${metrics.manualMemories} manual`,
    },
    {
      label: 'Roles Activos',
      value: `${metrics.totalRoles}`,
      sub: `${metrics.customRolesCount} personalizados · Prioridad media ${metrics.avgMemoryImportance}/5`,
    },
    {
      label: 'Historial y Latencia',
      value: `${metrics.totalSessions} sesiones`,
      sub: `${metrics.totalChatMessages} msgs · Promedio ${metrics.globalAvgLatencyMs ?? 0} ms`,
    },
    {
      label: 'Sala de Juntas',
      value: `${metrics.totalBoardroomProjects} proy.`,
      sub: `${metrics.deliveredTasks}/${metrics.totalBoardroomTasks} entregas · ${metrics.approvedTasks} VºBº Director`,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cardX = 14 + col * 93;
    const cardY = y + row * 21;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(cardX, cardY, 89, 18.5, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(kpi.label.toUpperCase(), cardX + 3.5, cardY + 5.2);

    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, cardX + 3.5, cardY + 11.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.sub, cardX + 3.5, cardY + 15.8);
  });

  y += 46;

  // ==================== MEMORY DISTRIBUTION BY CATEGORY ====================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Distribución de Memorias por Categoría', 14, y);
  y += 5;

  const catKeys: MemoryCategory[] = [
    'preferencias',
    'conocimiento',
    'tecnico',
    'proyectos',
    'adaptacion',
  ];
  const barWidth = 182 / catKeys.length;
  catKeys.forEach((cat, idx) => {
    const count = metrics.memoriesByCategory[cat] || 0;
    const pct =
      metrics.totalMemories > 0
        ? Math.round((count / metrics.totalMemories) * 100)
        : 0;
    const bx = 14 + idx * barWidth;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(bx, y, barWidth - 1.5, 13, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 41, 59);
    doc.text(CATEGORY_LABELS[cat], bx + 2.5, y + 4.8);
    doc.setFontSize(9.5);
    doc.setTextColor(37, 99, 235);
    doc.text(`${count} (${pct}%)`, bx + 2.5, y + 10.2);
  });
  y += 19;

  // ==================== ROLE PERFORMANCE METRICS TABLE ====================
  currentSection = 'Métricas de Roles';
  const yState = { y };
  ensureSpace(22, yState, 'Métricas de Roles');
  y = yState.y;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Métricas Consolidadas de Rendimiento por Rol', 14, y);
  y += 5;

  const drawRoleTableHeader = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(248, 250, 252);
    doc.text('Rol / Dominio', 16, y + 5);
    doc.text('Voz', 78, y + 5);
    doc.text('Sesiones', 98, y + 5, { align: 'right' });
    doc.text('Chat / Junta', 120, y + 5, { align: 'right' });
    doc.text('Latencia', 140, y + 5, { align: 'right' });
    doc.text('Memorias', 162, y + 5, { align: 'right' });
    doc.text('Tareas (Ent.)', 193, y + 5, { align: 'right' });
    y += 8.2;
  };

  drawRoleTableHeader();

  for (let idx = 0; idx < metrics.roleMetrics.length; idx++) {
    const rm = metrics.roleMetrics[idx];
    if (y + 10 > 276) {
      doc.addPage();
      pageNumber += 1;
      drawCorporateHeaderFooter(doc, 'Métricas de Roles', pageNumber, logoData);
      y = 22;
      drawRoleTableHeader();
    }

    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y - 0.5, 182, 9.2, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + 8.7, 196, y + 8.7);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    const shortTitle =
      rm.title.length > 32 ? `${rm.title.slice(0, 29)}...` : rm.title;
    doc.text(shortTitle, 16, y + 3.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    const shortDomain =
      rm.domain.length > 38 ? `${rm.domain.slice(0, 35)}...` : rm.domain;
    doc.text(shortDomain, 16, y + 7.2);

    doc.setFontSize(7.6);
    doc.setTextColor(30, 41, 59);
    doc.text(rm.voiceId, 78, y + 5);
    doc.text(String(rm.sessionsCount), 98, y + 5, { align: 'right' });
    doc.text(
      `${rm.chatMessagesCount} / ${rm.boardroomMessagesCount}`,
      120,
      y + 5,
      { align: 'right' },
    );
    doc.text(rm.avgLatencyMs ? `${rm.avgLatencyMs} ms` : '—', 140, y + 5, {
      align: 'right',
    });
    doc.text(
      `${rm.memoriesCount} (${rm.reinforcementsTotal}x)`,
      162,
      y + 5,
      { align: 'right' },
    );
    doc.text(
      `${rm.tasksDelivered}/${rm.tasksAssigned}`,
      193,
      y + 5,
      { align: 'right' },
    );

    y += 9.5;
  }

  // ==================== CONSOLIDATED MEMORIES INVENTORY ====================
  y += 6;
  yState.y = y;
  currentSection = 'Inventario de Memorias';
  ensureSpace(18, yState, 'Inventario de Memorias');
  y = yState.y;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `3. Inventario Consolidado de Memorias (${memories.length} registros)`,
    14,
    y,
  );
  y += 5.5;

  const sortedMemories = [...memories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.importance !== a.importance) return b.importance - a.importance;
    return b.lastUsedAt - a.lastUsedAt;
  });

  if (sortedMemories.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Aún no existen memorias registradas en el dispositivo.', 14, y + 4);
    y += 10;
  } else {
    for (let i = 0; i < sortedMemories.length; i++) {
      const mem = sortedMemories[i];
      const contentLines = doc.splitTextToSize(mem.content || '', 172) as string[];
      const cardHeight = 8 + contentLines.length * 4.2 + 2.5;
      if (y + cardHeight > 276) {
        doc.addPage();
        pageNumber += 1;
        drawCorporateHeaderFooter(doc, 'Inventario de Memorias', pageNumber, logoData);
        y = 22;
      }

      doc.setFillColor(mem.pinned ? 239 : 248, mem.pinned ? 246 : 250, mem.pinned ? 255 : 252);
      doc.setDrawColor(mem.pinned ? 147 : 203, mem.pinned ? 197 : 213, mem.pinned ? 253 : 225);
      doc.roundedRect(14, y, 182, cardHeight, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(37, 99, 235);
      const badgeParts = [
        `#${i + 1}`,
        CATEGORY_LABELS[mem.category] || mem.category,
        `Prioridad ${mem.importance}/5`,
        mem.pinned ? 'FIJADA' : 'Normal',
        mem.origin === 'manual' ? 'Manual' : 'Auto-aprendida',
        `Rol: ${mem.sourceRole || 'General'}`,
        `Refuerzos: ${mem.reinforcements || 1}x`,
        new Date(mem.createdAt).toLocaleDateString('es-ES'),
      ];
      doc.text(badgeParts.join('  ·  '), 17.5, y + 4.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(contentLines, 17.5, y + 9.4);

      y += cardHeight + 2.2;
    }
  }

  // ==================== SESSION & BOARDROOM HISTORY SUMMARY ====================
  y += 4;
  yState.y = y;
  currentSection = 'Historial Operativo';
  ensureSpace(24, yState, 'Historial Operativo');
  y = yState.y;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('4. Resumen de Historial de Sesiones y Sala de Juntas', 14, y);
  y += 5.5;

  const recentSessions = [...sessions]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20);

  for (const s of recentSessions) {
    if (y + 9 > 276) {
      doc.addPage();
      pageNumber += 1;
      drawCorporateHeaderFooter(doc, 'Historial Operativo', pageNumber, logoData);
      y = 22;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    const titleTrunc =
      (s.title || 'Sesión').length > 52
        ? `${s.title.slice(0, 49)}...`
        : s.title || 'Sesión';
    doc.text(`• ${titleTrunc}`, 16, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Rol: ${s.roleTitle} · ${s.messages.length} msgs · Act: ${new Date(s.updatedAt).toLocaleDateString('es-ES')}`,
      18,
      y + 3.8,
    );
    y += 8.2;
  }

  if (boardroomProjects.length > 0) {
    y += 3;
    yState.y = y;
    ensureSpace(16, yState, 'Historial Operativo');
    y = yState.y;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Proyectos de Sala de Juntas', 14, y);
    y += 5;

    for (const proj of boardroomProjects) {
      if (y + 10 > 276) {
        doc.addPage();
        pageNumber += 1;
        drawCorporateHeaderFooter(doc, 'Historial Operativo', pageNumber, logoData);
        y = 22;
      }
      const projDelivered = proj.tasks.filter((t) => t.status === 'delivered').length;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(37, 99, 235);
      doc.text(`• ${proj.name} [${proj.status.toUpperCase()}]`, 16, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Tareas: ${projDelivered}/${proj.tasks.length} entregadas · Intervenciones: ${proj.messages.length}`,
        18,
        y + 3.8,
      );
      y += 8.5;
    }
  }

  const datePart = new Date().toISOString().slice(0, 10);
  const filename = `PiAgent_Reporte_Corporativo_${datePart}.pdf`;
  doc.save(filename);
  return filename;
}
