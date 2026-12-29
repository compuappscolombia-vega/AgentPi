import { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Camera,
  CheckCircle2,
  Cloud,
  Download,
  EyeOff,
  FileArchive,
  FileSpreadsheet,
  FileText,
  GitBranch,
  KeyRound,
  Layers,
  Lock,
  Mic,
  Monitor,
  Plug,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  Terminal,
  UserCheck,
} from 'lucide-react';
import { PIAGENT_DISPLAY_VERSION } from '../lib/appVersion';
import { generateCorporateReportPdf } from '../lib/corporateReportPdf';
import { generatePiManualPdf, PI_ASSETS } from '../lib/pdfManualGenerator';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryItem,
  UserProfile,
} from '../types/pi';

function ResilientPhoto({
  src,
  alt,
  fallbackTitle,
  aspectClass,
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
  aspectClass: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <div
        className={`flex ${aspectClass} w-full items-center justify-center rounded-xl border border-slate-200 bg-slate-100 p-6 text-center dark:border-slate-800 dark:bg-slate-900`}
      >
        <span className="font-display text-sm font-medium text-slate-600 dark:text-slate-300">
          {fallbackTitle}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${aspectClass} w-full rounded-xl border border-slate-200 object-cover dark:border-slate-800`}
    />
  );
}

interface ManualViewProps {
  logoSrc?: string;
  roles?: AgentRole[];
  sessions?: ConversationSession[];
  boardroomProjects?: BoardroomProject[];
  memories?: MemoryItem[];
  activeUser?: UserProfile | null;
}

export function ManualView({
  logoSrc,
  roles = [],
  sessions = [],
  boardroomProjects = [],
  memories = [],
  activeUser = null,
}: ManualViewProps) {
  const [downloading, setDownloading] = useState(false);
  const [downloadedOnce, setDownloadedOnce] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [reportDownloadedOnce, setReportDownloadedOnce] = useState(false);
  const activeLogo = logoSrc?.trim() || PI_ASSETS.wordmarkLogo;

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await generatePiManualPdf(activeLogo);
      setDownloadedOnce(true);
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadCorporateReport = async () => {
    setDownloadingReport(true);
    try {
      await generateCorporateReportPdf({
        roles,
        sessions,
        boardroomProjects,
        memories,
        userProfile: activeUser,
        logoSrc: activeLogo,
      });
      setReportDownloadedOnce(true);
    } finally {
      setDownloadingReport(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-4 sm:p-8 dark:bg-slate-950">
      <div className="mx-auto w-full max-w-[1680px] space-y-10">
        {/* Header & Primary PDF Export CTA */}
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-slate-200 pb-6 dark:border-slate-800">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <BookOpen className="h-3.5 w-3.5" />
              <span>Documentación oficial ilustrada</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                {PIAGENT_DISPLAY_VERSION}
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Manual completo de configuración, Sala de Juntas, actualización y uso de {PIAGENT_DISPLAY_VERSION}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Aprende paso a paso cómo parametrizar tu bóveda privada, conectar N webservices y modelos locales <span className="font-mono">.gguf</span>, dirigir proyectos en <strong>Mesa Redonda - Sala de Juntas</strong> (con exportación <span className="font-mono">.md/.json/.pdf</span>), entregar proyectos completos en <span className="font-mono">.zip</span>, generar reportes corporativos y <strong>actualizar PiAgent sin perder llaves ni datos</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={downloadingReport}
              onClick={handleDownloadCorporateReport}
              title={`Generar reporte PDF corporativo consolidando ${memories.length} memorias y métricas de ${roles.length} roles`}
              className="pi-neon-subtle inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-600/10 px-4 py-2.5 text-sm font-medium text-emerald-800 transition-colors hover:bg-emerald-600/20 disabled:opacity-50 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25 whitespace-nowrap shrink-0"
            >
              {reportDownloadedOnce && !downloadingReport ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <Activity className="h-4 w-4" />
              )}
              <span>
                {downloadingReport
                  ? 'Consolidando reporte...'
                  : 'Reporte Corporativo (.pdf)'}
              </span>
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={handleDownloadPdf}
              className="pi-neon-subtle inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              {downloadedOnce && !downloading ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {downloading ? 'Generando PDF...' : 'Descargar manual en PDF'}
              </span>
            </button>
          </div>
        </div>

        {/* Hero Showcase: 3D Emblem + Workspace Visual */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
          <div className="pi-neon-card rounded-xl p-5 flex flex-col justify-between">
            <ResilientPhoto
              src={activeLogo}
              alt="Logo oficial de Pi Agent con emblema π"
              fallbackTitle="Pi Agent"
              aspectClass="aspect-square"
            />
            <div className="mt-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Identidad Pi Agent (π)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Emblema arquitectónico con soporte para logotipo personalizado en tiempo real desde el Panel de Control.
              </p>
            </div>
          </div>

          <div className="pi-neon-card lg:col-span-2 rounded-xl p-5 flex flex-col justify-between">
            <ResilientPhoto
              src={PI_ASSETS.workspace}
              alt="Vista arquitectónica de la interfaz y módulos de control de Pi"
              fallbackTitle="Consola adaptativa de Pi"
              aspectClass="aspect-video"
            />
            <div className="mt-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Interfaz adaptable, iconos por sección, Modo fluido y 13 temas
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Navega con iconos dedicados en la barra superior (incluido el botón de <strong>Sesiones</strong> y el engranaje 3D del <strong>Panel de Control</strong>), cierra la columna de chats para aprovechar el 100% del ancho o activa el <strong>Modo fluido</strong> en el Panel de Control si usas un equipo con pocos recursos. Alterna entre 13 temas visuales con bordes neón palpitantes.
              </p>
            </div>
          </div>
        </section>

        {/* Quick Setup Roadmap for New Users */}
        <section className="pi-neon-card rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-500" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Cómo parametrizar Pi Agent desde cero (guía para usuarios nuevos)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Lock className="h-3.5 w-3.5 text-amber-500" />
                <span>Paso 1 · Inicia sesión o regístrate en Perfil</span>
              </div>
              <p>
                Puedes navegar libremente por la plataforma como visitante, pero al intentar enviar un mensaje, probar un motor o conectar un servidor MCP el sistema te redirigirá automáticamente a <strong>Perfil</strong>. Cada usuario nuevo arranca limpio, sin heredar conexiones ni llaves de nadie más.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <KeyRound className="h-3.5 w-3.5 text-emerald-500" />
                <span>Paso 2 · Guarda tus API keys en tu Bóveda privada</span>
              </div>
              <p>
                Abre el <strong>Panel de Control → Llaves</strong> y registra tus claves (<span className="font-mono">GEMINI_API_KEY</span>, <span className="font-mono">GROQ_API_KEY</span>, <span className="font-mono">OPENAI_API_KEY</span>, <span className="font-mono">FRAMEO_API_KEY</span>, etc.). Se cifran localmente con AES-256-GCM o DPAPI/Keychain exclusivamente bajo tu <span className="font-mono">user_id</span>.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Server className="h-3.5 w-3.5 text-sky-500" />
                <span>Paso 3 · Parametriza N Webservices u Ollama Local</span>
              </div>
              <p>
                En <strong>Panel de Control → Proxy & Webservices</strong> configura cada API y pulsa <em>Guardar como nuevo conector</em>. Todos permanecen aislados (URL, modelo, cabeceras, proxy y llave propios) sin sobrescribirse ni mezclarse.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Plug className="h-3.5 w-3.5 text-fuchsia-500" />
                <span>Paso 4 · Conecta Frameo y tus servidores MCP privados</span>
              </div>
              <p>
                En <strong>Estudio → Gestión MCP</strong> añade Frameo, <span className="font-mono">gflow-cli</span> o cualquier servidor HTTP/SSE/STDIO. Al conectar, PiAgent descubre los modelos automáticamente y habilita una interfaz gráfica simple (formato, modelo y prompt) sin necesidad de editar JSON manualmente.
              </p>
            </div>
          </div>
        </section>

        {/* Dedicated Step-by-Step Google Flow MCP (gflow-cli) on PiAgent PC (.exe) */}
        <section className="pi-neon-card rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Plug className="h-4 w-4 text-sky-500" />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Guía paso a paso: Conectar Google Flow MCP (gflow-cli) en PiAgent PC (.exe)
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Windows 10/11 · Stdio o HTTP Local
            </span>
          </div>

          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Google Flow (Labs) se autentica con tu sesión real de Google Chrome mediante <span className="font-mono">ffroliva/gflow-cli</span>, no con una API key tradicional. Sigue estos 4 pasos en el mismo PC donde instalaste PiAgent <span className="font-mono">.exe</span>:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                1. Instalar uv y gflow-cli en PowerShell
              </p>
              <p>
                Abre Windows PowerShell y ejecuta el instalador de <span className="font-mono">uv</span>:
              </p>
              <pre className="overflow-x-auto rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-slate-100">
                powershell -ExecutionPolicy ByPass -c &quot;irm https://astral.sh/uv/install.ps1 | iex&quot;
              </pre>
              <p>Cierra y abre PowerShell de nuevo, luego instala <span className="font-mono">gflow-cli</span>:</p>
              <pre className="overflow-x-auto rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-slate-100">
                uv tool install --from git+https://github.com/ffroliva/gflow-cli gflow-cli
              </pre>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                2. Iniciar sesión con Google Flow en Chrome
              </p>
              <p>Vincula tu navegador Chrome donde tienes acceso a Google Flow:</p>
              <pre className="overflow-x-auto rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-slate-100">
                gflow auth login --browser chrome
              </pre>
              <p>Verifica que las cookies/sesión estén activas con:</p>
              <pre className="overflow-x-auto rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-slate-100">
                gflow auth status
              </pre>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                3A. Opción Recomendada en .exe: Conexión directa Stdio
              </p>
              <p>
                En PiAgent PC entra a <strong>Estudio → Servidores MCP → Registrar</strong> y pulsa{' '}
                <strong>Rellenar Stdio (gflow mcp run)</strong> (o escribe Tipo: <span className="font-mono">Stdio</span>, Comando:{' '}
                <span className="font-mono">gflow mcp run</span>). No requiere abrir terminales ni puertos extra.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                3B. Opción Alternativa: Servicio HTTP Local + Probar y Guardar
              </p>
              <p>
                Si prefieres mantenerlo en segundo plano, ejecuta en PowerShell{' '}
                <span className="font-mono">gflow serve --host 127.0.0.1 --port 8000</span> y en PiAgent conecta{' '}
                <span className="font-mono">http://127.0.0.1:8000/mcp</span> (<span className="font-mono">Streamable HTTP</span>). Pulsa{' '}
                <strong>Probar conexión → Guardar servidor MCP → Abrir en Ejecutor</strong> para usar formularios en español y descargar tus resultados en <span className="font-mono">.json</span>.
              </p>
            </div>
          </div>
        </section>

        {/* Architecture Diagrams Showcase (4 Visual Diagrams) */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <article className="pi-neon-card rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.loginVault}
              alt="Diagrama de login obligatorio para ejecución y bóveda cifrada aislada por usuario"
              fallbackTitle="Login y Bóveda Privada por Usuario"
              aspectClass="aspect-video"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400">
                <Lock className="h-3.5 w-3.5" />
                <span>Acceso controlado y privacidad total</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                01. Login automático al ejecutar y bóveda cifrada por cuenta
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Explorar vistas es público, pero cualquier ejecución (chat, voz, webservice, media o MCP) exige sesión iniciada y redirige a Perfil. Ningún secreto se sincroniza con Firestore ni se comparte entre cuentas registradas.
              </p>
            </div>
          </article>

          <article className="pi-neon-card rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.webservicesApis}
              alt="Diagrama de parametrización N-APIs independientes, Groq, Ollama y Proxy"
              fallbackTitle="Parametrización N-APIs y Selectores"
              aspectClass="aspect-video"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-sky-600 dark:text-sky-400">
                <Server className="h-3.5 w-3.5" />
                <span>Conectores aislados sin mezcla</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                02. N-APIs Webservice, Groq, Ollama y Proxy Corporativo
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Guarda múltiples conectores webservice sin alterar los existentes. Cuando integras <span className="font-mono">GROQ_API_KEY</span> o cualquier proveedor OpenAI-Compat, el selector de modelos del chat lo detecta y habilita automáticamente.
              </p>
            </div>
          </article>

          <article className="pi-neon-card rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.mcpFrameo}
              alt="Diagrama de conexiones Frameo, gflow-cli y servidores MCP privados en español"
              fallbackTitle="Frameo y MCP Privados en Español"
              aspectClass="aspect-video"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-fuchsia-600 dark:text-fuchsia-400">
                <Plug className="h-3.5 w-3.5" />
                <span>MCP privado · Español · Copiar y descargar</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                03. Multi-Servidores MCP, Latencia en Vivo y @Menciones en Chat
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Autoconfigura múltiples servidores MCP simultáneamente (Frameo, Google Flow, Manto, Hugging Face o locales) con monitor de latencia en tiempo real (<span className="font-mono">ms</span>), y menciónalos directamente con <span className="font-mono">@Alias</span> (ej. <span className="font-mono">@Frameo</span>, <span className="font-mono">@Manto</span>) en Conversación o Sala de Juntas para que AgentPi ejecute sus herramientas al instante.
              </p>
            </div>
          </article>

          <article className="pi-neon-card rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.desktopIsolation}
              alt="Diagrama de escritorio Windows .exe, instalador .bat y carriles multi-rol aislados"
              fallbackTitle="App Windows (.exe) y Carriles Multi-Rol"
              aspectClass="aspect-video"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <Monitor className="h-3.5 w-3.5" />
                <span>Electron Windows + 5 carriles por sesión</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                04. Instalador Windows (.bat / .exe) y actualización segura
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Genera el ejecutable nativo con el script <span className="font-mono">CREAR-INSTALADOR-EXE.bat</span> en Windows (que incrementa automáticamente la versión de PiAgent en cada compilación), conserva tus sesiones multi-rol aisladas y actualiza PiAgent sin perder tu bóveda cifrada.
              </p>
            </div>
          </article>
        </section>

        {/* Core Functions Visual Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <article className="pi-neon-subtle rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.memory}
              alt="Representación 3D del motor de memoria de auto-aprendizaje"
              fallbackTitle="Memoria de auto-aprendizaje"
              aspectClass="aspect-[4/3]"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-400">
                <Layers className="h-3.5 w-3.5" />
                <span>Categorías y redundancia configurable</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                Memoria de auto-aprendizaje privada
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Pi clasifica automáticamente recuerdos dentro de tu cuenta en Preferencias, Conocimiento, Técnico, Proyectos y Adaptación. Desde Perfil puedes elegir qué categorías sincronizar siempre con Cloud Firestore.
              </p>
            </div>
          </article>

          <article className="pi-neon-subtle rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.voice}
              alt="Representación 3D del módulo de voz multilingüe de baja latencia"
              fallbackTitle="Voz y multilingüe"
              aspectClass="aspect-[4/3]"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-400">
                <Mic className="h-3.5 w-3.5" />
                <span>Voz y texto en múltiples idiomas</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                Comandos de voz e indicador emocional
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Pulsa el micrófono (con sesión activa) para dictar de forma continua en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés con respaldo automático de transcripción en servidor si el navegador bloquea el reconocimiento local. Además, en el Panel de Control puedes alternar entre iconos superiores <strong>3D Metálico</strong> y <strong>Clásico Plano</strong>, disfrutando de una interfaz 100% responsive en móvil, tablet y escritorio.
              </p>
            </div>
          </article>
        </section>

        {/* Latest Capabilities Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <FileSpreadsheet className="h-4 w-4" />
              <span>Multimodal y Exportación</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Lectura de imágenes, PDF, TXT y CSV + Exportación Markdown
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Adjunta o arrastra imágenes, documentos PDF, archivos de texto (.txt) y tablas CSV al compositor para inspeccionarlos en detalle. Exporta chats a <span className="font-mono">.md</span> desde la barra lateral e importa o exporta proyectos de <strong>Mesa Redonda</strong> en <span className="font-mono">.json</span> y <span className="font-mono">.md</span> (desde Sala de Juntas o Perfil).
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Activity className="h-4 w-4" />
              <span>Telemetría y Latencia</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Gráfico de latencia en tiempo real (ms)
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Visualiza en el Panel de Control la latencia promedio y evolución por respuesta (ms) durante la sesión activa para comparar la velocidad entre Gemini, Groq, Ollama Local y servicios externos.
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Server className="h-4 w-4" />
              <span>Lector de Modelos Locales (.gguf / PC)</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Escaneo automático de modelos descargados en tu PC
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Desde Panel de Control → Ollama → Lector de Modelos Locales, PiAgent detecta archivos <span className="font-mono">.gguf</span> en Descargas, LM Studio, HuggingFace, GPT4All, Jan o carpetas elegidas y modelos Ollama/llama.cpp para activarlos en 1 clic sin mezclar conectores.
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Cloud className="h-4 w-4" />
              <span>Perfil y Redundancia Cloud</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Cloud Firestore selectivo y Bóveda AES-256-GCM
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Inicia sesión con Google para sincronizar sesiones, roles, memoria y parámetros de interfaz en Cloud Firestore (nunca API keys ni tokens), o bloquea tu cuenta localmente con frase de paso AES-256-GCM.
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <FileText className="h-4 w-4" />
              <span>Productividad por Comandos</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Atajos rápidos en el chat
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Usa <span className="font-mono text-slate-900 dark:text-white">@Alias</span> (ej. <span className="font-mono text-slate-900 dark:text-white">@Frameo</span> o <span className="font-mono text-slate-900 dark:text-white">@Manto</span>) para invocar herramientas MCP en Conversación o Sala de Juntas, <span className="font-mono text-slate-900 dark:text-white">/rol [nombre]</span> para cambiar carril, <span className="font-mono text-slate-900 dark:text-white">/memoria [dato]</span> o <span className="font-mono text-slate-900 dark:text-white">/limpiar</span>.
            </p>
          </div>
        </section>

        {/* Autonomous Deliverables: Corporate PDF, Direct PDF Docs & .ZIP Project Engine */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="pi-neon-card rounded-xl p-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-500" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Reporte PDF Corporativo
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {memories.length} mem · {roles.length} roles
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Genera desde aquí o desde la barra de <strong>Historial</strong> un informe ejecutivo PDF consolidando todas tus memorias (categorías, prioridad y refuerzos), métricas de latencia y desempeño por rol y resumen de Sala de Juntas.
            </p>
            <button
              type="button"
              disabled={downloadingReport}
              onClick={handleDownloadCorporateReport}
              className="pi-neon-subtle mt-1 inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{downloadingReport ? 'Generando...' : 'Descargar Reporte (.pdf)'}</span>
            </button>
          </div>

          <div className="pi-neon-card rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Documentación PDF Autónoma
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Cada respuesta en <strong>Conversación</strong> y cada entrega o acta en <strong>Sala de Juntas</strong> integra un botón directo <strong>Descargar PDF</strong> que formatea títulos, tablas, listas y código en un documento profesional listo para entregar.
            </p>
          </div>

          <div className="pi-neon-card rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2">
              <FileArchive className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Motor de Proyectos .ZIP
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Adjunta o arrastra un proyecto comprimido en <span className="font-mono">.zip</span>. PiAgent inspecciona el árbol de archivos, codifica o integra las mejoras respetando cada ruta y te entrega un botón <strong>Descargar Proyecto (.zip)</strong> (con opción de incluir <span className="font-mono">DOCUMENTACION_PIAGENT.pdf</span> dentro).
            </p>
          </div>
        </section>

        {/* New 3.2.8 Integrations & Exact Location Map */}
        <section className="pi-neon-card rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-500" />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Nuevas integraciones {PIAGENT_DISPLAY_VERSION} y dónde encontrar cada ajuste
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Regla: cada 3 compilaciones sube de versión
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="pi-neon-subtle rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Camera className="h-3.5 w-3.5 text-cyan-500 shrink-0" />
                <span>Cámara Asistente &amp; Autoridad CEO</span>
              </div>
              <p>
                <strong>Dónde:</strong> directo en <strong>Conversación</strong>, <strong>Mesa Redonda</strong>, <strong>Memoria</strong> o <strong>Panel → Voz</strong>. Envía <strong>audio con tu voz + cámara</strong> (o foto), habla de forma <strong>autónoma</strong>, investiga curiosidades y reconoce al <strong>CEO DiegoM</strong> guardando todo en memoria.
              </p>
            </div>

            <div className="rounded-lg border border-amber-300/70 bg-amber-50/50 p-3.5 space-y-1.5 dark:border-amber-500/35 dark:bg-amber-950/20">
              <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
                <EyeOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>SILENCIOSO (Vigilante Aislado)</span>
              </div>
              <p className="text-amber-900/85 dark:text-amber-100/85">
                <strong>Cómo funciona:</strong> vigila solo en segundo plano (oculta claves automáticamente) bajo la máscara <em>Documentador de Procesos</em>. <strong>Dónde:</strong> <strong>Memoria</strong>, banner de <strong>Roles</strong>, <strong>Panel → Voz</strong> o escribe en Chat: <code className="font-mono">&quot;Silencioso, entrégame el informe&quot;</code>.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <GitBranch className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                <span>GitHub Seguro &amp; Terminal CLI</span>
              </div>
              <p>
                <strong>Dónde:</strong> directo en <strong>Conversación</strong>, <strong>Mesa Redonda</strong> y <strong>Memoria</strong>. Clona con <code className="font-mono">shell: false</code>, audita exploits, repara código y entrega <code className="font-mono">.zip</code>. La <strong>Terminal CLI</strong> ejecuta comandos permitidos compartiendo la memoria principal del sistema.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <UserCheck className="h-3.5 w-3.5 text-violet-500 shrink-0" />
                <span>Perfilado &amp; Prompt Maestro</span>
              </div>
              <p>
                <strong>Dónde:</strong> <strong>Memoria</strong> o <strong>Panel de Control → Voz → Perfilado</strong>. Perfilado continuo de personalidad, fluidez vocal y profesión con generación de Prompt Maestro exportable en <code className="font-mono">.md</code>.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Mic className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                <span>Voz natural: velocidad, tono y perfiles</span>
              </div>
              <p>
                <strong>Dónde:</strong> <strong>Panel de Control → Ajustes → Voz e idioma</strong>. Presets <em>Estudio</em>, <em>Serena</em> y <em>Dinámica</em>, más controles de velocidad (<code className="font-mono">0.80x–1.35x</code>) y tono (<code className="font-mono">0.80–1.20</code>) preservando voz neuronal hiperrealista.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Terminal className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                <span>Supervisor PiAgent, CLI, MCP y Túnel</span>
              </div>
              <p>
                <strong>Mesa Redonda:</strong> Supervisor PiAgent asigna roles/tareas automáticamente y ejecuta <strong>PiAgentCLI</strong> con búfer asíncrono no bloqueante. Incluye entrega inline <strong>@MCP</strong>, <strong>Asset Bridge</strong>, escalado Chat→Junta, red 3D clicable, <strong>túnel cuántico (máx. 2 sesiones)</strong> y notificaciones push.
              </p>
            </div>
          </div>
        </section>

        {/* How to Update PiAgent Safely + Auto Versioning */}
        <section className="pi-neon-card rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-emerald-500" />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Cómo actualizar PiAgent correctamente (sin perder llaves, APIs ni datos)
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Versión actual: {PIAGENT_DISPLAY_VERSION}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Cada compilación o generación de instalador incrementa automáticamente la versión de PiAgent. Tus API keys (<span className="font-mono">vault.master.bin</span> / DPAPI), conectores Webservices, proyectos de Sala de Juntas y memoria se guardan fuera de la carpeta del programa para sobrevivir a cualquier actualización:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                1. Actualización automática (.exe)
              </p>
              <p>
                En escritorio entra a <strong>Perfil → Actualizaciones</strong>, pulsa <strong>Buscar actualizaciones</strong> y luego <strong>Descargar y reiniciar</strong>. Se actualiza el binario manteniendo intacto <span className="font-mono">%APPDATA%\PiAgent</span>.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                2. Nuevo instalador encima
              </p>
              <p>
                Ejecuta directamente el nuevo <span className="font-mono">PiAgent Setup X.Y.Z.exe</span> sin desinstalar manualmente ni borrar tu carpeta de perfil. Al abrirse, recupera tu sesión y conectores automáticamente.
              </p>
            </div>

            <div className="pi-neon-subtle rounded-lg p-4 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                3. Desde código + CREAR-INSTALADOR-EXE.bat
              </p>
              <p>
                Opcionalmente exporta tu respaldo en <strong>Perfil</strong>, actualiza el código (<span className="font-mono">git pull</span> conservando <span className="font-mono">.env.local</span>) y ejecuta <span className="font-mono">CREAR-INSTALADOR-EXE.bat</span>: sube la versión automáticamente y compila el nuevo <span className="font-mono">.exe</span> en <span className="font-mono">release\</span>.
              </p>
            </div>
          </div>
        </section>

        {/* Footer PDF CTA */}
        <section className="pi-neon-surface rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Shield className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              El manual PDF de 12 páginas se genera localmente en tu navegador con arquitectura actual, Sala de Juntas, Supervisor PiAgent, PiAgentCLI, Red Neuronal 3D clicable, GitHub Seguro, Cámara Asistente, SILENCIOSO aislado, Túnel Cuántico y guía de actualización segura.
            </span>
          </div>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloading}
            className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
          >
            {downloading ? 'Generando...' : `Descargar Manual_${PIAGENT_DISPLAY_VERSION.replace(/\s+/g, '_')}.pdf`}
          </button>
        </section>
      </div>
    </div>
  );
}
