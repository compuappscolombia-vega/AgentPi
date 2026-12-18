import type { AuthenticatedCliSession } from './systemVaultAuth.ts';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m',
};

export function printCliSessionHeader(
  session: AuthenticatedCliSession,
  providerLabel: string,
  cwd: string,
): void {
  const configuredSecrets = session.secretsStatus.filter((s) => s.configured).length;
  console.log('');
  console.log(
    `${ANSI.cyan}${ANSI.bold}PiAgentCLI${ANSI.reset} ${ANSI.gray}· Agente autónomo conversacional${ANSI.reset}`,
  );
  console.log(
    `${ANSI.gray}Usuario:${ANSI.reset} ${session.profile.name} <${session.profile.email}>`,
  );
  console.log(
    `${ANSI.gray}Bóveda:${ANSI.reset}  AES-256-GCM (${configuredSecrets} credenciales activas · ${session.memories.length} memorias)`,
  );
  console.log(
    `${ANSI.gray}Motor:${ANSI.reset}   ${providerLabel} · ${ANSI.cyan}${session.activeRole.title}${ANSI.reset}`,
  );
  console.log(`${ANSI.gray}Carpeta:${ANSI.reset} ${cwd}`);
  console.log(
    `${ANSI.dim}Habla normalmente para programar, editar, crear, verificar o automatizar tareas. (Imágenes y videos deshabilitados en CLI; escribe "salir" cuando termines).${ANSI.reset}`,
  );
  console.log('');
}

export function printToolStep(label: string): void {
  console.log(`  ${ANSI.cyan}▸${ANSI.reset} ${ANSI.dim}${label}${ANSI.reset}`);
}

export function printAgentError(message: string): void {
  console.log(`\n${ANSI.red}✖ ${message}${ANSI.reset}\n`);
}

export function renderMarkdownToTerminal(markdown: string): string {
  const lines = (markdown || '').split(/\r?\n/);
  const out: string[] = [];
  let inCodeBlock = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        const lang = trimmed.slice(3).trim();
        out.push(
          `${ANSI.gray}┌── ${lang ? `${lang} ` : ''}${'─'.repeat(Math.max(12, 46 - lang.length))}${ANSI.reset}`,
        );
      } else {
        inCodeBlock = false;
        out.push(`${ANSI.gray}└${'─'.repeat(50)}${ANSI.reset}`);
      }
      continue;
    }

    if (inCodeBlock) {
      out.push(`${ANSI.gray}│${ANSI.reset} ${ANSI.green}${rawLine}${ANSI.reset}`);
      continue;
    }

    if (/^#{1,3}\s+/.test(rawLine)) {
      const heading = rawLine.replace(/^#{1,3}\s+/, '');
      out.push(`${ANSI.bold}${ANSI.cyan}${heading}${ANSI.reset}`);
      continue;
    }

    let line = rawLine;
    line = line.replace(/\*\*([^*]+)\*\*/g, `${ANSI.bold}$1${ANSI.reset}`);
    line = line.replace(/`([^`]+)`/g, `${ANSI.yellow}$1${ANSI.reset}`);
    out.push(line);
  }

  return out.join('\n');
}

export function printAssistantReply(text: string): void {
  console.log('');
  console.log(`${ANSI.magenta}${ANSI.bold}PiAgent ›${ANSI.reset}`);
  console.log(renderMarkdownToTerminal(text.trim()));
  console.log('');
}
