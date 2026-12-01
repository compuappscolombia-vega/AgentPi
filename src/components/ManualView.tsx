import { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Cloud,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Mic,
  Server,
  Shield,
} from 'lucide-react';
import { generatePiManualPdf, PI_ASSETS } from '../lib/pdfManualGenerator';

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

export function ManualView({ logoSrc }: { logoSrc?: string }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadedOnce, setDownloadedOnce] = useState(false);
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

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-4 sm:p-8 dark:bg-slate-950">
      <div className="mx-auto max-w-5xl space-y-10">
        {/* Header & Primary PDF Export CTA */}
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-slate-200 pb-6 dark:border-slate-800">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <BookOpen className="h-3.5 w-3.5" />
              <span>Documentación oficial actualizada</span>
              <span aria-hidden="true">·</span>
              <span>Pi Agent</span>
            </div>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Manual de instrucciones y uso de Pi Agent
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Guía completa de la interfaz adaptativa por rol, análisis multimodal (imágenes, PDF, TXT y CSV), motores Gemini / Ollama / Proxy, exportación a Markdown, memoria de auto-aprendizaje y redundancia selectiva en Cloud Firestore.
            </p>
          </div>

          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            {downloadedOnce && !downloading ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>
              {downloading ? 'Generando PDF ilustrado...' : 'Descargar manual en PDF'}
            </span>
          </button>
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
                Emblema arquitectónico en titanio cepillado y cristal zafiro que simboliza precisión matemática y adaptabilidad continua.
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
                Interfaz adaptable por rol y panel personalizable
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Al asignar un rol, Pi transforma la retícula del lienzo, el color de acento y sus instrucciones. En el panel derecho puedes alternar entre Control, Ollama Local y Proxy/Webservices, además de reordenar u ocultar módulos.
              </p>
            </div>
          </div>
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
                Memoria de auto-aprendizaje
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Pi clasifica automáticamente recuerdos en Preferencias, Conocimiento, Técnico, Proyectos y Adaptación, reforzando patrones repetidos. Desde Perfil puedes elegir qué categorías sincronizar siempre con Cloud Firestore.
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
                Pulsa Voz para dictar con latencia mínima en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés. Cada mensaje incluye además un indicador visual de tono (Positivo, Analítico, Cercano, Urgente, Crítico o Neutral).
              </p>
            </div>
          </article>
        </section>

        {/* Latest Capabilities Grid: Multimodal, Ollama/Proxy, Cloud Persistence, Markdown */}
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
              Adjunta o arrastra imágenes, documentos PDF, archivos de texto (.txt) y tablas CSV al compositor para que Pi los analice con vista previa interactiva. Desde la barra lateral puedes exportar cualquier sesión completa a un archivo <span className="font-mono">.md</span> con toda la metadata del rol.
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Server className="h-4 w-4" />
              <span>Ollama, Proxy Corporativo y Webservices</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Detección de modelos, Bearer API Key y Proxy
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Prueba tu servidor Ollama local, detecta modelos vía <span className="font-mono">/api/tags</span>, cámbialos dinámicamente y monitorea el punto de estado en vivo cada 10s (verde, rojo, naranja). Incluye soporte <span className="font-mono">OLLAMA_API_KEY</span>, proxy corporativo y webservices (LM Studio, OpenWebUI, OpenAI-Compat, REST).
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Activity className="h-4 w-4" />
              <span>Telemetría de Sesión</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Gráfico de latencia en tiempo real (ms)
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Visualiza en el Panel de Control la latencia promedio y la evolución por respuesta (ms) durante la sesión activa para comparar la velocidad entre Gemini, Ollama Local y servicios externos.
            </p>
          </div>

          <div className="pi-neon-surface rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
              <Cloud className="h-4 w-4" />
              <span>Perfil y Persistencia de Datos</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Redundancia selectiva en Cloud Firestore y Bóveda AES-256-GCM
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Inicia sesión con Google para respaldar sesiones y elige en <strong className="font-medium">Persistencia de Datos</strong> qué categorías de memoria (ej. Preferencias, Conocimiento, Técnico) sincronizar siempre con Cloud Firestore, manteniendo cifrado AES-256-GCM y respaldo JSON local.
            </p>
          </div>
        </section>

        {/* Step-by-Step Operational Guide */}
        <section className="pi-neon-surface rounded-xl p-6 space-y-6">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-slate-500" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Guía paso a paso de operación
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                01. Asignar hasta 5 roles independientes por sesión
              </h3>
              <p>
                En la barra superior del chat puedes añadir hasta 5 roles distintos (predefinidos o creados al instante). Cada rol mantiene su propio historial aislado para que Pi nunca mezcle contextos entre ellos.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                02. Analizar archivos y exportar conversaciones
              </h3>
              <p>
                Adjunta imágenes, PDF, TXT o CSV desde el compositor y haz clic sobre ellos para inspeccionarlos en detalle. Cuando necesites archivar una sesión, pulsa «Exportar chat (.md)» en la barra lateral.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                03. Configurar Ollama, Proxy y Redundancia Cloud
              </h3>
              <p>
                En modo gratuito usa <span className="font-mono">GEMINI_API_KEY</span> o Ollama Local; con API de pago amplías cuota manteniendo persistencia total. En Perfil → Persistencia de Datos define qué categorías respaldar en Cloud Firestore.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                04. Comandos rápidos de productividad
              </h3>
              <p>
                Escribe <span className="font-mono text-slate-900 dark:text-white">/rol [nombre]</span> para cambiar o crear un rol al instante, <span className="font-mono text-slate-900 dark:text-white">/memoria [dato]</span> para fijar un recuerdo o <span className="font-mono text-slate-900 dark:text-white">/limpiar</span> para reiniciar la vista.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 flex flex-wrap items-center justify-between gap-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Shield className="h-3.5 w-3.5 text-emerald-600" />
              <span>El manual PDF de 6 páginas se genera localmente en tu navegador con todas las ilustraciones incluidas.</span>
            </div>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              {downloading ? 'Generando...' : 'Descargar Manual_Agent.pdf'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
