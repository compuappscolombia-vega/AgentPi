import type { AgentRole, ConversationSession } from '../types/pi';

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

function escapeMdInline(text: string): string {
  return (text || '').replace(/\r?\n+/g, ' ').trim();
}

export function buildConversationMarkdown(
  session: ConversationSession,
  allRoles: AgentRole[],
  activeRole: AgentRole,
): string {
  const sessionRoleIds =
    Array.isArray(session.roleIds) && session.roleIds.length > 0
      ? session.roleIds
      : [session.roleId];

  const participantRoles = sessionRoleIds
    .map((id) => allRoles.find((r) => r.id === id))
    .filter((r): r is AgentRole => Boolean(r));

  const primaryRole =
    allRoles.find((r) => r.id === session.roleId) || activeRole;

  const lines: string[] = [];

  lines.push(`# ${escapeMdInline(session.title || 'Conversación de Pi')}`);
  lines.push('');
  lines.push(`> Exportado el ${formatDateTime(Date.now())}`);
  lines.push('');

  lines.push('## Metadata de la sesión y del rol');
  lines.push('');
  lines.push(`- **ID de sesión:** \`${session.id}\``);
  lines.push(`- **Creada:** ${formatDateTime(session.createdAt)}`);
  lines.push(`- **Última actualización:** ${formatDateTime(session.updatedAt)}`);
  lines.push(`- **Total de mensajes:** ${session.messages.length}`);
  lines.push(`- **Rol principal:** ${escapeMdInline(primaryRole.title)} (\`${primaryRole.id}\`)`);
  lines.push(`- **Dominio del rol:** ${escapeMdInline(primaryRole.domain)}`);
  lines.push(`- **Tono configurado:** ${escapeMdInline(primaryRole.tone)}`);
  lines.push(`- **Instrucciones del rol:** ${escapeMdInline(primaryRole.instructions)}`);

  if (participantRoles.length > 1) {
    lines.push('');
    lines.push('### Roles independientes en la sesión');
    lines.push('');
    for (const r of participantRoles) {
      lines.push(
        `- **${escapeMdInline(r.title)}** (${escapeMdInline(r.domain)}) — *Tono:* ${escapeMdInline(r.tone)}`,
      );
    }
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## Historial de mensajes');
  lines.push('');

  if (session.messages.length === 0) {
    lines.push('*Esta conversación aún no contiene mensajes.*');
    lines.push('');
  } else {
    for (const msg of session.messages) {
      const speaker =
        msg.role === 'user'
          ? 'Tú'
          : `Pi · ${escapeMdInline(msg.roleTitle || primaryRole.title)}`;

      const metaParts: string[] = [formatDateTime(msg.timestamp)];
      if (msg.role === 'user' && msg.roleTitle) {
        metaParts.push(`Rol destino: ${escapeMdInline(msg.roleTitle)}`);
      }
      if (msg.inputMode) {
        metaParts.push(`Entrada: ${msg.inputMode === 'voice' ? 'Voz' : 'Texto'}`);
      }
      if (msg.sentiment) {
        metaParts.push(`Tono detectado: ${msg.sentiment}`);
      }
      if (msg.modelUsed) {
        metaParts.push(`Modelo: \`${msg.modelUsed}\``);
      }
      if (typeof msg.latencyMs === 'number') {
        metaParts.push(`Latencia: ${msg.latencyMs} ms`);
      }
      if (typeof msg.memoriesUsed === 'number' && msg.memoriesUsed > 0) {
        metaParts.push(`Recuerdos usados: ${msg.memoriesUsed}`);
      }

      lines.push(`### ${speaker}`);
      lines.push(`*${metaParts.join(' · ')}*`);
      lines.push('');

      if (msg.attachments && msg.attachments.length > 0) {
        lines.push('**Archivos adjuntos:**');
        for (const att of msg.attachments) {
          const kb = Math.max(1, Math.round(att.sizeBytes / 1024));
          const detail = att.previewMeta ? ` · ${att.previewMeta}` : '';
          lines.push(`- \`${att.name}\` (${att.kind.toUpperCase()}, ${kb} KB${detail})`);
        }
        lines.push('');
      }

      lines.push((msg.content || '').trim() || '*(Sin texto)*');
      lines.push('');
    }
  }

  return lines.join('\n');
}

export function downloadConversationMarkdown(
  session: ConversationSession,
  allRoles: AgentRole[],
  activeRole: AgentRole,
): string {
  const markdown = buildConversationMarkdown(session, allRoles, activeRole);
  const rawSlug = (session.title || 'conversacion')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const datePart = new Date().toISOString().slice(0, 10);
  const filename = `pi-${rawSlug || 'conversacion'}-${datePart}.md`;

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}
