import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Columns2,
  EyeOff,
  FileBarChart2,
  FileJson,
  GitBranch,
  List,
  Loader2,
  MessageSquare,
  Network,
  Pin,
  Plus,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { MemoryNetworkGraph } from './MemoryNetworkGraph';
import { MemoryPerformanceStats } from './MemoryPerformanceStats';
import { DeepLearningPanel } from './DeepLearningPanel';
import { UserProfilePromptCard } from './UserProfilePromptCard';
import { CameraAssistantPanel } from './CameraAssistantPanel';
import { GitHubSecurityPanel } from './GitHubSecurityPanel';
import { SilentAuditorPanel } from './SilentAuditorPanel';
import {
  exportKnowledgeBaseJson,
  generateSystemGraphicLogbookPdf,
} from '../lib/memoryLogbookExport';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  UserProfile,
} from '../types/pi';

interface MemoryViewProps {
  memories: MemoryItem[];
  activeRoleTitle: string;
  lowGraphicsMode?: boolean;
  roles?: AgentRole[];
  sessions?: ConversationSession[];
  boardroomProjects?: BoardroomProject[];
  config?: PiControlConfig;
  activeUser?: UserProfile | null;
  logoSrc?: string;
  onAddMemory: (content: string, category: MemoryCategory, importance: number) => void;
  onApplyLearnedMemories?: (
    candidates: Array<{ content: string; category: string; importance: number }>,
    sourceRole: string,
  ) => { addedCount: number; reinforcedCount: number };
  onTogglePin: (id: string) => void;
  onDeleteMemory: (id: string) => void;
  onClearAllMemories: () => void;
  onContinueInChat?: (memory: MemoryItem) => void;
  onUpdateConfig?: (patch: Partial<PiControlConfig>) => void;
  onSpeakAlert?: (text: string) => void;
  onSendResearchToChat?: (promptText: string) => void;
  onRequireAuth?: (reason: string) => boolean;
  requestedTool?: {
    tool: 'profiler' | 'camera' | 'github' | 'silent';
    nonce: number;
  } | null;
}

const CATEGORIES: Array<{ id: 'all' | MemoryCategory; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'preferencias', label: 'Preferencias' },
  { id: 'conocimiento', label: 'Conocimiento' },
  { id: 'tecnico', label: 'Técnico' },
  { id: 'proyectos', label: 'Proyectos' },
  { id: 'adaptacion', label: 'Adaptación' },
];

