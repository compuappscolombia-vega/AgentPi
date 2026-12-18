import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {
  getScopedVaultSecret,
  getVaultSummary,
  initPcVault,
  listVaultSecretsStatus,
  normalizeAuthenticatedUserScope,
  readLocalAccountsState,
  readLocalWorkspaceSnapshot,
  resolvePiAgentDataDir,
  writeLocalWorkspaceSnapshot,
  type StoredLocalAccountSummary,
  type VaultSecretStatus,
} from '../server/pcVault.ts';
import { DEFAULT_CONFIG, DEFAULT_ROLES } from '../src/data/presetRoles.ts';
import { mergeConfigPreservingApis } from '../src/lib/connectorIsolation.ts';
import type {
  AgentRole,
  MemoryItem,
  PiControlConfig,
  PiLocalSnapshot,
} from '../src/types/pi.ts';

const TRACKED_SECRET_NAMES = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ONEAI_API_KEY',
  'ONEAIAPIKEY_API_KEY',
  'OLLAMA_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
  'WEBSERVICE_API_KEY',
  'CORPORATE_PROXY_URL',
  'PROXY_AUTH_TOKEN',
  'MCP_API_KEY',
];

export interface InstalledExeCheckResult {
  ok: boolean;
  dataDir: string;
  exePath: string | null;
  hasWorkspaceFile: boolean;
  hasVaultFile: boolean;
  accounts: StoredLocalAccountSummary[];
  activeProfileId: string | null;
  errorTitle?: string;
  errorDetail?: string;
}

export interface AuthenticatedCliSession {
  profile: StoredLocalAccountSummary['profile'];
  userScope: string;
  dataDir: string;
  exePath: string | null;
  config: PiControlConfig;
  roles: AgentRole[];
  activeRole: AgentRole;
  memories: MemoryItem[];
  snapshot: PiLocalSnapshot | null;
  secretsStatus: VaultSecretStatus[];
  getSecret: (envName: string) => string;
  saveMemoryToVault: (content: string, category?: MemoryItem['category']) => boolean;
  updateActiveRoleInSession: (role: AgentRole) => void;
}

function findInstalledPiAgentExe(): string | null {
  const envExe = (process.env.PIAGENT_EXE_PATH || '').trim();
  if (envExe && fs.existsSync(envExe)) {
    return envExe;
  }

  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 =
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    const candidates = [
      path.join(localAppData, 'Programs', 'PiAgent', 'PiAgent.exe'),
      path.join(localAppData, 'Programs', 'piagent', 'PiAgent.exe'),
      path.join(programFiles, 'PiAgent', 'PiAgent.exe'),
      path.join(programFilesX86, 'PiAgent', 'PiAgent.exe'),
      path.join(path.dirname(process.execPath), 'PiAgent.exe'),
      path.resolve(process.cwd(), 'release', 'win-unpacked', 'PiAgent.exe'),
    ];

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore inaccessible candidate
      }
    }

    // Query Windows Uninstall registry keys as fallback for custom install directories
    const regKeys = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ];
    for (const key of regKeys) {
      try {
        const out = execFileSync(
          'reg',
          ['query', key, '/s', '/f', 'PiAgent', '/d'],
          { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] },
        );
        const match = out.match(/InstallLocation\s+REG_SZ\s+([^\r\n]+)/i);
        if (match?.[1]) {
          const exeCandidate = path.join(match[1].trim(), 'PiAgent.exe');
          if (fs.existsSync(exeCandidate)) {
            return exeCandidate;
          }
        }
      } catch {
        // ignore registry miss
      }
    }

    return null;
  }

  if (process.platform === 'darwin') {
    const macCandidates = [
      '/Applications/PiAgent.app/Contents/MacOS/PiAgent',
      path.join(os.homedir(), 'Applications', 'PiAgent.app', 'Contents', 'MacOS', 'PiAgent'),
    ];
    for (const c of macCandidates) {
      if (fs.existsSync(c)) return c;
    }
  }

  return null;
}

