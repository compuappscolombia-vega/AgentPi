import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION, PIAGENT_VERSION } from './appVersion';
import { detectMessageSentiment, type MessageSentiment } from './sentimentEngine';
import type { AgentRole, ConversationSession } from '../types/pi';

export interface SessionSummaryPdfInput {
  session: ConversationSession;
  allRoles: AgentRole[];
  activeRole: AgentRole;
  logoSrc?: string;
}

function safePdfText(text: string): string {
  return (text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/```[\s\S]*?```/g, '[Bloque de codigo]')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = safePdfText(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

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

function extractKeySentences(text: string, maxCount = 2): string[] {
  const clean = (text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24 && s.length <= 220);
  if (sentences.length === 0) {
    return [truncateText(clean, 190)];
  }
  return sentences.slice(0, maxCount).map((s) => truncateText(s, 190));
}

function renderSentimentStrip(
  counts: Record<MessageSentiment, number>,
): string {
  const W = 820;
  const H = 96;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
  ctx.fillText('Perfil Emocional y Analitico de la Sesion', 18, 22);

  const items: Array<{ key: MessageSentiment; label: string; color: string }> = [
    { key: 'positivo', label: 'Positivo', color: '#10b981' },
    { key: 'analitico', label: 'Analitico', color: '#0284c7' },
    { key: 'empatico', label: 'Cercano', color: '#14b8a6' },
    { key: 'neutral', label: 'Neutral', color: '#64748b' },
    { key: 'urgente', label: 'Urgente', color: '#f59e0b' },
    { key: 'critico', label: 'Critico', color: '#ef4444' },
  ];

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const barX = 18;
  const barY = 34;
  const barW = W - 36;
  const barH = 18;

  if (total === 0) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(barX, barY, barW, barH);
  } else {
    let cursorX = barX;
    for (const item of items) {
      const val = counts[item.key] || 0;
      if (val <= 0) continue;
      const segW = (val / total) * barW;
      ctx.fillStyle = item.color;
      ctx.fillRect(cursorX, barY, Math.max(4, segW), barH);
      cursorX += segW;
    }
  }

  let lx = 18;
  for (const item of items) {
    const val = counts[item.key] || 0;
    const pct = total > 0 ? Math.round((val / total) * 100) : 0;
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, 68, 10, 10);
    ctx.fillStyle = '#334155';
    ctx.font = '10.5px Helvetica, Arial, sans-serif';
    ctx.fillText(`${item.label}: ${val} (${pct}%)`, lx + 14, 77);
    lx += 130;
  }

  return canvas.toDataURL('image/png');
}

async function loadLogo(logoSrc?: string): Promise<string | null> {
  const target = (logoSrc || '').trim() || '/assets/pi-agent-logo-3d.png';
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('logo'));
      img.src = target;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 256;
    c.height = img.naturalHeight || 256;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

