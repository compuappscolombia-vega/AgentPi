import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { apiFetch } from '../lib/activeUserSession';
import type { MemoryCategory, PiControlConfig } from '../types/pi';

interface CameraAssistantPanelProps {
  config: PiControlConfig;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onSpeakAlert: (text: string) => void;
  onAddMemory: (content: string, category: MemoryCategory, importance: number) => void;
  onSendResearchToChat: (promptText: string) => void;
  onRequireAuth?: (reason: string) => boolean;
}

interface VisionFeedback {
  observation: string;
  issueDetected: boolean;
  spokenAlert: string;
  learnedConcept: string;
  suggestedResearch: string;
  timestamp: number;
}

function describeCameraError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied/i.test(msg)) {
    return 'Permiso de cámara bloqueado por el navegador o la ventana actual. Permite la cámara en el icono del candado/cámara de la barra de direcciones (o abre la app en una pestaña nueva) y pulsa «Reintentar». También puedes usar «Subir / tomar foto» abajo.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se detectó ninguna cámara conectada en este dispositivo. Puedes usar «Subir / tomar foto» para analizar imágenes igualmente.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'La cámara está siendo usada por otra aplicación (Zoom, Teams, etc.). Ciérrala e inténtalo de nuevo, o usa «Subir / tomar foto».';
  }
  if (name === 'SecurityError' || /permissions policy|feature policy|secure/i.test(msg)) {
    return 'Este entorno restringe el acceso en vivo a la cámara por política de seguridad del marco. Abre PiAgent en ventana propia o usa «Subir / tomar foto».';
  }
  return `No se pudo iniciar la cámara (${name || 'error desconocido'}). Verifica los permisos del navegador o usa «Subir / tomar foto».`;
}

