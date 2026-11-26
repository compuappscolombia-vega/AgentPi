import { useState } from 'react';
import { BookOpen, CheckCircle2, Download, FileText, Layers, Mic, Shield } from 'lucide-react';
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

export function ManualView() {
  const [downloading, setDownloading] = useState(false);
  const [downloadedOnce, setDownloadedOnce] = useState(false);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await generatePiManualPdf();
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
              <span>Documentación oficial</span>
              <span aria-hidden="true">·</span>
              <span>Agente Pi 3.1416</span>
            </div>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Manual de instrucciones y uso de Pi
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Guía visual interactiva de la interfaz adaptativa por rol, gestión de hasta 5 roles independientes, memoria de auto-aprendizaje y comandos de voz. Descarga la versión ilustrada en PDF cuando lo necesites.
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
              src={PI_ASSETS.logo}
              alt="Emblema 3D fotorrealista del Agente Pi 3.1416"
              fallbackTitle="Pi 3.1416"
              aspectClass="aspect-square"
            />
            <div className="mt-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Identidad Pi (3.1416)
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
                Al asignar un rol, Pi transforma sutilmente la retícula del lienzo, el color de acento y el enfoque de sus respuestas. Puedes reordenar u ocultar cualquier módulo desde el botón Personalizar del panel derecho.
              </p>
            </div>
          </div>
        </section>

        {/* Core Functions Visual Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <article className="pi-neon-subtle rounded-xl p-5 space-y-4">
            <ResilientPhoto
              src={PI_ASSETS.memory}
              alt="Representación 3D del motor de memoria local de auto-aprendizaje"
              fallbackTitle="Memoria de auto-aprendizaje"
              aspectClass="aspect-[4/3]"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-400">
                <Layers className="h-3.5 w-3.5" />
                <span>Aprendizaje continuo 100% local</span>
              </div>
              <h3 className="mt-1.5 font-display text-lg font-semibold text-slate-900 dark:text-white">
                Memoria de auto-aprendizaje
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Pi analiza cada conversación para extraer preferencias de estilo, proyectos en curso y correcciones que hagas. Cuando detecta un hábito recurrente, lo refuerza automáticamente para adaptarse mejor a tu forma de trabajar.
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
                En la barra superior del chat puedes añadir hasta 5 roles distintos (predefinidos o creados al instante). Cada rol mantiene su propio historial aislado para que Pi nunca mezcle contextos ni personalidades entre ellos.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                02. Cambiar de rol al crear una nueva sesión
              </h3>
              <p>
                Al abrir una nueva sesión puedes seleccionar el rol inicial directamente en la pantalla de bienvenida o usar el selector rápido «Nueva sesión con…» para comenzar de inmediato con la perspectiva deseada.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                03. Consistencia persistente y privacidad local
              </h3>
              <p>
                Todas tus sesiones, roles y preferencias del panel de control se sincronizan automáticamente en la bóveda local IndexedDB del navegador con copia síncrona de respaldo, sin usar Firestore ni nube externa.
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
              <span>El archivo PDF se genera localmente en tu navegador con todas las ilustraciones incluidas.</span>
            </div>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              {downloading ? 'Generando...' : 'Descargar Manual_Agente_Pi_31416.pdf'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