function tryUnwrapMasterKeyFromInstalledExe(
  exePath: string | null,
  dataDir: string,
): boolean {
  if ((process.env.PIAGENT_VAULT_MASTER_KEY || '').trim()) {
    return true;
  }

  const keyFile = path.join(dataDir, 'vault.key');
  const masterBin = path.join(dataDir, 'vault.master.bin');
  if (fs.existsSync(keyFile) || !fs.existsSync(masterBin)) {
    return false;
  }

  const trySpawnBridge = (command: string, args: string[]): boolean => {
    try {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const result = spawnSync(command, args, {
        env: {
          ...env,
          PIAGENT_CLI_VAULT_BRIDGE: '1',
          PIAGENT_DATA_DIR: dataDir,
        },
        encoding: 'utf8',
        timeout: 12000,
        windowsHide: true,
      });
      const stdout = String(result.stdout || '');
      const match = stdout.match(
        /__PI_BRIDGE_START__([\s\S]*?)__PI_BRIDGE_END__/,
      );
      if (!match?.[1]) return false;
      const parsed = JSON.parse(match[1]) as {
        ok?: boolean;
        masterKeyB64?: string;
      };
      if (parsed.ok && parsed.masterKeyB64) {
        process.env.PIAGENT_VAULT_MASTER_KEY = parsed.masterKeyB64.trim();
        return true;
      }
    } catch {
      // ignore bridge failure
    }
    return false;
  };

  if (exePath && trySpawnBridge(exePath, ['--pi-cli-vault-bridge'])) {
    return true;
  }

  // Fallback for local electron dev environment if installed exe wasn't used
  const localElectronExe = path.resolve(
    process.cwd(),
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron.cmd' : 'electron',
  );
  const localMainCjs = path.resolve(process.cwd(), 'electron', 'main.cjs');
  if (fs.existsSync(localElectronExe) && fs.existsSync(localMainCjs)) {
    return trySpawnBridge(localElectronExe, [localMainCjs, '--pi-cli-vault-bridge']);
  }

  return false;
}

export function inspectInstalledPiAgentSystem(): InstalledExeCheckResult {
  const dataDir = resolvePiAgentDataDir();
  const exePath = findInstalledPiAgentExe();
  const workspaceFile = path.join(dataDir, 'workspace.json');
  const secretsFile = path.join(dataDir, 'secrets.vault.enc');
  const masterBin = path.join(dataDir, 'vault.master.bin');
  const keyFile = path.join(dataDir, 'vault.key');

  const hasWorkspaceFile = fs.existsSync(workspaceFile);
  const hasVaultFile =
    fs.existsSync(secretsFile) ||
    fs.existsSync(masterBin) ||
    fs.existsSync(keyFile);

  const accountsState = readLocalAccountsState();
  const accounts = accountsState.accounts || [];

  const runningInWinRequireExe =
    process.platform === 'win32' && process.env.PIAGENT_CLI_SKIP_EXE_CHECK !== '1';

  if (runningInWinRequireExe && !exePath && !hasWorkspaceFile) {
    return {
      ok: false,
      dataDir,
      exePath: null,
      hasWorkspaceFile,
      hasVaultFile,
      accounts,
      activeProfileId: accountsState.activeProfileId,
      errorTitle: 'PiAgent (.exe) no está instalado en este equipo.',
      errorDetail:
        `No se encontró PiAgent.exe ni la bóveda del sistema en "${dataDir}". ` +
        'Para usar PiAgentCLI primero instala y abre PiAgent (.exe), inicia sesión y guarda tus llaves en la Bóveda del Sistema.',
    };
  }

  if (runningInWinRequireExe && !exePath) {
    return {
      ok: false,
      dataDir,
      exePath: null,
      hasWorkspaceFile,
      hasVaultFile,
      accounts,
      activeProfileId: accountsState.activeProfileId,
      errorTitle: 'Se requiere la versión instalada (.exe) de PiAgent.',
      errorDetail:
        `No se detectó PiAgent.exe instalado en el sistema (se buscó en Programas y Registro de Windows). ` +
        'Instala PiAgent Setup.exe para habilitar PiAgentCLI con la bóveda del sistema.',
    };
  }

  if (!hasWorkspaceFile || accounts.length === 0) {
    return {
      ok: false,
      dataDir,
      exePath,
      hasWorkspaceFile,
      hasVaultFile,
      accounts,
      activeProfileId: accountsState.activeProfileId,
      errorTitle: 'Bóveda del sistema de PiAgent no inicializada.',
      errorDetail:
        `Se verificó la carpeta del sistema "${dataDir}", pero aún no hay cuentas creadas. ` +
        'Abre PiAgent (.exe), crea o inicia sesión con tu cuenta y configura al menos una llave o modelo antes de usar PiAgentCLI.',
    };
  }

  return {
    ok: true,
    dataDir,
    exePath,
    hasWorkspaceFile,
    hasVaultFile,
    accounts,
    activeProfileId: accountsState.activeProfileId,
  };
}

