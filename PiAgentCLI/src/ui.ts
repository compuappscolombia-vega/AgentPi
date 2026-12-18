import { execFileSync } from 'node:child_process';
import readline from 'node:readline';
import type { AuthenticatedCliSession } from './vaultBridge.ts';

export const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  brightCyan: '\x1b[96m',
  blue: '\x1b[34m',
  brightBlue: '\x1b[94m',
  white: '\x1b[97m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m',
};

export const PI_ASCII_LOGO_LINES = [
  '                                                                   .',
  '                                                                 .=-=',
  '                          ..-----------------------::::::::::::-  --.',
  '                       -:::::::::::::::::::::::::::=======+++++==   .',
  '                     -====:::::::::::::::::::::::=======++++++*=+.  -',
  '                    =+=========++::::=+=======++=====*++++++**+=+.',
  '                   =++++++*#░░░+*=::=*+░░▒▒▒▒#=*====*+*░▒▒░░░░░▓#-',
  '                  =+++**#▒▓▒#%%++===++*█%****%++====%=▒▒++++++++:',
  '                  +*%*%▒░+.   -+*===++#█     +*=====%+█*',
  '                   =░▒▒+      =**===++▒▓    :+*==+*%**░-',
  '                     .        +*+===*+▒#    =***##░░*%+',
  '                             -**====%*▓+    *%#░░░░#**-',
  '                             *%****%%#█=   .%%░░░░░#%%-',
  '                            =%%%%%#%%▒█-   :%#░░░░░##▓:',
  '                           :#%%#####%█▓    =##░░░░░#░█=',
  '                          =░#####░##░█%    +░#░░░░░##█:     .:=:',
  '                        .*###░░░░░░%▓█:    +░░░░░░░#%█*    -%#░#░.',
  '                       =#░#░░░░░░░##█░     =#░#░░░░##%%=::+%#░##▓*',
  '                      *#░░░░░░░░░░%░▒:     .%░░#######%#%##%##%%*.',
  '                     .#░▒░░░░░░░░#%%=       :%░░#######%%##░#%=-.',
  '                      +#▒░░░░░░#%+:-         :%░░###########░%:',
  '                       :%░░░░░░░%:.            +#▒▒▒▒░▒▒▓▓█▓%:',
  '                        .:+*%%%+-                :+%#░░░#%=.',
  '         .++++=',
  '        .▓*:::░▒                                                        *#**#+',
  '        ▓*  :  ▒░         -:===:-::::      -:===:-     -:::--:===:-   .%█%  #▓::.',
  '       ▒%  %█= .▒#     -%%*=::==#░+=░░  -%#*=====*%*. :█*=*▒*=::=+*#=:▓*=:  :+=+▓:',
  '      ░#..*██▓:.-▓%   +▓+..=%░#*:.  %█ +▒+.-*#░#*-.*▓:=█: .-=%#%=. :▒██#*=..=*%%█:',
  '     #░--+██#░█:-:▓* -█=.-░█▓░░▓█+--%▓:█:.:░▓▓▓▓▓░- +▒+█=--%█▒░██#-.=█░▓█%--#█▒▒=',
  '    #░:=:+**++*=:==▓=.█:::▓▓    ▓%::%▒*▓-==*+++++**+*█%█=::▓+   █▒::+▓ +█*::##',
  '   %░=++#####░#░#=+=▓=░▒===%%**%*=+=%▒=█*==%▓████▓░██#+█=+=▒+   ▓▒=++▓ *█*==*▒:++',
  '  *░=*+▒█▓░░░░░░▓#++=▒=░▓#*++***%*++%▓ #█#*+++**++=#█ =█=*=▒+   ▓░=+=▓ =█▓++++*+░#',
  ' .▓▒▓▓▓█▓.      .▓▓▓▒██=▓▓███████*%+░▓  +▓██▓▒▒▒▒▓█▓* +█▒▓▒█:   ██▒▓▓▒  %██▓▒▒▒▒▒#',
  '  .*%%%*.        .*%%*░█**%####%***#█*    -+*###%+:   .*%%%=    =*%%*.   -+%##%*:',
  '                      -▓█▓▒░###░▒▓██*',
  '                        :*#░▒▒▒▒░%=.',
];

let logoPrinted = false;

