import { useEffect, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  getBoardroomCliStatus,
  runDesktopCliCommand,
  type CliStatusResponse,
  type DesktopCliRunResponse,
  type SharedCliLearnedMemory,
} from '../lib/boardroomCliClient';
import { emitPushNotification } from '../lib/pushNotifications';

interface DesktopCliRunnerPanelProps {
  defaultWorkspaceId?: string;
  onLearnedMemories?: (items: SharedCliLearnedMemory[]) => void;
  onSendOutputToChat?: (summary: string) => void;
  onRequireAuth?: (reason: string) => boolean;
}

const QUICK_COMMANDS = [
  'node -v',
  'npm -v',
  'git status',
  'piagent-cli --version',
  'pwd',
];

export function DesktopCliRunnerPanel({
  defaultWorkspaceId = '',
  onLearnedMemories,
  onSendOutputToChat,
  onRequireAuth,
}: DesktopCliRunnerPanelProps) {
  const [command, setCommand] = useState('node -v');
  const [workspaceId, setWorkspaceId] = useState(defaultWorkspaceId);
  const [saveToMemory, setSaveToMemory] = useState(true);
  const [contextNote, setContextNote] = useState('');
  const [status, setStatus] = useState<CliStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<DesktopCliRunResponse[]>([]);

  const loadStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await getBoardroomCliStatus();
      setStatus(res);
    } catch {
      // ignore initial auth error until user runs
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  useEffect(() => {
    if (defaultWorkspaceId) {
      setWorkspaceId(defaultWorkspaceId);
    }
  }, [defaultWorkspaceId]);

  const handleRun = async (cmdOverride?: string) => {
    const targetCmd = (cmdOverride ?? command).trim();
    if (!targetCmd || running) return;
    if (onRequireAuth && !onRequireAuth('ejecutar un proceso local con PiAgentCLI')) return;

    setRunning(true);
    setError(null);
    try {
      const res = await runDesktopCliCommand({
        command: targetCmd,
        workspaceId: workspaceId || undefined,
        saveToMemory,
        contextNote: contextNote.trim() || undefined,
      });
      setHistory((prev) => [res, ...prev].slice(0, 12));
      if (res.learnedMemories && res.learnedMemories.length > 0) {
        onLearnedMemories?.(res.learnedMemories);
      }
      emitPushNotification({
        kind: 'cli',
        severity: res.ok ? 'success' : 'warning',
        title: res.ok ? `CLI completado: ${res.executable}` : `CLI con error: ${res.executable}`,
        body: `${res.command} · ${res.durationMs} ms${res.learnedMemories?.length ? ` · +${res.learnedMemories.length} memoria(s)` : ''}`,
        eventKey: `desktop-cli-${res.executable}-${res.exitCode ?? 'err'}`,
      });
      if (cmdOverride) setCommand(cmdOverride);
      void loadStatus();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo ejecutar el proceso CLI.';
      setError(msg);
      emitPushNotification({
        kind: 'cli',
        severity: 'error',
        title: 'Error ejecutando PiAgentCLI',
        body: msg,
        eventKey: `desktop-cli-err-${targetCmd.slice(0, 24)}`,
      });
    } finally {
      setRunning(false);
    }
  };

  const latest = history[0] || null;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-900/70 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-cyan-300 dark:bg-cyan-500/15">
              <Terminal className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ejecución de escritorio · PiAgentCLI
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Comandos seguros en lista blanca con memoria compartida bidireccional.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md border border-indigo-300/60 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-950/50 dark:text-indigo-200">
              <Brain className="h-3 w-3" />
              {status?.sharedMemoriesCount ?? 0} memorias
            </span>
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loadingStatus}
              className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Actualizar estado CLI"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            Permitidos:{' '}
            {(status?.allowedCommands || ['node', 'npm', 'npx', 'git', 'python', 'python3', 'tsc', 'echo', 'pwd', 'ls', 'dir', 'cat', 'piagent-cli']).join(', ')}
          </span>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleRun();
        }}
        className="space-y-3"
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="sm:col-span-2 block space-y-1">
            <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Comando a ejecutar
            </span>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Ej: node -v o git status o npm run build"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Workspace (opcional)
            </span>
            <select
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">Raíz del proyecto</option>
              {(status?.workspaces || []).map((ws) => (
                <option key={ws.workspaceId} value={ws.workspaceId}>
                  {ws.projectName} ({ws.workspaceId})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void handleRun(cmd)}
                disabled={running}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {cmd}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={saveToMemory}
              onChange={(e) => setSaveToMemory(e.target.checked)}
              className="rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
            />
            Guardar aprendizaje en memoria
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={contextNote}
            onChange={(e) => setContextNote(e.target.value)}
            placeholder="Nota breve para memoria (opcional)"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={running || !command.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-600 dark:hover:bg-cyan-500"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>{running ? 'Ejecutando...' : 'Ejecutar'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {latest && (
        <div className="rounded-xl border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100 space-y-2 dark:border-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2 font-mono text-[11px]">
              {latest.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-rose-400" />
              )}
              <span className="text-cyan-300">$ {latest.command}</span>
              <span className="text-slate-400">
                ({latest.durationMs} ms · exit {latest.exitCode ?? (latest.timedOut ? 'timeout' : '?')})
              </span>
            </div>
            {onSendOutputToChat && (
              <button
                type="button"
                onClick={() => {
                  const summary = [
                    `Resultado de ejecución PiAgentCLI: \`${latest.command}\``,
                    `Estado: ${latest.ok ? 'ÉXITO' : 'ERROR'} (${latest.durationMs} ms, exit ${latest.exitCode ?? 'timeout'})`,
                    latest.stdout ? `\`\`\`text\n${latest.stdout.slice(0, 1800)}\n\`\`\`` : '',
                    latest.stderr ? `Salida de error:\n\`\`\`text\n${latest.stderr.slice(0, 1000)}\n\`\`\`` : '',
                  ]
                    .filter(Boolean)
                    .join('\n');
                  onSendOutputToChat(summary);
                }}
                className="rounded-md border border-cyan-500/40 bg-cyan-950/70 px-2 py-0.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-900/70"
              >
                Enviar resultado al chat
              </button>
            )}
          </div>
          {latest.stdout ? (
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-emerald-200">
              {latest.stdout}
            </pre>
          ) : null}
          {latest.stderr ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-rose-300">
              {latest.stderr}
            </pre>
          ) : null}
          {!latest.stdout && !latest.stderr && (
            <p className="text-[11px] text-slate-400">Sin salida en consola.</p>
          )}
          {latest.learnedMemories && latest.learnedMemories.length > 0 && (
            <p className="text-[10px] text-indigo-300">
              Memoria compartida actualizada ({latest.learnedMemories.length} registro{latest.learnedMemories.length === 1 ? '' : 's'} sincronizado{latest.learnedMemories.length === 1 ? '' : 's'}).
            </p>
          )}
        </div>
      )}

      {history.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Historial reciente
          </p>
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {history.slice(1).map((item, idx) => (
              <div
                key={`${item.command}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="truncate font-mono text-slate-800 dark:text-slate-200">
                  {item.ok ? '✓' : '✕'} {item.command}
                </span>
                <span className="shrink-0 text-slate-500">{item.durationMs} ms</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
