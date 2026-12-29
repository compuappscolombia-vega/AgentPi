import { useMemo, useState } from 'react';
import {
  BarChart3,
  Check,
  FileArchive,
  FileDown,
  FileText,
  Loader2,
  PanelLeftClose,
  Search,
  Sparkles,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { ThemePicker } from './ThemePicker';
import type {
  AgentRole,
  AppThemeId,
  ConversationSession,
  UserProfile,
  WorkspaceView,
} from '../types/pi';

interface SidebarProps {
  activeUser: UserProfile | null;
  activeRole: AgentRole;
  sessions: ConversationSession[];
  activeSessionId: string;
  memoryCount: number;
  storageKB: number;
  theme: AppThemeId;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onExportActiveMarkdown: () => void;
  onExportActivePdf?: () => Promise<void> | void;
  onExportActiveSummaryPdf?: () => Promise<void> | void;
  onExportActiveZip?: () => Promise<void> | void;
  onDownloadCorporateReportPdf?: () => Promise<void> | void;
  onSelectTheme: (theme: AppThemeId) => void;
  onNavigateView: (view: WorkspaceView) => void;
  onCloseSidebar?: () => void;
  mobileMode?: boolean;
  onAfterSelectSession?: () => void;
}

export function Sidebar({
  activeUser,
  activeRole,
  sessions,
  activeSessionId,
  memoryCount,
  storageKB,
  theme,
  onSelectSession,
  onDeleteSession,
  onExportActiveMarkdown,
  onExportActivePdf,
  onExportActiveSummaryPdf,
  onExportActiveZip,
  onDownloadCorporateReportPdf,
  onSelectTheme,
  onNavigateView,
  onCloseSidebar,
  mobileMode = false,
  onAfterSelectSession,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const [exportedMd, setExportedMd] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportedPdf, setExportedPdf] = useState(false);
  const [exportingSummaryPdf, setExportingSummaryPdf] = useState(false);
  const [exportedSummaryPdf, setExportedSummaryPdf] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [exportedZip, setExportedZip] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const [exportedReport, setExportedReport] = useState(false);

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.roleTitle.toLowerCase().includes(q),
    );
  }, [query, sessions]);

  const handleExportMdClick = () => {
    onExportActiveMarkdown();
    setExportedMd(true);
    window.setTimeout(() => setExportedMd(false), 2000);
  };

  const handleExportPdfClick = async () => {
    if (!onExportActivePdf || exportingPdf) return;
    setExportingPdf(true);
    try {
      await onExportActivePdf();
      setExportedPdf(true);
      window.setTimeout(() => setExportedPdf(false), 2200);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleCorporateReportClick = async () => {
    if (!onDownloadCorporateReportPdf || exportingReport) return;
    setExportingReport(true);
    try {
      await onDownloadCorporateReportPdf();
      setExportedReport(true);
      window.setTimeout(() => setExportedReport(false), 2400);
    } finally {
      setExportingReport(false);
    }
  };

  const handleExportSummaryPdfClick = async () => {
    if (!onExportActiveSummaryPdf || exportingSummaryPdf) return;
    setExportingSummaryPdf(true);
    try {
      await onExportActiveSummaryPdf();
      setExportedSummaryPdf(true);
      window.setTimeout(() => setExportedSummaryPdf(false), 2400);
    } finally {
      setExportingSummaryPdf(false);
    }
  };

  const handleExportZipClick = async () => {
    if (!onExportActiveZip || exportingZip) return;
    setExportingZip(true);
    try {
      await onExportActiveZip();
      setExportedZip(true);
      window.setTimeout(() => setExportedZip(false), 2400);
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <aside
      className={
        mobileMode
          ? 'flex h-full w-full flex-col bg-slate-50/70 dark:bg-slate-950'
          : 'hidden lg:flex w-60 xl:w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950'
      }
    >
      {/* Collapsible Sidebar Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2 dark:border-slate-800">
        <span className="text-[11px] font-semibold tracking-wide text-slate-600 dark:text-slate-300">
          Chats y sesiones ({sessions.length})
        </span>
        {onCloseSidebar && (
          <button
            type="button"
            onClick={onCloseSidebar}
            title="Cerrar columna de chats y sesiones"
            aria-label="Cerrar columna de sesiones"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
            <span>Cerrar</span>
          </button>
        )}
      </div>

      {/* Active Role Summary */}
      <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 space-y-2.5">
        <div className="pi-neon-subtle rounded-lg p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Rol activo
            </span>
            <button
              type="button"
              onClick={() => {
                onNavigateView('roles');
                onAfterSelectSession?.();
              }}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 dark:text-cyan-400 dark:hover:text-cyan-300 whitespace-nowrap shrink-0"
            >
              Cambiar
            </button>
          </div>
          <p className="mt-1 font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {activeRole.title}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {activeRole.domain}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleExportMdClick}
            title="Exportar conversación activa e información del rol a un archivo Markdown (.md)"
            className="pi-neon-subtle flex items-center justify-between rounded-md px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-slate-900 dark:text-slate-200 dark:hover:text-white"
          >
            <span className="truncate">{exportedMd ? 'MD listo' : 'Chat (.md)'}</span>
            {exportedMd ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <FileDown className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-cyan-400" />
            )}
          </button>

          {onExportActivePdf && (
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportPdfClick()}
              title="Exportar conversación activa directamente en PDF"
              className="pi-neon-subtle flex items-center justify-between rounded-md px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-slate-900 disabled:opacity-50 dark:text-slate-200 dark:hover:text-white"
            >
              <span className="truncate">
                {exportingPdf ? 'PDF...' : exportedPdf ? 'PDF listo' : 'Chat (.pdf)'}
              </span>
              {exportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-cyan-400" />
              ) : exportedPdf ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-400" />
              )}
            </button>
          )}
        </div>

        {onExportActiveZip && (
          <button
            type="button"
            disabled={exportingZip}
            onClick={() => void handleExportZipClick()}
            title="Exportar la sesión activa con todos sus adjuntos y archivos generados en un archivo .ZIP"
            className="pi-neon-subtle flex w-full items-center justify-between rounded-md border border-cyan-500/30 bg-cyan-500/5 px-3 py-1.5 text-xs font-medium text-cyan-800 transition-colors hover:bg-cyan-500/15 disabled:opacity-50 dark:text-cyan-200 dark:hover:bg-cyan-500/20"
          >
            <span className="truncate">
              {exportingZip
                ? 'Empaquetando ZIP...'
                : exportedZip
                  ? 'Sesión ZIP lista'
                  : 'Sesión completa (.zip)'}
            </span>
            {exportingZip ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-600 dark:text-cyan-400" />
            ) : exportedZip ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <FileArchive className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
            )}
          </button>
        )}

        {onExportActiveSummaryPdf && (
          <button
            type="button"
            disabled={exportingSummaryPdf}
            onClick={() => void handleExportSummaryPdfClick()}
            title="Generar y descargar un reporte resumen en PDF con los puntos clave de la sesión actual"
            className="pi-neon-subtle flex w-full items-center justify-between rounded-md border border-indigo-500/30 bg-indigo-500/5 px-3 py-1.5 text-xs font-medium text-indigo-800 transition-colors hover:bg-indigo-500/15 disabled:opacity-50 dark:text-indigo-200 dark:hover:bg-indigo-500/20"
          >
            <span className="truncate">
              {exportingSummaryPdf
                ? 'Generando resumen PDF...'
                : exportedSummaryPdf
                  ? 'Resumen PDF listo'
                  : 'Resumen (.pdf)'}
            </span>
            {exportingSummaryPdf ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-500" />
            ) : exportedSummaryPdf ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            )}
          </button>
        )}

        {onDownloadCorporateReportPdf && (
          <button
            type="button"
            disabled={exportingReport}
            onClick={() => void handleCorporateReportClick()}
            title="Generar y descargar Reporte PDF Corporativo consolidando todas las memorias y métricas de los roles"
            className="pi-neon-subtle flex w-full items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-1.5 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-500/15 disabled:opacity-50 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
          >
            <span className="truncate">
              {exportingReport
                ? 'Generando reporte PDF...'
                : exportedReport
                  ? 'Reporte corporativo listo'
                  : 'Reporte Corporativo (.pdf)'}
            </span>
            {exportingReport ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-500" />
            ) : exportedReport ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <BarChart3 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
          </button>
        )}
      </div>

      {/* Session Search */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800">
        <label className="relative block">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar sesiones..."
            className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
      </div>

      {/* Local Sessions List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {filteredSessions.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Sin sesiones que coincidan.
          </div>
        ) : (
          filteredSessions.map((session) => {
            const isActive = session.id === activeSessionId;
            return (
              <div
                key={session.id}
                className={`group flex items-center justify-between rounded-md px-2.5 py-2 transition-colors ${
                  isActive
                    ? 'pi-neon-subtle text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:bg-slate-200/50 dark:text-slate-400 dark:hover:bg-slate-900/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession(session.id);
                    onNavigateView('chat');
                    onAfterSelectSession?.();
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-xs font-medium">{session.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {session.roleTitle} · {(session.roleIds?.length || 1)}/5 roles · {session.messages.length} msgs
                  </p>
                </button>
                {sessions.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Eliminar sesión ${session.title}`}
                    onClick={() => onDeleteSession(session.id)}
                    className="ml-1.5 rounded p-1 text-slate-400 opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100 focus:opacity-100 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Local Storage Summary, Profile & Theme Switch */}
      <div className="border-t border-slate-200 p-3.5 dark:border-slate-800 space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onNavigateView('profile');
            onAfterSelectSession?.();
          }}
          className="pi-neon-subtle flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors"
        >
          <UserCircle2 className="h-4 w-4 shrink-0 text-blue-600 dark:text-cyan-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
              {activeUser ? activeUser.name : 'Invitado local'}
            </p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {activeUser
                ? activeUser.authSource === 'cloud'
                  ? 'Nube Firestore activa'
                  : 'Perfil local guardado'
                : 'Iniciar sesión o registrarse'}
            </p>
          </div>
        </button>

        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <button
            type="button"
            onClick={() => {
              onNavigateView('memory');
              onAfterSelectSession?.();
            }}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            {memoryCount} recuerdos
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              onNavigateView('profile');
              onAfterSelectSession?.();
            }}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            {storageKB} KB local
          </button>
        </div>

        <div className="pt-0.5">
          <ThemePicker value={theme} onChange={onSelectTheme} variant="compact" />
        </div>
      </div>
    </aside>
  );
}