export function configureConsoleUtf8(): void {
  if (process.platform === 'win32') {
    try {
      execFileSync('chcp.com', ['65001'], {
        stdio: ['ignore', 'ignore', 'ignore'],
        timeout: 1500,
      });
    } catch {
      // ignore if chcp.com unavailable
    }
    try {
      (process.stdout as { setDefaultEncoding?: (enc: BufferEncoding) => void }).setDefaultEncoding?.('utf8');
      (process.stderr as { setDefaultEncoding?: (enc: BufferEncoding) => void }).setDefaultEncoding?.('utf8');
    } catch {
      // ignore
    }
  }
}

export function printPiLogo(force = false): void {
  if (logoPrinted && !force) return;
  logoPrinted = true;

  const cols = process.stdout.columns || 100;
  console.log('');
  if (cols >= 78) {
    PI_ASCII_LOGO_LINES.forEach((line, idx) => {
      const color =
        idx < 9
          ? ANSI.brightCyan
          : idx < 23
            ? ANSI.cyan
            : idx < 30
              ? ANSI.brightBlue
              : ANSI.cyan;
      console.log(`${color}${line}${ANSI.reset}`);
    });
  } else {
    console.log(`${ANSI.brightCyan}${ANSI.bold}   ╔═══════════════════════════╗${ANSI.reset}`);
    console.log(`${ANSI.brightCyan}${ANSI.bold}   ║    π   Pi Agent CLI       ║${ANSI.reset}`);
    console.log(`${ANSI.brightCyan}${ANSI.bold}   ╚═══════════════════════════╝${ANSI.reset}`);
  }
  console.log('');
}

export async function pauseBeforeExit(message = 'Presiona Enter para cerrar...'): Promise<void> {
  if (!process.stdin.isTTY) return;
  try {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    await new Promise<void>((resolve) => {
      rl.question(`\n${ANSI.gray}${message}${ANSI.reset}`, () => {
        rl.close();
        resolve();
      });
    });
  } catch {
    // ignore
  }
}

export function createSpinner(initialText: string): {
  update: (text: string) => void;
  stop: () => void;
} {
  if (!process.stdout.isTTY) {
    return {
      update: () => {},
      stop: () => {},
    };
  }
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let idx = 0;
  let text = initialText;
  let stopped = false;

  const render = () => {
    if (stopped) return;
    const frame = frames[idx % frames.length];
    idx++;
    process.stdout.write(`\r\x1b[2K  ${ANSI.cyan}${frame}${ANSI.reset} ${ANSI.dim}${text}${ANSI.reset}`);
  };

  render();
  const timer = setInterval(render, 85);

  return {
    update: (next: string) => {
      text = next;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      process.stdout.write('\r\x1b[2K');
    },
  };
}

export function printCliSessionHeader(
  session: AuthenticatedCliSession,
  providerLabel: string,
  cwd: string,
): void {
  const configuredSecrets = session.secretsStatus.filter((s) => s.configured).length;
  console.log('');
  console.log(
    `${ANSI.cyan}${ANSI.bold}PiAgentCLI${ANSI.reset} ${ANSI.gray}· Agente autónomo de consola${ANSI.reset}`,
  );
  console.log(
    `${ANSI.gray}Usuario:${ANSI.reset} ${session.profile.name} <${session.profile.email}>`,
  );
  console.log(
    `${ANSI.gray}Bóveda:${ANSI.reset}  AES-256-GCM (${configuredSecrets} credenciales · ${session.memories.length} memorias)`,
  );
  console.log(
    `${ANSI.gray}Motor:${ANSI.reset}   ${providerLabel} · ${ANSI.cyan}${session.activeRole.title}${ANSI.reset}`,
  );
  console.log(`${ANSI.gray}Carpeta:${ANSI.reset} ${cwd}`);
  console.log(
    `${ANSI.dim}Conversa normalmente para crear webs, programar, editar, verificar o automatizar tareas. (Imágenes y videos deshabilitados en CLI; escribe "salir" al terminar).${ANSI.reset}`,
  );
  console.log('');
}

export function printToolStep(label: string): void {
  console.log(`  ${ANSI.cyan}▸${ANSI.reset} ${ANSI.dim}${label}${ANSI.reset}`);
}

export function printAgentError(message: string): void {
  console.error(`\n${ANSI.red}✖ ${message}${ANSI.reset}\n`);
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
