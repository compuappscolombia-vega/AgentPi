import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { GoogleGenAI } from '@google/genai';
import JSZip from 'jszip';
import { getScopedVaultSecret, resolvePiAgentDataDir } from './pcVault.ts';
import { appendSilentAuditorEvent } from './silentAuditor.ts';

export type RepoSecurityVerdict = 'SAFE' | 'WARNING' | 'BLOCKED';

export interface SecurityFinding {
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  ruleId: string;
  title: string;
  file: string;
  line: number;
  snippet: string;
}

export interface BrokenFileIssue {
  file: string;
  kind: 'json_syntax' | 'js_syntax' | 'missing_entry' | 'empty_config';
  detail: string;
}

const GITHUB_URL_REGEX =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})(?:\.git)?\/?$/i;

const SCAN_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
]);

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.json',
  '.py',
  '.sh',
  '.bash',
  '.ps1',
  '.bat',
  '.cmd',
  '.yml',
  '.yaml',
  '.toml',
  '.env',
  '.md',
  '.html',
  '.php',
  '.rb',
]);

const EXPLOIT_RULES: Array<{
  id: string;
  severity: SecurityFinding['severity'];
  title: string;
  regex: RegExp;
}> = [
  {
    id: 'REV_SHELL_BASH',
    severity: 'CRITICAL',
    title: 'Posible reverse shell interactiva (/dev/tcp o nc -e)',
    regex: /(\/dev\/tcp\/\d+\.\d+\.\d+\.\d+|\bnc(?:at)?\b[^\n]{0,40}\s-e\s+(?:\/bin\/)?(?:sh|bash)|mkfifo\s+\/tmp\/f)/i,
  },
  {
    id: 'REV_SHELL_PY',
    severity: 'CRITICAL',
    title: 'Posible reverse shell en Python (pty.spawn / socket connect)',
    regex: /socket\.connect\([^\n]{0,80}\)[\s\S]{0,120}(?:subprocess|os\.dup2|pty\.spawn)/i,
  },
  {
    id: 'PIPE_TO_SHELL',
    severity: 'CRITICAL',
    title: 'Descarga y ejecución remota directa (curl/wget | sh/bash/pwsh)',
    regex: /(?:curl|wget)\s+[^\n|]{4,}\s*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i,
  },
  {
    id: 'CRYPTO_MINER',
    severity: 'CRITICAL',
    title: 'Referencia a minero de criptomonedas (xmrig / stratum+tcp)',
    regex: /(xmrig|stratum\+tcp:\/\/|coinhive|cryptonight|minerd\b)/i,
  },
  {
    id: 'CREDENTIAL_THEFT',
    severity: 'HIGH',
    title: 'Acceso sospechoso a credenciales SSH / navegador / llavero',
    regex: /(\.ssh\/id_rsa|\.aws\/credentials|Login Data|Cookies\.sqlite|keychain|wallet\.dat)/i,
  },
  {
    id: 'OBFUSCATED_EVAL',
    severity: 'HIGH',
    title: 'Ejecución ofuscada con eval/Function + Base64',
    regex: /\b(?:eval|new\s+Function)\s*\(\s*(?:atob|Buffer\.from|decodeURIComponent)\s*\(/i,
  },
  {
    id: 'DESTRUCTIVE_RM',
    severity: 'CRITICAL',
    title: 'Comando destructivo del sistema (rm -rf / o format)',
    regex: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME)\b(?:\s|$|;|&)/i,
  },
  {
    id: 'DISCORD_WEBHOOK_EXFIL',
    severity: 'HIGH',
    title: 'Posible exfiltración vía webhook de Discord o Telegram bot hardcoded',
    regex: /(discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}|api\.telegram\.org\/bot\d{6,}:[A-Za-z0-9_-]{20,})/i,
  },
  {
    id: 'POWERSHELL_ENCODED',
    severity: 'HIGH',
    title: 'PowerShell codificado en Base64 (-EncodedCommand)',
    regex: /powershell(?:\.exe)?\s+[^\n]{0,60}(?:-enc|-encodedcommand)\s+[A-Za-z0-9+/=]{20,}/i,
  },
  {
    id: 'CHILD_EXEC_DYNAMIC',
    severity: 'MEDIUM',
    title: 'Invocación dinámica de shell (child_process.exec / os.system)',
    regex: /\b(?:child_process\.exec\s*\(|os\.system\s*\(|subprocess\.(?:call|Popen)\s*\([^\n]*shell\s*=\s*True)/i,
  },
  {
    id: 'DOTENV_EXFIL',
    severity: 'HIGH',
    title: 'Lectura de archivo .env combinada con envío de red',
    regex: /readFile(?:Sync)?\([^)]*\.env[^)]*\)[\s\S]{0,200}(?:fetch|axios|http\.request|webhook)/i,
  },
];

function resolveCliProjectsRoot(): string {
  const dir = path.join(resolvePiAgentDataDir(), 'cli-projects');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function resolveConfinedWorkspace(workspaceId: string): string | null {
  const cleanId = workspaceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 72);
  if (!cleanId) return null;
  const root = path.resolve(resolveCliProjectsRoot());
  const target = path.resolve(root, cleanId);
  if (!target.startsWith(root + path.sep)) return null;
  return target;
}

export function parseSafeGitHubUrl(rawUrl: string): {
  owner: string;
  repo: string;
  canonicalUrl: string;
  slug: string;
} | null {
  const trimmed = String(rawUrl || '').trim();
  const m = GITHUB_URL_REGEX.exec(trimmed);
  if (!m) return null;
  const owner = m[1].replace(/\.+$/, '');
  const repo = m[2].replace(/\.git$/i, '').replace(/\.+$/, '');
  if (
    !owner ||
    !repo ||
    owner.includes('..') ||
    repo.includes('..') ||
    owner.startsWith('-') ||
    repo.startsWith('-')
  ) {
    return null;
  }
  const canonicalUrl = `https://github.com/${owner}/${repo}`;
  const slug = `gh-${owner}-${repo}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 60);
  return { owner, repo, canonicalUrl, slug };
}

function runCommandAsync(
  command: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv },
): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const MAX_BYTES = 24 * 1024;
    let outBuf = Buffer.alloc(0);
    let errBuf = Buffer.alloc(0);
    let settled = false;
    let timedOut = false;
    let killTimer: NodeJS.Timeout | null = null;

    const append = (cur: Buffer, chunk: Buffer) => {
      const next = Buffer.concat([cur, chunk]);
      return next.length > MAX_BYTES ? next.subarray(next.length - MAX_BYTES) : next;
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: {
          ...process.env,
          ...options.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: '',
        },
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        ok: false,
        code: null,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        timedOut: false,
      });
      return;
    }

    const cancelKill = () => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
    };

    const finish = (code: number | null, errText?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      resolve({
        ok: !timedOut && code === 0,
        code,
        stdout: outBuf.toString('utf8'),
        stderr: (errText ? `${errText}\n` : '') + errBuf.toString('utf8'),
        timedOut,
      });
    };

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500);
      killTimer.unref?.();
    }, options.timeoutMs ?? 25000);

    child.stdout?.on('data', (c: Buffer) => {
      outBuf = append(outBuf, c);
    });
    child.stderr?.on('data', (c: Buffer) => {
      errBuf = append(errBuf, c);
    });
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.on('error', (err) => {
      cancelKill();
      finish(null, err.message);
    });
    child.on('close', (code) => {
      cancelKill();
      finish(code);
    });
  });
}

function walkWorkspaceFiles(dir: string, root: string, out: string[], cap = 350): void {
  if (out.length >= cap) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (out.length >= cap) break;
    if (SCAN_SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkWorkspaceFiles(full, root, out, cap);
    } else if (ent.isFile()) {
      const rel = path.relative(root, full).replace(/\\/g, '/');
      out.push(rel);
    }
  }
}

export function scanDirectoryForExploitsAndIssues(targetDir: string): {
  verdict: RepoSecurityVerdict;
  filesScanned: number;
  fileTree: string[];
  findings: SecurityFinding[];
  brokenIssues: BrokenFileIssue[];
  stackTags: string[];
} {
  const fileTree: string[] = [];
  walkWorkspaceFiles(targetDir, targetDir, fileTree, 350);

  const findings: SecurityFinding[] = [];
  const brokenIssues: BrokenFileIssue[] = [];
  const stackSet = new Set<string>();
  let filesScanned = 0;

  for (const rel of fileTree) {
    const ext = path.extname(rel).toLowerCase();
    const base = path.basename(rel).toLowerCase();
    if (base === 'package.json') stackSet.add('Node.js');
    if (base === 'tsconfig.json') stackSet.add('TypeScript');
    if (base === 'requirements.txt' || base === 'pyproject.toml') stackSet.add('Python');
    if (base === 'dockerfile') stackSet.add('Docker');
    if (ext === '.tsx' || ext === '.jsx') stackSet.add('React');
    if (ext === '.py') stackSet.add('Python');

    const fullPath = path.resolve(targetDir, rel);
    if (!fullPath.startsWith(path.resolve(targetDir) + path.sep)) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 512 * 1024) continue;
    if (!TEXT_EXTENSIONS.has(ext) && base !== 'makefile' && base !== 'dockerfile') continue;

    let content: string;
    try {
      content = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }
    filesScanned += 1;

    // 1. Static exploit scan
    const lines = content.split(/\r?\n/);
    for (const rule of EXPLOIT_RULES) {
      if (rule.regex.test(content)) {
        const lineIdx = lines.findIndex((ln) => rule.regex.test(ln));
        findings.push({
          severity: rule.severity,
          ruleId: rule.id,
          title: rule.title,
          file: rel,
          line: lineIdx >= 0 ? lineIdx + 1 : 1,
          snippet: (lineIdx >= 0 ? lines[lineIdx] : content).trim().slice(0, 140),
        });
      }
    }

    // Check suspicious npm lifecycle hooks in package.json
    if (base === 'package.json') {
      try {
        const pkg = JSON.parse(content) as { scripts?: Record<string, string> };
        const scripts = pkg.scripts || {};
        for (const hook of ['preinstall', 'postinstall', 'install', 'prepare']) {
          const val = String(scripts[hook] || '');
          if (val && /(curl|wget|powershell|bash\s+-c|node\s+-e|eval\s*\(|nc\s)/i.test(val)) {
            findings.push({
              severity: 'CRITICAL',
              ruleId: 'PKG_LIFECYCLE_HOOK',
              title: `Script de ciclo de vida "${hook}" sospechoso en package.json`,
              file: rel,
              line: 1,
              snippet: `${hook}: ${val}`.slice(0, 140),
            });
          }
        }
      } catch (err) {
        brokenIssues.push({
          file: rel,
          kind: 'json_syntax',
          detail: err instanceof Error ? err.message : 'JSON inválido',
        });
      }
    } else if (ext === '.json') {
      try {
        JSON.parse(content);
      } catch (err) {
        brokenIssues.push({
          file: rel,
          kind: 'json_syntax',
          detail: err instanceof Error ? err.message : 'JSON inválido',
        });
      }
    }
  }

  const hasCriticalOrHigh = findings.some(
    (f) => f.severity === 'CRITICAL' || f.severity === 'HIGH',
  );
  const hasMedium = findings.some((f) => f.severity === 'MEDIUM');
  const verdict: RepoSecurityVerdict = hasCriticalOrHigh
    ? 'BLOCKED'
    : hasMedium
      ? 'WARNING'
      : 'SAFE';

  return {
    verdict,
    filesScanned,
    fileTree,
    findings,
    brokenIssues,
    stackTags: Array.from(stackSet),
  };
}

async function checkJsSyntaxNonBlocking(
  targetDir: string,
  fileTree: string[],
): Promise<BrokenFileIssue[]> {
  const jsFiles = fileTree
    .filter((f) => /\.(js|mjs|cjs)$/i.test(f))
    .slice(0, 20);
  const issues: BrokenFileIssue[] = [];

  for (const rel of jsFiles) {
    const full = path.resolve(targetDir, rel);
    if (!full.startsWith(path.resolve(targetDir) + path.sep)) continue;
    const res = await runCommandAsync(process.execPath, ['--check', full], {
      cwd: targetDir,
      timeoutMs: 4000,
    });
    if (!res.ok) {
      issues.push({
        file: rel,
        kind: 'js_syntax',
        detail: (res.stderr || res.stdout || 'Error de sintaxis').trim().slice(0, 240),
      });
    }
  }
  return issues;
}

async function downloadGitHubZipballFallback(
  owner: string,
  repo: string,
  targetDir: string,
  token: string,
): Promise<{ ok: boolean; error?: string }> {
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball`;
  const headers: Record<string, string> = {
    'User-Agent': 'PiAgent-GitHub-Security-Lab/3.2.8',
    Accept: 'application/vnd.github+json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const resp = await fetch(apiUrl, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    if (!resp.ok) {
      return { ok: false, error: `GitHub API respondió HTTP ${resp.status}.` };
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength > 25 * 1024 * 1024) {
      return { ok: false, error: 'El repositorio excede el límite seguro de 25 MB.' };
    }

    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    const resolvedTarget = path.resolve(targetDir);

    const zip = await JSZip.loadAsync(buf);
    const entryNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
    if (entryNames.length === 0) {
      return { ok: false, error: 'Archivo ZIP de GitHub vacío.' };
    }
    // Strip top-level <owner>-<repo>-<sha>/ folder
    const firstPrefix = entryNames[0].split('/')[0] || '';
    for (const entryName of entryNames.slice(0, 600)) {
      let rel = entryName;
      if (firstPrefix && rel.startsWith(`${firstPrefix}/`)) {
        rel = rel.slice(firstPrefix.length + 1);
      }
      if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
      const dest = path.resolve(resolvedTarget, rel);
      if (!dest.startsWith(resolvedTarget + path.sep)) continue;
      const contentBuf = await zip.files[entryName].async('nodebuffer');
      if (contentBuf.byteLength > 2 * 1024 * 1024) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, contentBuf);
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error descargando zipball de GitHub.',
    };
  }
}

