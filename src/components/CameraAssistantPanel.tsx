import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Compass,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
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
  transcript: string;
  recognizedPerson: string;
  environment: string;
  observation: string;
  issueDetected: boolean;
  curiosityQuestion: string;
  spokenReply: string;
  shouldSpeak: boolean;
  learnedConcept: string;
  suggestedResearch: string;
  timestamp: number;
}

interface CameraTurn {
  id: string;
  role: 'user' | 'assistant';
  source: 'audio' | 'text' | 'autonomo';
  text: string;
  curiosityQuestion?: string;
  recognizedPerson?: string;
  timestamp: number;
}

function describeCameraError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied/i.test(msg)) {
    return 'Permiso de cámara bloqueado por el navegador o la ventana actual. Permite la cámara en el icono del candado/cámara de la barra de direcciones (o abre la app en una pestaña nueva) y pulsa «Reintentar». También puedes usar «Subir / tomar foto» abajo.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se detectó ninguna cámara conectada en este dispositivo. Puedes usar «Subir / tomar foto» o hablar por audio igualmente.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'La cámara está siendo usada por otra aplicación (Zoom, Teams, etc.). Ciérrala e inténtalo de nuevo, o usa «Subir / tomar foto».';
  }
  if (name === 'SecurityError' || /permissions policy|feature policy|secure/i.test(msg)) {
    return 'Este entorno restringe el acceso en vivo a la cámara por política de seguridad del marco. Abre PiAgent en ventana propia o usa «Subir / tomar foto».';
  }
  return `No se pudo iniciar la cámara (${name || 'error desconocido'}). Verifica los permisos del navegador o usa «Subir / tomar foto».`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c)) {
      return c;
    }
  }
  return '';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('No se pudo leer el archivo multimedia.'));
    reader.readAsDataURL(blob);
  });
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

  const micStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const lastSpokenRef = useRef<string>('');
  const lastLearnedRef = useRef<string>('');

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [autonomousVoice, setAutonomousVoice] = useState(true);
  const [curiosityMode, setCuriosityMode] = useState(true);
  const [intervalSec, setIntervalSec] = useState<number>(18);
  const [analyzing, setAnalyzing] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [snapshotPreview, setSnapshotPreview] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<VisionFeedback | null>(null);
  const [turns, setTurns] = useState<CameraTurn[]>([]);
  const [newPrincipal, setNewPrincipal] = useState('');
  const [ownerHintDraft, setOwnerHintDraft] = useState(config.ownerRecognitionHint || '');

  useEffect(() => {
    setOwnerHintDraft(config.ownerRecognitionHint || '');
  }, [config.ownerRecognitionHint]);

  const principals =
    config.authorizedPrincipals && config.authorizedPrincipals.length > 0
      ? config.authorizedPrincipals
      : ['Director General CEO DiegoM', 'Diego Monroy'];

  const stopAudioRecordingTracks = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    recorderRef.current = null;
    setRecordingAudio(false);
    setRecordSeconds(0);
  }, []);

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
    return () => {
      stopCamera();
      stopAudioRecordingTracks();
    };
  }, [stopAudioRecordingTracks, stopCamera]);

  const captureFrameDataUrl = useCallback((): { dataUrl: string; mimeType: string } | null => {
    if (cameraActive && videoRef.current) {
      const video = videoRef.current;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const canvas = canvasRef.current || document.createElement('canvas');
        canvasRef.current = canvas;
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          return { dataUrl: canvas.toDataURL('image/jpeg', 0.72), mimeType: 'image/jpeg' };
        }
      }
    }
    if (snapshotPreview) {
      const mimeMatch = snapshotPreview.match(/^data:([^;]+);/);
      return { dataUrl: snapshotPreview, mimeType: mimeMatch?.[1] || 'image/jpeg' };
    }
    return null;
  }, [cameraActive, snapshotPreview]);

  const sendMultimodalTurn = useCallback(
    async (opts: {
      imageDataUrl?: string;
      imageMimeType?: string;
      audioDataUrl?: string;
      audioMimeType?: string;
      customQuestion?: string;
      autonomous?: boolean;
      forceSpeak?: boolean;
    }) => {
      if (analyzing) return;
      const frame =
        opts.imageDataUrl
          ? { dataUrl: opts.imageDataUrl, mimeType: opts.imageMimeType || 'image/jpeg' }
          : captureFrameDataUrl();

      if (!frame && !opts.audioDataUrl && !opts.customQuestion?.trim()) {
        return;
      }

      setAnalyzing(true);
      setError(null);
      try {
        const res = await apiFetch('/api/vision/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: frame?.dataUrl || '',
            mimeType: frame?.mimeType || 'image/jpeg',
            audioBase64: opts.audioDataUrl || '',
            audioMimeType: opts.audioMimeType || 'audio/webm',
            authorizedPrincipal: principals.join(', '),
            ownerRecognitionHint: ownerHintDraft.trim(),
            recentContext: [feedback?.environment, feedback?.observation, lastSpokenRef.current]
              .filter(Boolean)
              .join(' | ')
              .slice(0, 420),
            question: opts.customQuestion?.trim() || '',
            autonomousMode: Boolean(opts.autonomous),
            curiosityMode,
            conversationHistory: turns.slice(-6).map((t) => ({
              role: t.role,
              text: t.text,
            })),
          }),
        });

        const data = (await res.json()) as Partial<VisionFeedback> & {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Error HTTP ${res.status}`);
        }

        const next: VisionFeedback = {
          transcript: data.transcript || '',
          recognizedPerson: data.recognizedPerson || 'Sesión autenticada del titular',
          environment: data.environment || '',
          observation: data.observation || '',
          issueDetected: Boolean(data.issueDetected),
          curiosityQuestion: data.curiosityQuestion || '',
          spokenReply: data.spokenReply || '',
          shouldSpeak: Boolean(data.shouldSpeak),
          learnedConcept: data.learnedConcept || '',
          suggestedResearch: data.suggestedResearch || '',
          timestamp: Date.now(),
        };
        setFeedback(next);

        const newTurns: CameraTurn[] = [];
        if (opts.audioDataUrl) {
          newTurns.push({
            id: `u_${Date.now()}_a`,
            role: 'user',
            source: 'audio',
            text: next.transcript || '(Audio enviado sin transcripción clara)',
            timestamp: Date.now(),
          });
        } else if (opts.customQuestion?.trim()) {
          newTurns.push({
            id: `u_${Date.now()}_t`,
            role: 'user',
            source: 'text',
            text: opts.customQuestion.trim(),
            timestamp: Date.now(),
          });
        }

        if (next.spokenReply || next.observation) {
          newTurns.push({
            id: `p_${Date.now()}`,
            role: 'assistant',
            source: opts.autonomous ? 'autonomo' : opts.audioDataUrl ? 'audio' : 'text',
            text: next.spokenReply || next.observation,
            curiosityQuestion: next.curiosityQuestion || undefined,
            recognizedPerson: next.recognizedPerson,
            timestamp: Date.now(),
          });
        }
        if (newTurns.length > 0) {
          setTurns((prev) => [...prev, ...newTurns].slice(-12));
        }

        const speechText = next.spokenReply.trim();
        const isRepeat =
          opts.autonomous &&
          speechText &&
          speechText.toLowerCase() === lastSpokenRef.current.toLowerCase();

        if (
          speechText &&
          !isRepeat &&
          (opts.forceSpeak || Boolean(opts.audioDataUrl) || Boolean(opts.customQuestion) || next.issueDetected || (autonomousVoice && next.shouldSpeak))
        ) {
          lastSpokenRef.current = speechText;
          onSpeakAlert(speechText);
        }

        if (
          next.learnedConcept.trim() &&
          next.learnedConcept.trim().toLowerCase() !== lastLearnedRef.current.toLowerCase()
        ) {
          lastLearnedRef.current = next.learnedConcept.trim();
          onAddMemory(`[Visión cámara] ${next.learnedConcept.trim()}`, 'conocimiento', 4);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error analizando cámara y audio.');
      } finally {
        setAnalyzing(false);
      }
    },
    [
      analyzing,
      autonomousVoice,
      captureFrameDataUrl,
      curiosityMode,
      feedback?.environment,
      feedback?.observation,
      onAddMemory,
      onSpeakAlert,
      ownerHintDraft,
      principals,
      turns,
    ],
  );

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
      lastSpokenRef.current = '';

      // Kick off an immediate friendly autonomous greeting/observation once video frames arrive
      window.setTimeout(() => {
        if (streamRef.current) {
          void sendMultimodalTurn({ autonomous: true, forceSpeak: autonomousVoice });
        }
      }, 1100);
    } catch (err) {
      setError(describeCameraError(err));
    } finally {
      setStartingCamera(false);
    }
  };

  const toggleAudioRecording = async () => {
    if (onRequireAuth && !onRequireAuth('enviar audio a PiAgent desde la cámara')) return;
    if (recordingAudio && recorderRef.current) {
      recorderRef.current.stop();
      return;
    }
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('Tu navegador no soporta grabación de audio directa. Escribe tu pregunta en el campo de texto.');
      return;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = micStream;
      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(micStream, { mimeType })
        : new MediaRecorder(micStream);
      audioChunksRef.current = [];
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        stopAudioRecordingTracks();
        if (blob.size < 200) return;
        void blobToDataUrl(blob).then((audioDataUrl) => {
          void sendMultimodalTurn({
            audioDataUrl,
            audioMimeType: finalMime,
            customQuestion: question.trim(),
            forceSpeak: true,
          });
          setQuestion('');
        });
      };

      recorder.start();
      setRecordingAudio(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopAudioRecordingTracks();
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Permítelo en la barra de direcciones para enviar audio a PiAgent.'
          : 'No se pudo iniciar el micrófono. Verifica que no esté ocupado por otra app.',
      );
    }
  };

  const handlePhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onRequireAuth && !onRequireAuth('analizar una foto con el asistente visual')) return;
    if (!file.type.startsWith('image/')) {
      setError('Selecciona un archivo de imagen válido (JPG, PNG, WebP).');
      return;
    }
    try {
      const dataUrl = await blobToDataUrl(file);
      if (!dataUrl) return;
      stopCamera();
      setSnapshotPreview(dataUrl);
      void sendMultimodalTurn({
        imageDataUrl: dataUrl,
        imageMimeType: file.type || 'image/jpeg',
        customQuestion: question.trim(),
        forceSpeak: autonomousVoice,
      });
    } catch {
      setError('No se pudo cargar la foto seleccionada.');
    }
  };

  // Autonomous curiosity & monitoring loop (speaks even without user typing!)
  useEffect(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (!cameraActive || !autonomousVoice || recordingAudio) return;
    intervalRef.current = window.setInterval(() => {
      void sendMultimodalTurn({ autonomous: true });
    }, intervalSec * 1000);
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [autonomousVoice, cameraActive, intervalSec, recordingAudio, sendMultimodalTurn]);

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

  const saveOwnerHint = () => {
    onUpdateConfig({ ownerRecognitionHint: ownerHintDraft.trim() });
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

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-cyan-300 dark:bg-cyan-500/15">
              <Camera className="h-4 w-4" />
            </span>
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Asistente Visual con Cámara, Audio y Voz Autónoma
            </h3>
            {cameraActive && (
              <span className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-200">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                En vivo
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Envía audio con tu voz mientras PiAgent ve el entorno, responde con voz hiperrealista natural, reconoce al titular autorizado, toma la iniciativa hablando por su cuenta y hace preguntas para aprender qué es, cómo funciona y dónde se usa lo que observa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

      {/* Autonomy & Curiosity Controls Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-cyan-500/25 bg-cyan-50/50 px-3 py-2 text-[11px] dark:border-cyan-500/20 dark:bg-cyan-950/20">
        <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={autonomousVoice}
            onChange={(e) => setAutonomousVoice(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-cyan-600"
          />
          <span>Voz autónoma (hablar sin escribirle)</span>
        </label>

        <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={curiosityMode}
            onChange={(e) => setCuriosityMode(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-cyan-600"
          />
          <span>Curiosidad activa (preguntar qué es, cómo y dónde)</span>
        </label>

        <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>Cada:</span>
          <select
            aria-label="Frecuencia de observación autónoma"
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value={12}>12s</option>
            <option value={18}>18s</option>
            <option value={30}>30s</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Live Video / Snapshot + Audio & Text Controls */}
        <div className="space-y-2.5">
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
                <span>
                  Cámara apagada. Pulsa «Activar cámara», «Subir / tomar foto» o «Hablar con Pi (Audio)» para conversar.
                </span>
              </div>
            )}
            {analyzing && (
              <div className="absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-md bg-slate-950/85 px-2.5 py-1 text-[11px] font-medium text-cyan-200 border border-cyan-500/40">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Observando y pensando...</span>
              </div>
            )}
          </div>

          {/* Primary Voice + Explore Action Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={analyzing}
              onClick={() => void toggleAudioRecording()}
              className={`flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                recordingAudio
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-cyan-600 text-white hover:bg-cyan-500'
              }`}
            >
              {recordingAudio ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="tabular-nums">
                    Enviar audio ({recordSeconds}s)
                  </span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>Hablar con Pi (Audio + Cámara)</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={analyzing || (!cameraActive && !snapshotPreview)}
              onClick={() =>
                void sendMultimodalTurn({ autonomous: true, forceSpeak: true })
              }
              title="Hace que PiAgent observe el entorno ahora y hable con una pregunta o comentario curioso"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <Compass className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Explorar y preguntar</span>
            </button>
          </div>

          {/* Text input accompanying frame/audio */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!question.trim() && !cameraActive && !snapshotPreview) return;
              void sendMultimodalTurn({
                customQuestion: question.trim(),
                forceSpeak: true,
              });
              setQuestion('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="O escribe algo para que PiAgent te responda hablando..."
              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={analyzing || (!question.trim() && !cameraActive && !snapshotPreview)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600 shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Enviar</span>
            </button>
          </form>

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
        </div>

        {/* Right: Authority & Recognition + Environment Readout + Mini Conversation */}
        <div className="space-y-3">
          {/* Owner Recognition & Authorized Principals */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span>Autoridades y reconocimiento del titular</span>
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

            <form onSubmit={handleAddPrincipal} className="flex gap-1.5">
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

            <div className="pt-1 space-y-1">
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                Pistas para reconocer al titular y su espacio (opcional, se guarda):
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={ownerHintDraft}
                  onChange={(e) => setOwnerHintDraft(e.target.value)}
                  onBlur={saveOwnerHint}
                  placeholder="Ej. CEO Diego Monroy, usa gafas, escritorio oscuro con 2 monitores..."
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={saveOwnerHint}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>

          {/* Latest Environment & Recognition Snapshot */}
          {feedback && (
            <div
              className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                feedback.issueDetected
                  ? 'border-amber-400 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/30'
                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/70'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                  <UserCheck className="h-3.5 w-3.5" />
                  {feedback.recognizedPerson}
                </span>
                <span className="text-slate-400 tabular-nums">
                  {new Date(feedback.timestamp).toLocaleTimeString()}
                </span>
              </div>
              {feedback.environment && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong>Entorno:</strong> {feedback.environment}
                </p>
              )}
              <p className="text-slate-800 dark:text-slate-100">{feedback.observation}</p>
              {feedback.curiosityQuestion && (
                <p className="rounded border border-cyan-500/25 bg-cyan-50/60 px-2 py-1 text-[11px] text-cyan-900 dark:bg-cyan-950/35 dark:text-cyan-200">
                  <strong>Pregunta para aprender:</strong> {feedback.curiosityQuestion}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {feedback.spokenReply && (
                  <button
                    type="button"
                    onClick={() => onSpeakAlert(feedback.spokenReply)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 hover:underline dark:text-cyan-300"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Escuchar respuesta</span>
                  </button>
                )}
                {feedback.suggestedResearch && (
                  <button
                    type="button"
                    onClick={() =>
                      onSendResearchToChat(
                        `Investiga nuevas tecnologías y mejores prácticas sobre: ${feedback.suggestedResearch}. Evalúa cómo beneficia a la compañía.`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded bg-cyan-600/15 px-2 py-0.5 text-[11px] font-medium text-cyan-800 hover:bg-cyan-600/25 dark:text-cyan-200"
                  >
                    <Search className="h-3 w-3" />
                    <span>Investigar: {feedback.suggestedResearch}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Mini Voice/Vision Conversation Log */}
          {turns.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white/80 p-2.5 dark:border-slate-800 dark:bg-slate-950/60 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-cyan-500" />
                  Diálogo reciente cámara y audio
                </span>
                <button
                  type="button"
                  onClick={() => setTurns([])}
                  className="hover:text-rose-500"
                >
                  Limpiar
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                {turns.map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-md px-2.5 py-1.5 text-[11px] leading-snug ${
                      t.role === 'user'
                        ? 'ml-4 bg-blue-50 text-blue-950 dark:bg-blue-950/40 dark:text-blue-100'
                        : 'mr-4 bg-slate-100 text-slate-800 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <div className="mb-0.5 flex items-center justify-between text-[9px] uppercase tracking-wide opacity-65">
                      <span>
                        {t.role === 'user'
                          ? t.source === 'audio'
                            ? 'Tú · Audio'
                            : 'Tú · Texto'
                          : t.source === 'autonomo'
                            ? 'PiAgent · Voz autónoma'
                            : 'PiAgent · Respuesta'}
                      </span>
                      {t.role === 'assistant' && (
                        <button
                          type="button"
                          onClick={() => onSpeakAlert(t.text)}
                          className="inline-flex items-center gap-0.5 font-semibold text-cyan-700 hover:underline dark:text-cyan-300 normal-case"
                        >
                          <Volume2 className="h-3 w-3" />
                          <span>Oír</span>
                        </button>
                      )}
                    </div>
                    <p>{t.text}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
