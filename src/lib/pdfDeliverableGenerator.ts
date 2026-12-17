import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION } from './appVersion';
import type { AgentRole, ConversationSession } from '../types/pi';

export interface MarkdownDeliverablePdfOptions {
  title: string;
  subtitle?: string;
  authorRole?: string;
  content: string;
  timestamp?: number;
  logoSrc?: string;
  filename?: string;
}

const DEFAULT_LOGO_PATH = '/assets/pi-agent-logo-3d.png';

async function loadLogoPngDataUrl(url?: string): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const target = (url || '').trim() || DEFAULT_LOGO_PATH;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Logo load failed'));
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

export function slugifyPdfFilename(raw: string, fallback = 'documento'): string {
  const cleaned = (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function stripInlineMarkdown(text: string): string {
  return (text || '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/~~([^~]+)~~/g, '$1');
}

function drawDeliverableHeaderFooter(
  doc: jsPDF,
  title: string,
  pageNumber: number,
  logoData: string | null,
) {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 14, 'F');

  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 10, 2.2, 9.5, 9.5);
    } catch {
      // fallback without image
    }
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  DOCUMENTACIÓN ENTREGABLE`,
    logoData ? 22 : 14,
    9,
  );

  const shortTitle =
    title.length > 42 ? `${title.slice(0, 39)}...` : title;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`${shortTitle}  |  Pág. ${pageNumber}`, 196, 9, { align: 'right' });

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION} · Documento generado autónomamente · CompuApps SecureDev - CEO Diego Monroy`,
    105,
    291,
    { align: 'center' },
  );
}

export async function buildMarkdownDeliverablePdfBlob(
  options: MarkdownDeliverablePdfOptions,
): Promise<{ blob: Blob; filename: string }> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoData = await loadLogoPngDataUrl(options.logoSrc);
  const issuedAt = options.timestamp ? new Date(options.timestamp) : new Date();
  const formattedDate = issuedAt.toLocaleString('es-ES', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  let pageNum = 1;
  drawDeliverableHeaderFooter(doc, options.title || 'Documentación Técnica', pageNum, logoData);

  // Executive Banner Card on Page 1
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(14, 19, 182, 26, 2.5, 2.5, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 19, 182, 26, 2.5, 2.5, 'S');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const titleLines = doc.splitTextToSize(options.title || 'Documentación generada por PiAgent', 172) as string[];
  doc.text(titleLines.slice(0, 2), 19, 26.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const metaParts = [
    options.authorRole ? `Rol emisor: ${options.authorRole}` : 'Sistema PiAgent',
    `Fecha: ${formattedDate}`,
    PIAGENT_DISPLAY_VERSION,
  ];
  if (options.subtitle) metaParts.push(options.subtitle);
  const metaLine = doc.splitTextToSize(metaParts.join('  ·  '), 172) as string[];
  doc.text(metaLine.slice(0, 2), 19, 37.5);

  let y = 52;
  const bottomLimit = 278;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      pageNum += 1;
      drawDeliverableHeaderFooter(doc, options.title || 'Documentación Técnica', pageNum, logoData);
      y = 22;
    }
  };

  const normalized = (options.content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let inFence = false;
  let fenceLang = '';
  let codeLines: string[] = [];

  const flushCodeBlock = () => {
    if (codeLines.length === 0) return;
    ensureSpace(14);
    const label = fenceLang ? `Código (${fenceLang})` : 'Bloque de código';
    doc.setFillColor(226, 232, 240);
    doc.rect(14, y, 182, 5.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text(label, 17, y + 3.9);
    y += 6.2;

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);

    for (const rawCodeLine of codeLines) {
      const wrapped = doc.splitTextToSize(rawCodeLine || ' ', 174) as string[];
      for (const wLine of wrapped) {
        ensureSpace(4.5);
        doc.setFillColor(248, 250, 252);
        doc.rect(14, y - 3.1, 182, 4.1, 'F');
        doc.text(wLine, 17, y);
        y += 4.0;
      }
    }
    y += 3.5;
    codeLines = [];
    fenceLang = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = (fenceMatch[2] || '').trim();
        codeLines = [];
      } else {
        inFence = false;
        flushCodeBlock();
      }
      continue;
    }

    if (inFence) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      y += 2.6;
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      ensureSpace(5);
      doc.setDrawColor(203, 213, 225);
      doc.line(14, y, 196, y);
      y += 4;
      continue;
    }

    // Markdown headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const cleanHeading = stripInlineMarkdown(hMatch[2]);
      const fontSize = level === 1 ? 13.5 : level === 2 ? 11.5 : 10.2;
      ensureSpace(10);
      y += level === 1 ? 2.5 : 1.5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fontSize);
      doc.setTextColor(15, 23, 42);
      const wrapped = doc.splitTextToSize(cleanHeading, 182) as string[];
      doc.text(wrapped, 14, y);
      y += wrapped.length * (fontSize * 0.42) + 1.5;
      if (level <= 2) {
        doc.setDrawColor(37, 99, 235);
        doc.setLineWidth(0.35);
        doc.line(14, y - 0.5, 196, y - 0.5);
        doc.setLineWidth(0.2);
        y += 2.5;
      }
      continue;
    }

    // Markdown table row
    if (/^\|.*\|$/.test(trimmed)) {
      if (/^\|[\s:|-]+\|$/.test(trimmed)) {
        continue; // separator row
      }
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => stripInlineMarkdown(c.trim()));
      const colCount = Math.max(1, cells.length);
      const colWidth = 182 / colCount;
      const wrappedCells = cells.map(
        (c) => doc.splitTextToSize(c || '-', Math.max(18, colWidth - 3)) as string[],
      );
      const maxLines = Math.max(...wrappedCells.map((wc) => wc.length), 1);
      const rowHeight = maxLines * 4.2 + 2.5;
      ensureSpace(rowHeight + 1);

      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y - 3.2, 182, rowHeight, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(30, 41, 59);
      wrappedCells.forEach((wc, idx) => {
        doc.text(wc, 15.5 + idx * colWidth, y);
      });
      y += rowHeight + 0.5;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const cleanQuote = stripInlineMarkdown(trimmed.replace(/^>+\s*/, ''));
      const wrapped = doc.splitTextToSize(cleanQuote, 173) as string[];
      ensureSpace(wrapped.length * 4.6 + 2);
      doc.setFillColor(241, 245, 249);
      doc.rect(14, y - 3.2, 182, wrapped.length * 4.5 + 2, 'F');
      doc.setFillColor(37, 99, 235);
      doc.rect(14, y - 3.2, 1.5, wrapped.length * 4.5 + 2, 'F');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9);
      doc.setTextColor(51, 65, 85);
      doc.text(wrapped, 18.5, y);
      y += wrapped.length * 4.5 + 2.5;
      continue;
    }

    // Bullet / numbered list
    const listMatch = trimmed.match(/^([-*+]|\d+[.)])\s+(.+)$/);
    if (listMatch) {
      const prefix = /^\d/.test(listMatch[1]) ? `${listMatch[1]} ` : '• ';
      const cleanBody = stripInlineMarkdown(listMatch[2]);
      const wrapped = doc.splitTextToSize(`${prefix}${cleanBody}`, 176) as string[];
      ensureSpace(wrapped.length * 4.6 + 1.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.3);
      doc.setTextColor(30, 41, 59);
      doc.text(wrapped, 17, y);
      y += wrapped.length * 4.6 + 1.4;
      continue;
    }

    // Standard paragraph
    const cleanText = stripInlineMarkdown(trimmed);
    const wrapped = doc.splitTextToSize(cleanText, 182) as string[];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    for (const wLine of wrapped) {
      ensureSpace(5.0);
      doc.text(wLine, 14, y);
      y += 4.7;
    }
    y += 1.4;
  }

  if (inFence && codeLines.length > 0) {
    flushCodeBlock();
  }

  const datePart = issuedAt.toISOString().slice(0, 10);
  const filename =
    options.filename ||
    `PiAgent_${slugifyPdfFilename(options.title, 'documento')}_${datePart}.pdf`;

  const blob = doc.output('blob');
  return { blob, filename };
}

