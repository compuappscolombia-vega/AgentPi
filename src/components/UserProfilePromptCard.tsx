import { useMemo, useState } from 'react';
import { Check, Copy, Download, Sparkles, UserCheck } from 'lucide-react';
import { copyTextSafe } from '../lib/clipboard';
import { buildInferredUserProfile } from '../lib/userProfiler';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryItem,
  PiControlConfig,
  UserProfile,
} from '../types/pi';

interface UserProfilePromptCardProps {
  memories: MemoryItem[];
  sessions: ConversationSession[];
  roles: AgentRole[];
  boardroomProjects?: BoardroomProject[];
  config?: PiControlConfig;
  activeUser?: UserProfile | null;
  onSavePromptToMemory: (prompt: string) => void;
}

export function UserProfilePromptCard({
  memories,
  sessions,
  roles,
  boardroomProjects,
  config,
  activeUser,
  onSavePromptToMemory,
}: UserProfilePromptCardProps) {
  const inferred = useMemo(
    () =>
      buildInferredUserProfile({
        memories,
        sessions,
        roles,
        boardroomProjects,
        config,
        activeUser,
      }),
    [activeUser, boardroomProjects, config, memories, roles, sessions],
  );

  const [draft, setDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const currentPrompt = draft ?? inferred.masterPrompt;

  const handleCopy = async () => {
    const ok = await copyTextSafe(currentPrompt);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([currentPrompt], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prompt-perfil-usuario-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div className="pi-neon-card rounded-xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-indigo-300 dark:bg-indigo-500/15">
              <UserCheck className="h-4 w-4" />
            </span>
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Perfilado de Usuario &amp; Prompt Maestro
            </h3>
            <span className="rounded border border-indigo-500/40 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200 tabular-nums">
              Confianza {inferred.confidencePct}%
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Analiza tu personalidad, fluidez vocal, profesión, habilidades y estilo de trabajo para generar tu Prompt Maestro editable.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar .md</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSavePromptToMemory(currentPrompt);
              setSavedNotice(true);
              window.setTimeout(() => setSavedNotice(false), 2200);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{savedNotice ? 'Guardado en memoria' : 'Guardar en memoria'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <p className="font-semibold text-slate-800 dark:text-slate-200">Personalidad</p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">{inferred.personality}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <p className="font-semibold text-slate-800 dark:text-slate-200">Fluidez vocal</p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">{inferred.vocalFluency}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <p className="font-semibold text-slate-800 dark:text-slate-200">Profesión estimada</p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">{inferred.profession}</p>
        </div>
      </div>

      <textarea
        rows={8}
        value={currentPrompt}
        onChange={(e) => setDraft(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[11px] font-mono leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      />
    </div>
  );
}