export function MemoryView({
  memories,
  activeRoleTitle,
  lowGraphicsMode = false,
  roles,
  sessions,
  boardroomProjects,
  config,
  activeUser,
  logoSrc,
  onAddMemory,
  onApplyLearnedMemories,
  onTogglePin,
  onDeleteMemory,
  onClearAllMemories,
  onContinueInChat,
  onUpdateConfig,
  onSpeakAlert,
  onSendResearchToChat,
  onRequireAuth,
  requestedTool,
}: MemoryViewProps) {
  const [filterCat, setFilterCat] = useState<'all' | MemoryCategory>('all');
  const [search, setSearch] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('preferencias');
  const [importance, setImportance] = useState(4);
  const [viewMode, setViewMode] = useState<'split' | 'graph' | 'list'>('split');
  const [activeSuiteTool, setActiveSuiteTool] = useState<
    'none' | 'profiler' | 'camera' | 'github' | 'silent'
  >('none');
  const suiteSectionRef = useRef<HTMLDivElement | null>(null);
  const [isExportingLogbook, setIsExportingLogbook] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!requestedTool) return;
    setActiveSuiteTool(requestedTool.tool);
    window.setTimeout(() => {
      suiteSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, [requestedTool]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showExportNotice = (kind: 'success' | 'error', text: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setExportNotice({ kind, text });
    noticeTimerRef.current = window.setTimeout(() => {
      setExportNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  };

  const handleExportJson = () => {
    try {
      const res = exportKnowledgeBaseJson({
        memories,
        activeRoleTitle,
        roles,
        sessions,
        boardroomProjects,
        config,
        activeUser,
        logoSrc,
      });
      const kb = (res.sizeBytes / 1024).toFixed(1);
      showExportNotice(
        'success',
        `JSON exportado: ${res.totalMemories} registros (${kb} KB).`,
      );
    } catch (err) {
      showExportNotice(
        'error',
        `No se pudo exportar JSON: ${err instanceof Error ? err.message : 'error inesperado'}.`,
      );
    }
  };

  const handleExportGraphicLogbook = async () => {
    if (isExportingLogbook) return;
    setIsExportingLogbook(true);
    try {
      const res = await generateSystemGraphicLogbookPdf({
        memories,
        activeRoleTitle,
        roles,
        sessions,
        boardroomProjects,
        config,
        activeUser,
        logoSrc,
      });
      showExportNotice(
        'success',
        `BITÁCORA GRÁFICA DE SISTEMA generada (${res.pageCount} págs.).`,
      );
    } catch (err) {
      showExportNotice(
        'error',
        `No se pudo generar la bitácora: ${err instanceof Error ? err.message : 'error inesperado'}.`,
      );
    } finally {
      setIsExportingLogbook(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...memories]
      .filter((m) => (filterCat === 'all' ? true : m.category === filterCat))
      .filter((m) => {
        if (!q) return true;
        return (
          m.content.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q) ||
          m.sourceRole.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.lastUsedAt - a.lastUsedAt;
      });
  }, [filterCat, memories, search]);

  const pinnedCount = memories.filter((m) => m.pinned).length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    onAddMemory(content.trim(), category, importance);
    setContent('');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 sm:p-6 lg:p-8 dark:bg-slate-950">
      <div className="mx-auto w-full max-w-[1680px] space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
          <div>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Memoria local a largo plazo
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Recuerdos almacenados exclusivamente en tu dispositivo para que Pi se adapte a tus metas y estilo sin depender de la nube.
            </p>
          </div>
          <div className="flex flex-col items-start sm:items-end gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                title="Exportar la base de conocimiento completa a un archivo JSON estructurado"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-2xs transition-colors hover:bg-slate-100 hover:text-slate-950 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <FileJson className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>Exportar JSON</span>
              </button>
              <button
                type="button"
                disabled={isExportingLogbook}
                onClick={handleExportGraphicLogbook}
                title="Generar la BITÁCORA GRÁFICA DE SISTEMA en PDF con gráficos e interpretación completa"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0 dark:bg-sky-600 dark:text-white dark:hover:bg-sky-500"
              >
                {isExportingLogbook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileBarChart2 className="h-3.5 w-3.5" />
                )}
                <span>
                  {isExportingLogbook ? 'Generando bitácora...' : 'Bitácora Gráfica'}
                </span>
              </button>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{memories.length} registros</span>
              <span aria-hidden="true">·</span>
              <span>{pinnedCount} fijados</span>
              {memories.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAllMemories}
                  className="text-red-600 hover:underline dark:text-red-400"
                >
                  Vaciar memoria
                </button>
              )}
            </div>
            {exportNotice && (
              <p
                role="status"
                className={`text-[11px] font-medium ${
                  exportNotice.kind === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {exportNotice.text}
              </p>
            )}
          </div>
        </div>

        {/* Prominent Suite Tools & Isolated Owner Zone (Camera, GitHub, Profiler, SILENCIOSO) */}
        <div ref={suiteSectionRef} className="pi-neon-card rounded-xl p-4 space-y-3 scroll-mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Ajustes de Cámara, Seguridad GitHub, Perfilado y Rol Aislado
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Selecciona una tarjeta para abrir su panel. <strong className="font-medium text-amber-700 dark:text-amber-300">SILENCIOSO</strong> opera estrictamente fuera de la lista de roles, carpetas y exportaciones.
              </p>
            </div>
            {activeSuiteTool !== 'none' && (
              <button
                type="button"
                onClick={() => setActiveSuiteTool('none')}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-3 w-3" />
                <span>Cerrar panel</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {[
              {
                id: 'camera' as const,
                label: 'Cámara Asistente & Autoridad CEO',
                desc: 'Visión en vivo, alertas por voz, aprendizaje y lista CEO DiegoM.',
                icon: Camera,
                isolated: false,
              },
              {
                id: 'silent' as const,
                label: 'SILENCIOSO (Rol Aislado)',
                desc: 'Máscara: Documentador. Auditoría forense fuera de Roles.',
                icon: EyeOff,
                isolated: true,
              },
              {
                id: 'github' as const,
                label: 'GitHub Seguro & Reparación',
                desc: 'Clona, audita exploits, repara con IA y descarga en .ZIP.',
                icon: GitBranch,
                isolated: false,
              },
              {
                id: 'profiler' as const,
                label: 'Perfilado & Prompt Maestro',
                desc: 'Analiza estilo vocal, profesión y genera tu prompt maestro.',
                icon: UserCheck,
                isolated: false,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeSuiteTool === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSuiteTool(active ? 'none' : tab.id)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? tab.isolated
                        ? 'border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-100'
                        : 'border-cyan-500/70 bg-cyan-500/15 text-cyan-900 dark:text-cyan-100'
                      : tab.isolated
                        ? 'border-amber-300/70 bg-amber-50/50 text-slate-800 hover:bg-amber-50 dark:border-amber-500/35 dark:bg-amber-950/20 dark:text-slate-200 dark:hover:bg-amber-950/35'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${tab.isolated ? 'text-amber-600 dark:text-amber-400' : 'text-cyan-600 dark:text-cyan-400'}`} />
                      <span>{tab.label}</span>
                    </span>
                  </div>
                  <span className="text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                    {tab.desc}
                  </span>
                </button>
              );
            })}
          </div>

          {activeSuiteTool === 'profiler' && (
            <div className="pt-2">
              <UserProfilePromptCard
                memories={memories}
                sessions={sessions || []}
                roles={roles || []}
                boardroomProjects={boardroomProjects}
                config={config}
                activeUser={activeUser}
                onSavePromptToMemory={(prompt) =>
                  onAddMemory(`[Prompt Maestro de Usuario]\n${prompt.slice(0, 800)}`, 'adaptacion', 5)
                }
              />
            </div>
          )}

          {activeSuiteTool === 'camera' && config && onUpdateConfig && (
            <div className="pt-2">
              <CameraAssistantPanel
                config={config}
                onUpdateConfig={onUpdateConfig}
                onSpeakAlert={(txt) => onSpeakAlert?.(txt)}
                onAddMemory={onAddMemory}
                onSendResearchToChat={(txt) => onSendResearchToChat?.(txt)}
                onRequireAuth={onRequireAuth}
              />
            </div>
          )}

          {activeSuiteTool === 'github' && (
            <div className="pt-2">
              <GitHubSecurityPanel onRequireAuth={onRequireAuth} />
            </div>
          )}

          {activeSuiteTool === 'silent' && (
            <div className="pt-2">
              <SilentAuditorPanel onRequireAuth={onRequireAuth} />
            </div>
          )}
        </div>

        {/* Animated Performance Stats & Dynamic Progress Bars */}
        <MemoryPerformanceStats
          memories={memories}
          roles={roles}
          sessions={sessions}
          boardroomProjects={boardroomProjects}
          config={config}
          lowGraphicsMode={lowGraphicsMode}
        />

        {/* Autonomous Weekly Deep Learning (First role -> Last learned role) */}
        <DeepLearningPanel
          memories={memories}
          roles={roles}
          config={config}
          logoSrc={logoSrc}
          lowGraphicsMode={lowGraphicsMode}
          onApplyLearnedMemories={onApplyLearnedMemories}
        />

        {/* Manual Memory Composer */}
        <form
          onSubmit={handleAdd}
          className="pi-neon-card rounded-xl p-4"
        >
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={`Añadir un dato o preferencia para que Pi (${activeRoleTitle}) lo recuerde...`}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
            <select
              aria-label="Categoría de memoria"
              value={category}
              onChange={(e) => setCategory(e.target.value as MemoryCategory)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="preferencias">Preferencias</option>
              <option value="conocimiento">Conocimiento</option>
              <option value="tecnico">Técnico</option>
              <option value="proyectos">Proyectos</option>
              <option value="adaptacion">Adaptación</option>
            </select>
            <select
              aria-label="Prioridad"
              value={importance}
              onChange={(e) => setImportance(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 tabular-nums"
            >
              <option value={5}>Prioridad 5</option>
              <option value={4}>Prioridad 4</option>
              <option value={3}>Prioridad 3</option>
              <option value={2}>Prioridad 2</option>
            </select>
            <button
              type="submit"
              disabled={!content.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Guardar</span>
            </button>
          </div>
        </form>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-900">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat(cat.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filterCat === cat.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex w-full sm:w-auto items-center gap-2.5 flex-wrap">
            <div
              role="group"
              aria-label="Modo de visualización de memoria"
              className="flex items-center gap-0.5 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-900"
            >
              {(
                [
                  { id: 'split', label: 'Mixto', icon: Columns2 },
                  { id: 'graph', label: 'Red 3D', icon: Network },
                  { id: 'list', label: 'Lista', icon: List },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            <label className="relative flex-1 sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Buscar recuerdos por contenido, categoría o rol"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por contenido o categoría..."
                className="pi-neon-subtle w-full rounded-lg py-2 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>
            {(search.trim() || filterCat !== 'all') && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                {filtered.length}/{memories.length}
              </span>
            )}
          </div>
        </div>

        {/* D3 Mind-Map / Network Graph */}
        {(viewMode === 'graph' || viewMode === 'split') && (
          <MemoryNetworkGraph
            memories={filtered}
            lowGraphicsMode={lowGraphicsMode}
            onTogglePin={onTogglePin}
            onDeleteMemory={onDeleteMemory}
            onContinueInChat={onContinueInChat}
          />
        )}

        {/* Memory Table / List */}
        {(viewMode === 'list' || viewMode === 'split') &&
          (filtered.length === 0 ? (
            <div className="pi-neon-surface rounded-xl p-10 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                No hay recuerdos guardados en esta vista
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {search.trim()
                  ? 'Prueba con otro término de contenido, categoría o rol.'
                  : 'Conversa con Pi para que aprenda automáticamente tus preferencias o guarda un recuerdo manualmente arriba.'}
              </p>
            </div>
          ) : (
            <div className="pi-neon-surface overflow-hidden rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {filtered.map((mem) => (
              <div
                key={mem.id}
                className="flex items-start justify-between gap-4 px-4 py-3.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-900 dark:text-slate-100">
                    {mem.content}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="capitalize">{mem.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{mem.origin === 'manual' ? 'Manual' : 'Auto-aprendido'}</span>
                    <span aria-hidden="true">·</span>
                    <span>Rol: {mem.sourceRole}</span>
                    <span aria-hidden="true">·</span>
                    <span>Prioridad {mem.importance}/5</span>
                    {(mem.reinforcements || 1) > 1 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-blue-700 dark:text-blue-400 font-medium">
                          Reforzado {mem.reinforcements}x
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{new Date(mem.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onContinueInChat && (
                    <button
                      type="button"
                      title="Continuar este tema en Chat"
                      aria-label="Continuar en Chat"
                      onClick={() => onContinueInChat(mem)}
                      className="rounded-md p-1.5 text-cyan-600 hover:bg-cyan-50 dark:text-cyan-400 dark:hover:bg-cyan-950/50 transition-colors"
                    >
                      <MessageSquare className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={mem.pinned ? 'Desfijar recuerdo' : 'Fijar recuerdo'}
                    onClick={() => onTogglePin(mem.id)}
                    className={`rounded-md p-1.5 transition-colors ${
                      mem.pinned
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                        : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Pin className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Eliminar recuerdo"
                    onClick={() => onDeleteMemory(mem.id)}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}
        <div className="h-8 shrink-0" aria-hidden="true" />
      </div>
    </div>
  );
}