function verifyPasswordPbkdf2(
  password: string,
  saltB64: string,
  expectedHashB64: string,
): boolean {
  if (!saltB64 || !expectedHashB64) return false;
  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(expectedHashB64, 'base64');
    if (salt.length === 0 || expected.length === 0) return false;
    const derived = crypto.pbkdf2Sync(password, salt, 150000, 32, 'sha256');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function promptLine(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function promptPassword(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return (await promptLine(question)).trim();
  }

  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();

    let value = '';
    const onData = (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(wasRaw);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(wasRaw);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          process.exit(0);
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
          continue;
        }
        if (ch >= ' ') {
          value += ch;
          process.stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

export async function authenticateWithSystemVault(options?: {
  email?: string;
}): Promise<AuthenticatedCliSession> {
  const sys = inspectInstalledPiAgentSystem();
  if (!sys.ok) {
    console.error(`\n\x1b[31m✖ ${sys.errorTitle}\x1b[0m`);
    console.error(`\x1b[37m${sys.errorDetail}\x1b[0m\n`);
    process.exit(1);
  }

  // Unlock DPAPI vault.master.bin if present and vault.key isn't used
  tryUnwrapMasterKeyFromInstalledExe(sys.exePath, sys.dataDir);
  initPcVault();

  const accounts = sys.accounts;
  const defaultAccount =
    accounts.find((a) => a.profile.id === sys.activeProfileId) || accounts[0];

  console.log('\x1b[36m┌────────────────────────────────────────────────────────────┐\x1b[0m');
  console.log('\x1b[36m│\x1b[0m \x1b[1mPiAgentCLI · Acceso con Bóveda del Sistema (.exe)\x1b[0m          \x1b[36m│\x1b[0m');
  console.log('\x1b[36m└────────────────────────────────────────────────────────────┘\x1b[0m');
  console.log(`\x1b[90mBóveda detectada:\x1b[0m ${sys.dataDir}`);
  if (sys.exePath) {
    console.log(`\x1b[90mInstalación .exe:\x1b[0m ${sys.exePath}`);
  }
  console.log('\n\x1b[1mCuentas registradas en PiAgent:\x1b[0m');
  accounts.forEach((acc, idx) => {
    const marker = acc.profile.id === defaultAccount.profile.id ? ' (última activa)' : '';
    const sourceTag = acc.salt && acc.passwordHash ? 'Local' : 'Cloud/Google';
    console.log(
      `  \x1b[36m${idx + 1}.\x1b[0m ${acc.profile.name} \x1b[90m<${acc.profile.email}> · ${sourceTag}${marker}\x1b[0m`,
    );
  });
  console.log('');

  let chosenAccount: StoredLocalAccountSummary | undefined;
  const preselectedEmail = (options?.email || process.env.PIAGENT_CLI_EMAIL || '').trim().toLowerCase();

  if (preselectedEmail) {
    chosenAccount = accounts.find(
      (a) => a.profile.email.toLowerCase() === preselectedEmail,
    );
  }

  for (let attempt = 0; attempt < 4 && !chosenAccount; attempt++) {
    const defaultHint = defaultAccount ? ` [${defaultAccount.profile.email}]` : '';
    const rawInput = (
      await promptLine(`Correo o número de cuenta${defaultHint}: `)
    ).trim();

    if (!rawInput && defaultAccount) {
      chosenAccount = defaultAccount;
      break;
    }

    const num = Number(rawInput);
    if (Number.isInteger(num) && num >= 1 && num <= accounts.length) {
      chosenAccount = accounts[num - 1];
      break;
    }

    const byEmail = accounts.find(
      (a) => a.profile.email.toLowerCase() === rawInput.toLowerCase(),
    );
    if (byEmail) {
      chosenAccount = byEmail;
      break;
    }
    console.log('\x1b[33mNo encontré esa cuenta en la bóveda local. Intenta de nuevo.\x1b[0m');
  }

  if (!chosenAccount) {
    console.error('\x1b[31mNo se seleccionó una cuenta válida.\x1b[0m');
    process.exit(1);
  }

  // Authenticate password if local account has PBKDF2 credentials
  if (chosenAccount.salt && chosenAccount.passwordHash) {
    const envPass = process.env.PIAGENT_CLI_PASSWORD;
    let verified = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate =
        attempt === 0 && typeof envPass === 'string' && envPass.length > 0
          ? envPass
          : await promptPassword(`Contraseña de ${chosenAccount.profile.email}: `);
      if (verifyPasswordPbkdf2(candidate, chosenAccount.salt, chosenAccount.passwordHash)) {
        verified = true;
        break;
      }
      console.log('\x1b[31mContraseña incorrecta.\x1b[0m');
    }
    if (!verified) {
      console.error('\x1b[31mAutenticación fallida. Acceso denegado a la bóveda.\x1b[0m');
      process.exit(1);
    }
  } else {
    // Cloud/Google profile cached in workspace.json without local password hash:
    // require confirming exact email to unlock the local vault scope.
    const confirmEmail = (
      await promptLine(
        `Perfil Google Cloud detectado. Confirma tu correo (${chosenAccount.profile.email}) para abrir tu bóveda: `,
      )
    )
      .trim()
      .toLowerCase();
    if (confirmEmail !== chosenAccount.profile.email.toLowerCase()) {
      console.error('\x1b[31mConfirmación de correo incorrecta.\x1b[0m');
      process.exit(1);
    }
  }

  const userScope = normalizeAuthenticatedUserScope(chosenAccount.profile.id);
  if (!userScope) {
    console.error('\x1b[31mIdentificador de perfil inválido en la bóveda.\x1b[0m');
    process.exit(1);
  }

  const workspaceData = readLocalWorkspaceSnapshot(userScope);
  const snapshot =
    workspaceData.snapshot && typeof workspaceData.snapshot === 'object'
      ? (workspaceData.snapshot as PiLocalSnapshot)
      : null;

  const config = mergeConfigPreservingApis(
    DEFAULT_CONFIG,
    snapshot?.config,
  );
  const roles =
    Array.isArray(snapshot?.roles) && snapshot.roles.length > 0
      ? snapshot.roles
      : DEFAULT_ROLES;
  let activeRole =
    roles.find((r) => r.id === snapshot?.activeRoleId) || roles[0];
  const memories: MemoryItem[] = Array.isArray(snapshot?.memories)
    ? [...snapshot.memories]
    : [];

  // Re-initialize vault summary & inspect configured secrets for this user
  const summary = getVaultSummary(userScope);
  const secretsStatus = listVaultSecretsStatus(TRACKED_SECRET_NAMES, userScope);

  if (
    summary.secretCount === 0 &&
    fs.existsSync(path.join(sys.dataDir, 'secrets.vault.enc')) &&
    !process.env.PIAGENT_VAULT_MASTER_KEY &&
    !fs.existsSync(path.join(sys.dataDir, 'vault.key'))
  ) {
    console.log(
      '\x1b[33mAviso: secrets.vault.enc usa cifrado DPAPI de Windows y PiAgent.exe no pudo desbloquearlo sin sesión de escritorio.\x1b[0m',
    );
  }

  const getSecret = (envName: string): string => {
    const clean = (envName || '').trim().toUpperCase();
    if (!clean || clean === 'NONE') return '';
    return getScopedVaultSecret(userScope, clean);
  };

  const saveMemoryToVault = (
    content: string,
    category: MemoryItem['category'] = 'conocimiento',
  ): boolean => {
    const clean = content.trim();
    if (!clean) return false;
    const now = Date.now();
    const item: MemoryItem = {
      id: `mem_cli_${now}_${Math.random().toString(36).slice(2, 6)}`,
      content: clean.slice(0, 500),
      category,
      importance: 4,
      pinned: false,
      sourceRole: activeRole.title,
      origin: 'auto',
      reinforcements: 1,
      createdAt: now,
      lastUsedAt: now,
    };
    memories.unshift(item);

    if (snapshot) {
      const updatedSnapshot: PiLocalSnapshot = {
        ...snapshot,
        exportedAt: now,
        memories: memories.slice(0, 300),
      };
      const res = writeLocalWorkspaceSnapshot(userScope, updatedSnapshot);
      return res.ok;
    }
    return false;
  };

  const session: AuthenticatedCliSession = {
    profile: chosenAccount.profile,
    userScope,
    dataDir: sys.dataDir,
    exePath: sys.exePath,
    config,
    roles,
    activeRole,
    memories,
    snapshot,
    secretsStatus,
    getSecret,
    saveMemoryToVault,
    updateActiveRoleInSession: (role: AgentRole) => {
      activeRole = role;
      session.activeRole = role;
    },
  };

  return session;
}