export function CameraAssistantPanel({
  config,
  onUpdateConfig,
  onSpeakAlert,
  onAddMemory,
  onSendResearchToChat,
  onRequireAuth,
}: CameraAssistantPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const intervalRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [autoMonitor, setAutoMonitor] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [snapshotPreview, setSnapshotPreview] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<VisionFeedback | null>(null);
  const [newPrincipal, setNewPrincipal] = useState('');

  const principals =
    config.authorizedPrincipals && config.authorizedPrincipals.length > 0
      ? config.authorizedPrincipals
      : ['Director General CEO DiegoM', 'Diego Monroy'];

  const stopCamera = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    if (onRequireAuth && !onRequireAuth('activar la cámara de asistencia visual')) return;
    if (startingCamera) return;
    setError(null);
    setSnapshotPreview(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(
        'Este navegador o dispositivo no expone cámara en vivo (requiere HTTPS o localhost). Usa «Subir / tomar foto» abajo.',
      );
      return;
    }

    setStartingCamera(true);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (firstErr) {
        const firstName = firstErr instanceof Error ? firstErr.name : '';
        if (firstName === 'OverconstrainedError' || firstName === 'NotFoundError' || firstName === 'TypeError') {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw firstErr;
        }
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
    } catch (err) {
      setError(describeCameraError(err));
    } finally {
      setStartingCamera(false);
    }
  };

  const analyzeDataUrl = useCallback(
    async (dataUrl: string, mimeType: string, customQuestion?: string) => {
      setAnalyzing(true);
      setError(null);
      try {
        const res = await apiFetch('/api/vision/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: dataUrl,
            mimeType,
            authorizedPrincipal: principals.join(', '),
            recentContext: feedback?.observation || '',
            question: customQuestion || '',
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          observation?: string;
          issueDetected?: boolean;
          spokenAlert?: string;
          learnedConcept?: string;
          suggestedResearch?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Error HTTP ${res.status}`);
        }
        const next: VisionFeedback = {
          observation: data.observation || '',
          issueDetected: Boolean(data.issueDetected),
          spokenAlert: data.spokenAlert || '',
          learnedConcept: data.learnedConcept || '',
          suggestedResearch: data.suggestedResearch || '',
          timestamp: Date.now(),
        };
        setFeedback(next);

        if (next.issueDetected && next.spokenAlert) {
          onSpeakAlert(next.spokenAlert);
        }
        if (next.learnedConcept) {
          onAddMemory(`[Visión cámara] ${next.learnedConcept}`, 'conocimiento', 4);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error analizando imagen.');
      } finally {
        setAnalyzing(false);
      }
    },
    [feedback?.observation, onAddMemory, onSpeakAlert, principals],
  );

  const captureAndAnalyze = useCallback(
    async (customQuestion?: string) => {
      if (!videoRef.current || !cameraActive || analyzing) return;
      const video = videoRef.current;
      if (video.videoWidth === 0 || video.videoHeight === 0) return;

      const canvas = canvasRef.current || document.createElement('canvas');
      canvasRef.current = canvas;
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      await analyzeDataUrl(dataUrl, 'image/jpeg', customQuestion);
    },
    [analyzeDataUrl, analyzing, cameraActive],
  );

  const handlePhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onRequireAuth && !onRequireAuth('analizar una foto con el asistente visual')) return;
    if (!file.type.startsWith('image/')) {
      setError('Selecciona un archivo de imagen válido (JPG, PNG, WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      stopCamera();
      setSnapshotPreview(dataUrl);
      void analyzeDataUrl(dataUrl, file.type || 'image/jpeg', question.trim());
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (!cameraActive || !autoMonitor) return;
    intervalRef.current = window.setInterval(() => {
      void captureAndAnalyze();
    }, 14000);
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [autoMonitor, cameraActive, captureAndAnalyze]);

  const handleAddPrincipal = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPrincipal.trim();
    if (!clean || principals.includes(clean)) return;
    onUpdateConfig({ authorizedPrincipals: [...principals, clean] });
    setNewPrincipal('');
  };

  const handleRemovePrincipal = (name: string) => {
    if (principals.length <= 1) return;
    onUpdateConfig({ authorizedPrincipals: principals.filter((p) => p !== name) });
  };

  return (
    <div className="pi-neon-card rounded-xl p-4 sm:p-5 space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handlePhotoFile}
      />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-cyan-300 dark:bg-cyan-500/15">
              <Camera className="h-4 w-4" />
            </span>
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Asistente Visual con Cámara &amp; Control de Autoridad
            </h3>
            {cameraActive && (
              <span className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-200">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                Cámara activa
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Observa tu entorno solo cuando tú la activas, aprende conceptos en memoria local, avisa por voz si algo está mal y obedece únicamente a los titulares autorizados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoMonitor}
              onChange={(e) => setAutoMonitor(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>Auto-vigilar cada 14s</span>
          </label>
          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ImagePlus className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Subir / tomar foto</span>
          </button>
          {cameraActive ? (
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <CameraOff className="h-3.5 w-3.5" />
              <span>Detener cámara</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={startingCamera}
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-cyan-600 dark:hover:bg-cyan-500"
            >
              {startingCamera ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
              <span>{startingCamera ? 'Solicitando permiso...' : 'Activar cámara'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Live Preview or Snapshot Fallback */}
        <div className="space-y-2">
          <div className="relative aspect-video overflow-hidden rounded-lg border border-slate-300 bg-slate-950 dark:border-slate-800">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
            />
            {!cameraActive && snapshotPreview && (
              <img
                src={snapshotPreview}
                alt="Captura seleccionada para análisis visual"
                className="absolute inset-0 h-full w-full object-contain bg-slate-950"
              />
            )}
            {!cameraActive && !snapshotPreview && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-slate-400">
                <CameraOff className="h-6 w-6 opacity-60" />
                <span>Cámara apagada. Pulsa «Activar cámara» (con permiso del navegador) o usa «Subir / tomar foto».</span>
              </div>
            )}
          </div>

          {(cameraActive || snapshotPreview) && (
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Preguntar sobre lo que ve la cámara o foto..."
                className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  if (cameraActive) {
                    void captureAndAnalyze(question.trim());
                  } else if (snapshotPreview) {
                    const mimeMatch = snapshotPreview.match(/^data:([^;]+);/);
                    void analyzeDataUrl(
                      snapshotPreview,
                      mimeMatch?.[1] || 'image/jpeg',
                      question.trim(),
                    );
                  }
                  setQuestion('');
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-600 dark:hover:bg-cyan-500 shrink-0"
              >
                {analyzing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>Analizar ahora</span>
              </button>
            </div>
          )}
        </div>

        {/* Authority List + Latest Observation */}
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span>Autoridades parametrizadas (a quién obedece PiAgent)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {principals.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                >
                  <span>{name}</span>
                  {principals.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Quitar ${name}`}
                      onClick={() => handleRemovePrincipal(name)}
                      className="text-emerald-700 hover:text-rose-600 dark:text-emerald-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <form onSubmit={handleAddPrincipal} className="flex gap-1.5 pt-1">
              <input
                type="text"
                value={newPrincipal}
                onChange={(e) => setNewPrincipal(e.target.value)}
                placeholder="Añadir persona autorizada..."
                className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!newPrincipal.trim()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <Plus className="h-3 w-3" />
                <span>Añadir</span>
              </button>
            </form>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200 space-y-2">
              <p className="leading-relaxed">{error}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-400/60 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100 dark:bg-rose-950 dark:text-rose-100"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Reintentar cámara</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-600"
                >
                  <ImagePlus className="h-3 w-3" />
                  <span>Subir / tomar foto</span>
                </button>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                feedback.issueDetected
                  ? 'border-amber-400 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/30'
                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/70'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {feedback.issueDetected ? 'Alerta visual detectada' : 'Observación reciente'}
                </span>
                <span>{new Date(feedback.timestamp).toLocaleTimeString()}</span>
              </div>
              <p className="text-slate-800 dark:text-slate-100">{feedback.observation}</p>
              {feedback.spokenAlert && (
                <button
                  type="button"
                  onClick={() => onSpeakAlert(feedback.spokenAlert)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:underline dark:text-amber-300"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Repetir alerta hablada</span>
                </button>
              )}
              {feedback.suggestedResearch && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSendResearchToChat(
                        `Investiga nuevas tecnologías y mejores prácticas sobre: ${feedback.suggestedResearch}. Evalúa cómo beneficia a la compañía.`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded bg-cyan-600/15 px-2 py-1 text-[11px] font-medium text-cyan-800 hover:bg-cyan-600/25 dark:text-cyan-200"
                  >
                    <Search className="h-3 w-3" />
                    <span>Investigar en Chat: {feedback.suggestedResearch}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