function writeWrapped(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 4.4,
): number {
  const lines = doc.splitTextToSize(safePdfText(text), maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

export async function downloadSessionSummaryPdf(
  input: SessionSummaryPdfInput,
): Promise<{ filename: string; pageCount: number }> {
  const { session, allRoles, activeRole, logoSrc } = input;
  const now = Date.now();
  const logoData = await loadLogo(logoSrc);

  const messages = session.messages || [];
  const userMsgs = messages.filter((m) => m.role === 'user');
  const assistantMsgs = messages.filter((m) => m.role === 'assistant');

  const latencies = assistantMsgs
    .map((m) => m.latencyMs)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;

  const totalMemoriesUsed = assistantMsgs.reduce(
    (acc, m) => acc + Math.max(0, m.memoriesUsed || 0),
    0,
  );

  const sentimentCounts: Record<MessageSentiment, number> = {
    positivo: 0,
    analitico: 0,
    empatico: 0,
    urgente: 0,
    critico: 0,
    neutral: 0,
  };
  for (const m of messages) {
    const s = m.sentiment || (m.content ? detectMessageSentiment(m.content) : 'neutral');
    sentimentCounts[s] = (sentimentCounts[s] || 0) + 1;
  }

  const modelsUsed = Array.from(
    new Set(assistantMsgs.map((m) => m.modelUsed).filter(Boolean) as string[]),
  );

  const attachmentsList = messages.flatMap((m) => m.attachments || []);
  const participantRoleIds =
    Array.isArray(session.roleIds) && session.roleIds.length > 0
      ? session.roleIds
      : [session.roleId];
  const participantRoles = participantRoleIds
    .map((id) => allRoles.find((r) => r.id === id)?.title)
    .filter(Boolean) as string[];
  const rolesDisplay =
    participantRoles.length > 0 ? participantRoles.join(', ') : activeRole.title;

  // Extract key user objectives & key assistant takeaways
  const userKeyPoints = userMsgs
    .map((m) => truncateText(m.content, 165))
    .filter(Boolean)
    .slice(0, 8);

  const assistantKeyPoints: string[] = [];
  for (const m of assistantMsgs) {
    const sentences = extractKeySentences(m.content, 1);
    for (const s of sentences) {
      if (assistantKeyPoints.length < 10 && !assistantKeyPoints.includes(s)) {
        assistantKeyPoints.push(s);
      }
    }
  }

  const sentimentStripImg = renderSentimentStrip(sentimentCounts);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  let page = 1;

  const drawFooter = (p: number) => {
    doc.setDrawColor(226, 232, 240);
    doc.line(12, 285, 198, 285);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${PIAGENT_DISPLAY_VERSION} · Reporte Resumen de Sesion`,
      12,
      290,
    );
    doc.text(`Pag. ${p}`, 198, 290, { align: 'right' });
  };

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 52, 'F');
  doc.setFillColor(14, 165, 233);
  doc.rect(0, 52, 210, 2, 'F');

  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 14, 12, 20, 20);
    } catch {
      // ignore logo error
    }
  }

  doc.setTextColor(103, 232, 249);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(`${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  REPORTE EJECUTIVO`, logoData ? 40 : 14, 18);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(17.5);
  doc.text('RESUMEN DE PUNTOS CLAVE DE LA SESION', logoData ? 40 : 14, 28);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(truncateText(session.title || 'Sesion activa', 72), logoData ? 40 : 14, 36);

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(7.8);
  doc.text(
    safePdfText(
      `Exportado: ${formatDateTime(now)}  ·  Creada: ${formatDateTime(session.createdAt)}  ·  Roles: ${rolesDisplay}`,
    ),
    14,
    46,
  );

  // KPI Strip
  let y = 62;
  const kpis = [
    { label: 'MENSAJES TOTALES', value: String(messages.length), sub: `${userMsgs.length} tuyos · ${assistantMsgs.length} de Pi` },
    { label: 'MEMORIAS USADAS', value: String(totalMemoriesUsed), sub: 'Contexto aplicado' },
    { label: 'LATENCIA PROM.', value: avgLatencyMs ? `${avgLatencyMs} ms` : 'N/D', sub: modelsUsed[0] ? truncateText(modelsUsed[0], 20) : 'Auto' },
    { label: 'ADJUNTOS', value: String(attachmentsList.length), sub: `${participantRoleIds.length} rol(es) activos` },
  ];
  kpis.forEach((k, idx) => {
    const kx = 12 + idx * 47.2;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(kx, y, 44.2, 22, 2.2, 2.2, 'FD');
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.text(k.label, kx + 4, y + 6);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12.5);
    doc.text(k.value, kx + 4, y + 13.5);
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(truncateText(k.sub, 24), kx + 4, y + 18.8);
  });

  // Sentiment Strip Image
  y = 92;
  doc.addImage(sentimentStripImg, 'PNG', 12, y, 186, 21.8);
  y += 30;

  // Section 1: User Key Topics / Requests
  const drawHeading = (title: string, yy: number) => {
    doc.setFillColor(14, 165, 233);
    doc.rect(12, yy - 3.4, 2.8, 5.6, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(safePdfText(title), 17.5, yy + 0.8);
    return yy + 6.5;
  };

  y = drawHeading('1. Puntos y Solicitudes Clave del Usuario', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(30, 41, 59);
  if (userKeyPoints.length === 0) {
    doc.text('Aun no hay solicitudes registradas en esta sesion.', 14, y);
    y += 8;
  } else {
    for (const pt of userKeyPoints) {
      if (y > 266) {
        drawFooter(page);
        doc.addPage();
        page += 1;
        y = 20;
      }
      y = writeWrapped(doc, `• ${pt}`, 14, y, 182, 4.3) + 1.4;
    }
  }

  y += 5;
  if (y > 240) {
    drawFooter(page);
    doc.addPage();
    page += 1;
    y = 20;
  }

  // Section 2: Key Findings & Conclusions from PiAgent
  y = drawHeading('2. Conclusiones y Respuestas Clave de PiAgent', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(30, 41, 59);
  if (assistantKeyPoints.length === 0) {
    doc.text('Aun no hay respuestas del asistente en esta sesion.', 14, y);
    y += 8;
  } else {
    for (const pt of assistantKeyPoints) {
      if (y > 266) {
        drawFooter(page);
        doc.addPage();
        page += 1;
        y = 20;
      }
      y = writeWrapped(doc, `• ${pt}`, 14, y, 182, 4.3) + 1.6;
    }
  }

  // Section 3: Attachments & Models
  if (attachmentsList.length > 0 || modelsUsed.length > 0) {
    y += 5;
    if (y > 245) {
      drawFooter(page);
      doc.addPage();
      page += 1;
      y = 20;
    }
    y = drawHeading('3. Recursos, Archivos y Modelos Utilizados', y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    if (modelsUsed.length > 0) {
      y = writeWrapped(doc, `Modelos empleados: ${modelsUsed.join(', ')}`, 14, y, 182, 4.3) + 1.5;
    }
    for (const att of attachmentsList.slice(0, 12)) {
      const kb = Math.max(1, Math.round((att.sizeBytes || 0) / 1024));
      y =
        writeWrapped(
          doc,
          `• Archivo: ${att.name} (${(att.kind || 'doc').toUpperCase()}, ${kb} KB)`,
          14,
          y,
          182,
          4.2,
        ) + 0.8;
    }
  }

  // Section 4: Chronological Digest Table
  if (messages.length > 0) {
    y += 6;
    if (y > 230) {
      drawFooter(page);
      doc.addPage();
      page += 1;
      y = 20;
    }
    y = drawHeading('4. Linea de Tiempo Resumida de la Sesion', y);

    doc.setFillColor(15, 23, 42);
    doc.rect(12, y, 186, 7, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.text('Hora', 15, y + 4.8);
    doc.text('Participante', 38, y + 4.8);
    doc.text('Extracto', 76, y + 4.8);
    doc.text('Latencia', 195, y + 4.8, { align: 'right' });
    y += 7;

    messages.slice(0, 60).forEach((m, idx) => {
      if (y > 274) {
        drawFooter(page);
        doc.addPage();
        page += 1;
        y = 20;
      }
      if (idx % 2 === 0) {
        doc.setFillColor(248, 250, 252);
        doc.rect(12, y, 186, 6.8, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(12, y + 6.8, 198, y + 6.8);

      const timeStr = new Date(m.timestamp || now).toLocaleTimeString('es-ES', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const speaker =
        m.role === 'user' ? 'Usuario' : truncateText(m.roleTitle || activeRole.title, 20);

      doc.setTextColor(71, 85, 105);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      doc.text(timeStr, 15, y + 4.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text(speaker, 38, y + 4.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(truncateText(m.content, 64), 76, y + 4.5);
      doc.text(m.latencyMs ? `${m.latencyMs} ms` : '-', 195, y + 4.5, {
        align: 'right',
      });
      y += 6.8;
    });
  }

  drawFooter(page);

  const rawSlug = (session.title || 'sesion')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  const datePart = new Date(now).toISOString().slice(0, 10);
  const filename = `PiAgent-Resumen-Sesion-${rawSlug || 'activa'}-v${PIAGENT_VERSION}-${datePart}.pdf`;
  doc.save(filename);

  return { filename, pageCount: page };
}