export async function downloadMarkdownDeliverablePdf(
  options: MarkdownDeliverablePdfOptions,
): Promise<string> {
  const { blob, filename } = await buildMarkdownDeliverablePdfBlob(options);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}

export async function downloadConversationPdf(params: {
  session: ConversationSession;
  allRoles: AgentRole[];
  activeRole: AgentRole;
  logoSrc?: string;
}): Promise<string> {
  const { session, allRoles, activeRole, logoSrc } = params;
  const primaryRole = allRoles.find((r) => r.id === session.roleId) || activeRole;

  const lines: string[] = [];
  lines.push(`# ${session.title || 'Conversación PiAgent'}`);
  lines.push('');
  lines.push(`- **Rol principal:** ${primaryRole.title} (${primaryRole.domain})`);
  lines.push(`- **Total de mensajes:** ${session.messages.length}`);
  lines.push(`- **Creada:** ${new Date(session.createdAt).toLocaleString('es-ES')}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const msg of session.messages) {
    const speaker =
      msg.role === 'user'
        ? 'Usuario'
        : `PiAgent · ${msg.roleTitle || primaryRole.title}`;
    const timeLabel = new Date(msg.timestamp).toLocaleString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
    const meta = [timeLabel];
    if (msg.modelUsed) meta.push(msg.modelUsed);
    if (typeof msg.latencyMs === 'number') meta.push(`${msg.latencyMs} ms`);
    lines.push(`## ${speaker} (${meta.join(' · ')})`);
    if (msg.attachments && msg.attachments.length > 0) {
      lines.push(
        `Adjuntos: ${msg.attachments.map((a) => `${a.name} [${a.kind.toUpperCase()}]`).join(', ')}`,
      );
    }
    lines.push(msg.content || '(Sin contenido)');
    lines.push('');
  }

  return downloadMarkdownDeliverablePdf({
    title: session.title || 'Historial de Conversación',
    subtitle: `Sesión · ${primaryRole.title}`,
    authorRole: primaryRole.title,
    content: lines.join('\n'),
    timestamp: session.updatedAt || Date.now(),
    logoSrc,
    filename: `pi-${slugifyPdfFilename(session.title, 'conversacion')}-${new Date().toISOString().slice(0, 10)}.pdf`,
  });
}
