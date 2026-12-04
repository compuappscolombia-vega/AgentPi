import { useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ExternalLink,
  Globe,
  Link2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  browseWebUrl,
  executeDocumentedIntegration,
  extractWebResearchLearnings,
  parseIntegrationPlanFromText,
  runSingleModelCompletion,
  searchWeb,
} from '../lib/webAgentEngine';
import { CodeBlockCard } from './CodeBlockCard';
import type {
  AgentRole,
  MemoryCategory,
  PiControlConfig,
  WebBrowseResult,
  WebIntegrationExecutionResult,
  WebSearchResultItem,
} from '../types/pi';

interface WebAgentModalProps {
  open: boolean;
  config: PiControlConfig;
  activeRole: AgentRole;
  onClose: () => void;
  onSaveMemory: (
    content: string,
    category: MemoryCategory,
    importance?: number,
  ) => void;
  onSendSummaryToChat: (promptText: string) => void;
  onRequireAuth?: (actionLabel: string) => boolean;
}

export function WebAgentModal({
  open,
  config,
  activeRole,
  onClose,
  onSaveMemory,
  onSendSummaryToChat,
  onRequireAuth,
}: WebAgentModalProps) {
  const [tab, setTab] = useState<'research' | 'integrate'>('research');

  // Web Research state
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<WebSearchResultItem[]>([]);
  const [urlToBrowse, setUrlToBrowse] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [browsedPage, setBrowsedPage] = useState<WebBrowseResult | null>(null);
  const [learnedNotice, setLearnedNotice] = useState<string | null>(null);
  const [researchError, setResearchError] = useState<string | null>(null);

  // Doc-Driven Autonomous Integration state
  const [docUrl, setDocUrl] = useState('');
  const [docText, setDocText] = useState('');
  const [integrationGoal, setIntegrationGoal] = useState('');
  const [secretEnvVar, setSecretEnvVar] = useState('');
  const [runningIntegration, setRunningIntegration] = useState(false);
  const [integrationStage, setIntegrationStage] = useState<string | null>(null);
  const [integrationError, setIntegrationError] = useState<string | null>(null);
  const [executionResult, setExecutionResult] =
    useState<WebIntegrationExecutionResult | null>(null);

  if (!open) return null;

  const handleWebSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onRequireAuth && !onRequireAuth('buscar información en internet')) return;
    const q = searchQuery.trim();
    if (!q || searching) return;
    setSearching(true);
    setResearchError(null);
    try {
      const res = await searchWeb(q, config);
      if (!res.ok) {
        setResearchError(res.error || 'No se pudo completar la búsqueda web.');
      }
      setSearchResults(res.results || []);
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Error de búsqueda web.');
    } finally {
      setSearching(false);
    }
  };

  const handleBrowseUrl = async (targetUrl: string) => {
    if (onRequireAuth && !onRequireAuth('navegar y extraer documentación de una URL')) return;
    const clean = targetUrl.trim();
    if (!clean || browsing) return;
    setUrlToBrowse(clean);
    setBrowsing(true);
    setResearchError(null);
    setLearnedNotice(null);
    try {
      const page = await browseWebUrl(clean, config);
      setBrowsedPage(page);
      if (!page.ok && page.error) {
        setResearchError(page.error);
      } else {
        const learnings = extractWebResearchLearnings(page);
        if (learnings.length > 0 && config.autoLearnMemory) {
          for (const item of learnings) {
            onSaveMemory(item.content, item.category, item.importance);
          }
          setLearnedNotice(
            `Pi aprendió ${learnings.length} punto(s) clave de ${page.title} en tu memoria.`,
          );
        }
      }
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Error al navegar la URL.');
    } finally {
      setBrowsing(false);
    }
  };

  const handleExecuteIntegrationFromDocs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onRequireAuth && !onRequireAuth('ejecutar una integración HTTP con documentación')) return;
    if (runningIntegration) return;

    const cleanDocUrl = docUrl.trim();
    const cleanDocText = docText.trim();
    const cleanGoal = integrationGoal.trim();

    if (!cleanDocUrl && cleanDocText.length < 30) {
      setIntegrationError(
        'Documentación requerida: PiAgent solo ejecuta integraciones por sí mismo si proporcionas la URL o el texto de la documentación del sistema.',
      );
      return;
    }
    if (!cleanGoal) {
      setIntegrationError('Describe qué integración deseas que PiAgent ejecute.');
      return;
    }

    setRunningIntegration(true);
    setIntegrationError(null);
    setExecutionResult(null);

    try {
      let aggregatedDoc = cleanDocText;
      let docSource = cleanDocUrl || 'Documentación pegada manualmente';

      if (cleanDocUrl) {
        setIntegrationStage(`Leyendo documentación en ${cleanDocUrl}...`);
        const page = await browseWebUrl(cleanDocUrl, config);
        if (!page.ok && !cleanDocText) {
          throw new Error(page.error || 'No se pudo leer la URL de documentación.');
        }
        if (page.textContent) {
          aggregatedDoc = [
            `Fuente: ${page.finalUrl} (${page.title})`,
            page.detectedEndpoints.length > 0
              ? `Endpoints detectados: ${page.detectedEndpoints.join(', ')}`
              : '',
            page.textContent.slice(0, 12000),
            cleanDocText ? `\nNotas adicionales:\n${cleanDocText}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
          docSource = page.finalUrl || cleanDocUrl;

          const learnings = extractWebResearchLearnings(page);
          for (const item of learnings) {
            onSaveMemory(item.content, item.category, item.importance);
          }
        }
      }

      setIntegrationStage('Analizando documentación y planificando la llamada...');
      const plannerPrompt = [
        'TAREA: Debes preparar exactamente UNA llamada HTTP real basada ESTRICTAMENTE en la documentación proporcionada.',
        `OBJETIVO DEL USUARIO: ${cleanGoal}`,
        secretEnvVar.trim()
          ? `NOMBRE DE SECRETO DISPONIBLE EN SERVIDOR: ${secretEnvVar.trim().toUpperCase()} (úsalo en secretEnvVar si la API requiere token).`
          : 'No se indicó variable secreta; usa endpoints públicos o headers explícitos de la documentación.',
        'DOCUMENTACIÓN DEL SISTEMA A INTEGRAR:',
        aggregatedDoc.slice(0, 14000),
        '',
        'Responde ÚNICAMENTE con un bloque exacto:',
        '[[PI_INTEGRATION_CALL]]',
        '{"method":"GET","url":"https://...","queryParams":{},"headers":{},"body":null,"secretEnvVar":"","authHeaderName":"Authorization","authPrefix":"Bearer ","summary":"Qué ejecuta"}',
        '[[/PI_INTEGRATION_CALL]]',
        'Opcionalmente añade [[PI_LEARN]]dato técnico clave<=120chars[[/PI_LEARN]].',
      ].join('\n');

      const planRaw = await runSingleModelCompletion({
        config,
        activeRole,
        systemPromptOverride:
          'Eres un ingeniero de integraciones REST/HTTP. Extraes exactamente el método, URL, parámetros y cabeceras desde la documentación dada sin inventar endpoints.',
        userPrompt: plannerPrompt,
      });

      const parsed = parseIntegrationPlanFromText(planRaw);
      for (const note of parsed.learnedNotes) {
        onSaveMemory(note, 'tecnico', 5);
      }

      if (!parsed.plan) {
        throw new Error(
          parsed.refusalReason ||
            'No se pudo construir un plan HTTP válido desde la documentación proporcionada. Añade el endpoint completo o ejemplo cURL/JSON en la documentación.',
        );
      }

      if (secretEnvVar.trim() && !parsed.plan.secretEnvVar) {
        parsed.plan.secretEnvVar = secretEnvVar.trim().toUpperCase();
      }

      setIntegrationStage(
        `Ejecutando ${parsed.plan.method} ${parsed.plan.url}...`,
      );

      const execRes = await executeDocumentedIntegration(
        parsed.plan,
        docSource,
        config,
      );
      setExecutionResult(execRes);
      if (!execRes.ok) {
        setIntegrationError(execRes.error || `HTTP ${execRes.status}`);
      } else {
        onSaveMemory(
          `[Integración ejecutada] ${parsed.plan.method} ${parsed.plan.url} -> HTTP ${execRes.status}`,
          'tecnico',
          4,
        );
      }
      setIntegrationStage(null);
    } catch (err) {
      setIntegrationStage(null);
      setIntegrationError(
        err instanceof Error ? err.message : 'No se pudo completar la integración.',
      );
    } finally {
      setRunningIntegration(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Navegador Web e Integrador Autónomo de PiAgent"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="pi-neon-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <Globe className="h-5 w-5 text-blue-600 dark:text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                Navegación Web, Aprendizaje e Integraciones Autónomas
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Investiga internet para aprender en memoria o ejecuta integraciones verificadas con documentación.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Cerrar consola web"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-1 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setTab('research')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'research'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              <span>Navegar y Aprender</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('integrate')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'integrate'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              <span>Ejecutar Integración (Con Docs)</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'research' ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <form onSubmit={handleWebSearch} className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Buscar en internet
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Ej. Open-Meteo weather API documentation"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={searching || !searchQuery.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      {searching ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      <span>Buscar</span>
                    </button>
                  </div>
                </form>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleBrowseUrl(urlToBrowse);
                  }}
                  className="space-y-1.5"
                >
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Navegar directamente a una URL
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={urlToBrowse}
                      onChange={(e) => setUrlToBrowse(e.target.value)}
                      placeholder="https://docs.ejemplo.com/api"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={browsing || !urlToBrowse.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {browsing ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                      <span>Navegar</span>
                    </button>
                  </div>
                </form>
              </div>

              {researchError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{researchError}</span>
                </div>
              )}

              {learnedNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{learnedNotice}</span>
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Resultados encontrados
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {searchResults.map((res, idx) => (
                      <div
                        key={`${res.url}-${idx}`}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/60"
                      >
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                          {res.title}
                        </p>
                        <p className="font-mono text-[10px] text-blue-600 dark:text-cyan-400 truncate">
                          {res.url}
                        </p>
                        {res.snippet && (
                          <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2">
                            {res.snippet}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleBrowseUrl(res.url)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                          >
                            <Globe className="h-3 w-3" />
                            <span>Leer y aprender</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDocUrl(res.url);
                              setTab('integrate');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                          >
                            <Play className="h-3 w-3" />
                            <span>Usar para integrar</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {browsedPage && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {browsedPage.title}
                      </h3>
                      <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {browsedPage.finalUrl}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (onRequireAuth && !onRequireAuth('guardar hallazgos web en memoria')) return;
                          onSaveMemory(
                            `[Web] ${browsedPage.title}: ${browsedPage.textContent.slice(0, 100)}`,
                            'conocimiento',
                            4,
                          );
                          setLearnedNotice('Resumen guardado en la memoria de PiAgent.');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                      >
                        <BookmarkPlus className="h-3 w-3" />
                        <span>Guardar en memoria</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDocUrl(browsedPage.finalUrl);
                          setDocText(browsedPage.textContent.slice(0, 6000));
                          setTab('integrate');
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 whitespace-nowrap"
                      >
                        <Play className="h-3 w-3" />
                        <span>Integrar con esta doc</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (onRequireAuth && !onRequireAuth('enviar investigación web al chat')) return;
                          onSendSummaryToChat(
                            `Analiza y profundiza sobre lo investigado en ${browsedPage.finalUrl}:\n\n${browsedPage.textContent.slice(0, 2400)}`,
                          );
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300 whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Llevar al chat</span>
                      </button>
                    </div>
                  </div>

                  {browsedPage.detectedEndpoints.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
                      <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Endpoints / URLs detectados en la página:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {browsedPage.detectedEndpoints.slice(0, 6).map((ep) => (
                          <span
                            key={ep}
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-cyan-300 truncate max-w-[260px]"
                          >
                            {ep}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                    {browsedPage.textContent || 'Sin texto extraíble.'}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleExecuteIntegrationFromDocs} className="space-y-3">
              <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 dark:border-cyan-900/60 dark:bg-cyan-950/30 dark:text-cyan-100">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-blue-600 dark:text-cyan-400" />
                <span>
                  Regla de seguridad: PiAgent ejecutará la integración por sí mismo{' '}
                  <strong>únicamente cuando proporciones la documentación</strong> (URL oficial, OpenAPI/JSON o texto de referencia del sistema).
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    URL de documentación (opcional si pegas texto abajo)
                  </span>
                  <input
                    type="url"
                    value={docUrl}
                    onChange={(e) => setDocUrl(e.target.value)}
                    placeholder="https://open-meteo.com/en/docs"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Variable de secreto en Settings &gt; Secrets (opcional)
                  </span>
                  <input
                    type="text"
                    value={secretEnvVar}
                    onChange={(e) => setSecretEnvVar(e.target.value)}
                    placeholder="Ej. WEBSERVICE_API_KEY, ONEAI_API_KEY"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Documentación técnica / OpenAPI / cURL del sistema a integrar
                </span>
                <textarea
                  rows={5}
                  value={docText}
                  onChange={(e) => setDocText(e.target.value)}
                  placeholder="Pega aquí la documentación del endpoint, parámetros, cabeceras o especificación OpenAPI..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  ¿Qué debe ejecutar PiAgent con esa documentación?
                </span>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="text"
                    value={integrationGoal}
                    onChange={(e) => setIntegrationGoal(e.target.value)}
                    placeholder="Ej. Consultar el registro #1 y devolver la respuesta estructurada"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={runningIntegration}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {runningIntegration ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    <span>{runningIntegration ? 'Ejecutando...' : 'Ejecutar integración'}</span>
                  </button>
                </div>
              </label>

              {integrationStage && (
                <p className="text-xs font-medium text-blue-600 dark:text-cyan-400">
                  {integrationStage}
                </p>
              )}

              {integrationError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{integrationError}</span>
                </div>
              )}

              {executionResult && (
                <div className="space-y-2.5 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {executionResult.requestSummary.method}{' '}
                      {executionResult.requestSummary.url}
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        executionResult.ok
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      HTTP {executionResult.status} · {executionResult.latencyMs} ms
                    </span>
                  </div>
                  <CodeBlockCard
                    code={
                      typeof executionResult.responseBody === 'string'
                        ? executionResult.responseBody
                        : JSON.stringify(executionResult.responseBody, null, 2)
                    }
                    displayLanguage="JSON"
                    filename="integracion_resultado.json"
                    theme={config.theme}
                  />
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