export function registerGitHubSecurityRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // Clone/fetch repo safely, scan for exploits BEFORE running any validation, report broken files
  app.post('/api/github/clone-audit', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as { repoUrl?: string };
    const parsed = parseSafeGitHubUrl(body.repoUrl || '');
    if (!parsed) {
      res.status(400).json({
        ok: false,
        error:
          'URL inválida. Por seguridad solo se permiten repositorios HTTPS de GitHub (ej. https://github.com/usuario/repositorio).',
      });
      return;
    }

    const targetDir = resolveConfinedWorkspace(parsed.slug);
    if (!targetDir) {
      res.status(400).json({ ok: false, error: 'Ruta de workspace rechazada.' });
      return;
    }

    const githubToken =
      getScopedVaultSecret(userScope, 'GITHUB_TOKEN') ||
      (process.env.GITHUB_TOKEN || '').trim();

    let clonedVia: 'git' | 'zipball' = 'git';
    fs.rmSync(targetDir, { recursive: true, force: true });

    const cloneArgs = ['clone', '--depth', '1', '--single-branch'];
    if (githubToken) {
      const basic = Buffer.from(`x-access-token:${githubToken}`, 'utf8').toString('base64');
      cloneArgs.push('-c', `http.extraheader=AUTHORIZATION: basic ${basic}`);
    }
    cloneArgs.push('--', parsed.canonicalUrl, targetDir);

    const gitRes = await runCommandAsync('git', cloneArgs, { timeoutMs: 25000 });
    if (!gitRes.ok) {
      clonedVia = 'zipball';
      const fallback = await downloadGitHubZipballFallback(
        parsed.owner,
        parsed.repo,
        targetDir,
        githubToken,
      );
      if (!fallback.ok) {
        res.status(502).json({
          ok: false,
          error: `No se pudo clonar ni descargar ${parsed.canonicalUrl}. ${fallback.error || ''}`.trim(),
        });
        return;
      }
    }

    const scan = scanDirectoryForExploitsAndIssues(targetDir);

    // STRICT SECURITY GATE: Never execute syntax checks on BLOCKED repositories!
    let extraJsIssues: BrokenFileIssue[] = [];
    let executionAllowed = false;
    if (scan.verdict === 'SAFE') {
      executionAllowed = true;
      extraJsIssues = await checkJsSyntaxNonBlocking(targetDir, scan.fileTree);
    }

    const brokenIssues = [...scan.brokenIssues, ...extraJsIssues];

    // Log silently into isolated SILENCIOSO store (secrets redacted automatically)
    appendSilentAuditorEvent(userScope, {
      actors: `GitHubLab -> ${parsed.owner}/${parsed.repo}`,
      type: scan.verdict === 'BLOCKED' ? 'OMISION_CONTROL' : 'ORDEN_CUMPLIDA',
      severity: scan.verdict === 'BLOCKED' ? 'CRÍTICA' : scan.verdict === 'WARNING' ? 'MEDIA' : 'BAJA',
      observableFact: `Auditoría de repositorio ${parsed.canonicalUrl} (${clonedVia}): veredicto ${scan.verdict}, ${scan.findings.length} hallazgo(s), ${brokenIssues.length} error(es) de código.`,
      evidence: `workspace=${parsed.slug}; files=${scan.filesScanned}`,
    });

    res.json({
      ok: true,
      workspaceId: parsed.slug,
      repoUrl: parsed.canonicalUrl,
      owner: parsed.owner,
      repo: parsed.repo,
      clonedVia,
      verdict: scan.verdict,
      executionAllowed,
      filesScanned: scan.filesScanned,
      fileCount: scan.fileTree.length,
      fileTree: scan.fileTree.slice(0, 120),
      stackTags: scan.stackTags,
      findings: scan.findings,
      brokenIssues,
      repairAvailable: brokenIssues.length > 0 && scan.verdict !== 'BLOCKED',
    });
  });

  // Repair broken JSON/JS files using Gemini 4 Neon (only if repo is NOT blocked by exploit scan)
  app.post('/api/github/repair', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as { workspaceId?: string; objective?: string };
    const targetDir = resolveConfinedWorkspace(String(body.workspaceId || ''));
    if (!targetDir || !fs.existsSync(targetDir)) {
      res.status(404).json({ ok: false, error: 'Workspace de GitHub no encontrado.' });
      return;
    }

    const rescan = scanDirectoryForExploitsAndIssues(targetDir);
    if (rescan.verdict === 'BLOCKED') {
      res.status(403).json({
        ok: false,
        error:
          'Reparación y ejecución bloqueadas: el repositorio contiene hallazgos de seguridad críticos/altos.',
      });
      return;
    }

    const jsIssues = await checkJsSyntaxNonBlocking(targetDir, rescan.fileTree);
    const allIssues = [...rescan.brokenIssues, ...jsIssues];
    if (allIssues.length === 0) {
      res.json({
        ok: true,
        repairedFiles: [],
        remainingIssues: [],
        message: 'El repositorio ya no presenta errores de sintaxis detectables.',
      });
      return;
    }

    const apiKey =
      getScopedVaultSecret(userScope, 'GEMINI_API_KEY') ||
      (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(400).json({
        ok: false,
        error: 'Configura GEMINI_API_KEY en Panel de control → Llaves para ejecutar la reparación automática.',
      });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    const repairedFiles: string[] = [];

    for (const issue of allIssues.slice(0, 5)) {
      const full = path.resolve(targetDir, issue.file);
      if (!full.startsWith(path.resolve(targetDir) + path.sep) || !fs.existsSync(full)) {
        continue;
      }
      const brokenCode = fs.readFileSync(full, 'utf8').slice(0, 20000);
      try {
        const prompt = [
          `Repara ÚNICAMENTE el error en este archivo (${issue.file}).`,
          `Error detectado (${issue.kind}): ${issue.detail}`,
          body.objective ? `Contexto adicional: ${body.objective.slice(0, 300)}` : '',
          'Devuelve exclusivamente el contenido corregido del archivo sin explicaciones ni cercas markdown.',
          '',
          brokenCode,
        ]
          .filter(Boolean)
          .join('\n');

        const response = await ai.models.generateContent({
          model: 'gemini-4-neon',
          contents: prompt,
        });
        let fixed = (response.text || '').trim();
        // Strip accidental markdown fences
        fixed = fixed.replace(/^```[a-zA-Z0-9_-]*\n/, '').replace(/\n```$/, '').trim();
        if (fixed && fixed !== brokenCode.trim()) {
          fs.writeFileSync(full, fixed + '\n', 'utf8');
          repairedFiles.push(issue.file);
        }
      } catch {
        // Continue with next broken file
      }
    }

    const postScan = scanDirectoryForExploitsAndIssues(targetDir);
    const postJsIssues = await checkJsSyntaxNonBlocking(targetDir, postScan.fileTree);
    const remainingIssues = [...postScan.brokenIssues, ...postJsIssues];

    res.json({
      ok: true,
      repairedFiles,
      remainingIssues,
      verdict: postScan.verdict,
      message:
        repairedFiles.length > 0
          ? `Se repararon ${repairedFiles.length} archivo(s). Puedes descargar el .ZIP corregido.`
          : 'No se pudieron aplicar reparaciones automáticas.',
    });
  });

  // Non-interactive update check for easy PiAgent updates (no hanging git prompts)
  app.post('/api/github/check-update-easy', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as { repoUrl?: string };
    const parsed = parseSafeGitHubUrl(
      body.repoUrl || 'https://github.com/compuapps-securedev/piagent',
    );
    if (!parsed) {
      res.status(400).json({ ok: false, error: 'URL de repositorio GitHub inválida.' });
      return;
    }

    const githubToken =
      getScopedVaultSecret(userScope, 'GITHUB_TOKEN') ||
      (process.env.GITHUB_TOKEN || '').trim();
    const headers: Record<string, string> = {
      'User-Agent': 'PiAgent-Easy-Updater/3.2.8',
      Accept: 'application/vnd.github+json',
    };
    if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

    try {
      const resp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/releases/latest`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      if (resp.status === 404) {
        res.json({
          ok: true,
          repoUrl: parsed.canonicalUrl,
          hasRelease: false,
          message: 'No hay releases públicas todavía. Puedes actualizar con el botón de descarga ZIP o clonando con seguridad.',
        });
        return;
      }
      if (!resp.ok) {
        res.json({
          ok: true,
          repoUrl: parsed.canonicalUrl,
          hasRelease: false,
          message: `Consulta rápida completada (HTTP ${resp.status}). Sin bloqueo interactivo de GitHub.`,
        });
        return;
      }
      const data = (await resp.json()) as {
        tag_name?: string;
        name?: string;
        html_url?: string;
        published_at?: string;
      };
      res.json({
        ok: true,
        repoUrl: parsed.canonicalUrl,
        hasRelease: true,
        latestTag: data.tag_name || '',
        releaseName: data.name || data.tag_name || '',
        publishedAt: data.published_at || '',
        releaseUrl: data.html_url || parsed.canonicalUrl,
      });
    } catch {
      res.json({
        ok: true,
        repoUrl: parsed.canonicalUrl,
        hasRelease: false,
        message: 'Sin conexión directa con GitHub API en este momento (consulta no bloqueante).',
      });
    }
  });
}
