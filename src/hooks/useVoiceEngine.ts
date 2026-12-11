import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/activeUserSession';
import { resolveRoleVoiceProfile } from '../lib/roleVoice';
import type { AgentRole, PiVoicePresetId, VoiceLanguage } from '../types/pi';

export interface SpeakVoiceOptions {
  role?: Pick<AgentRole, 'id' | 'title' | 'voiceId'> | null;
  speakerName?: string;
  voiceName?: PiVoicePresetId;
  pitchOffset?: number;
  rateOffset?: number;
  browserSlotIndex?: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function resolveBrowserLang(pref: VoiceLanguage): string {
  if (pref !== 'auto') return pref;
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return 'es-ES';
}

export function detectTextLanguageBcp47(text: string, fallback: VoiceLanguage): string {
  if (fallback !== 'auto') return fallback;
  const sample = text.toLowerCase();
  if (/[áéíóúñ¿¡]/.test(sample) || /\b(que|para|como|con|pero|esto|hola|gracias)\b/.test(sample)) {
    return 'es-ES';
  }
  if (/\b(le|la|les|avec|pour|bonjour|merci|est)\b/.test(sample)) {
    return 'fr-FR';
  }
  if (/\b(não|você|obrigado|para|com|como)\b/.test(sample) || /[ãõç]/.test(sample)) {
    return 'pt-BR';
  }
  if (/\b(und|der|die|das|ich|nicht|danke)\b/.test(sample) || /[äöüß]/.test(sample)) {
    return 'de-DE';
  }
  if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(sample)) {
    return 'ja-JP';
  }
  if (/\b(the|and|with|for|you|this|that|hello|please)\b/.test(sample)) {
    return 'en-US';
  }
  return resolveBrowserLang(fallback);
}

function formatTextForNaturalSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '. Aquí tienes el bloque de código en pantalla. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/gi, ' enlace web ')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[#*_>~|]/g, ' ')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/([.!?]){2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSpeechIntoNaturalPhrases(text: string, maxChunkLen = 195): string[] {
  const sentences = text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const s of sentences) {
    if (s.length <= maxChunkLen) {
      chunks.push(s);
      continue;
    }
    const clauses = s.split(/(?<=[,;:])\s+/).filter(Boolean);
    let current = '';
    for (const c of clauses) {
      if ((current ? `${current} ${c}` : c).length <= maxChunkLen) {
        current = current ? `${current} ${c}` : c;
      } else {
        if (current) chunks.push(current);
        if (c.length <= maxChunkLen) {
          current = c;
        } else {
          const words = c.split(/\s+/);
          let line = '';
          for (const w of words) {
            if ((line ? `${line} ${w}` : w).length <= maxChunkLen) {
              line = line ? `${line} ${w}` : w;
            } else {
              if (line) chunks.push(line);
              line = w;
            }
          }
          current = line;
        }
      }
    }
    if (current) chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [text];
}

function scoreNaturalVoice(voice: SpeechSynthesisVoice, targetLang: string): number {
  const vLang = voice.lang.toLowerCase();
  const target = targetLang.toLowerCase();
  const prefix = target.split('-')[0];

  if (!vLang.startsWith(prefix)) return -1000;

  let score = vLang === target ? 50 : 25;
  const name = voice.name.toLowerCase();

  if (/natural|neural|online \(natural\)|wavenet|chirp|studio|enhanced|premium/.test(name)) {
    score += 120;
  }
  if (/dalia|alvaro|elvira|jorge|paloma|tomas|camila|salome|gonzalo|sebastian|andrea|valeria/.test(name)) {
    score += 45;
  }
  if (/google/.test(name)) {
    score += 55;
  }
  if (/microsoft/.test(name) && /online|natural/.test(name)) {
    score += 65;
  }
  if (/samantha|daniel|karen|aria|jenny|guy|monica|paulina/.test(name)) {
    score += 35;
  }
  if (!voice.localService) {
    score += 22;
  }
  if (/espeak|festival|legacy|robot/.test(name)) {
    score -= 90;
  }
  return score;
}

function pickBestNaturalVoice(
  voices: SpeechSynthesisVoice[],
  targetLang: string,
  slotIndex = 0,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const scored = voices
    .map((v) => ({ v, score: scoreNaturalVoice(v, targetLang) }))
    .sort((a, b) => b.score - a.score);

  const primaryPool = scored.filter((item) => item.score >= 85);
  if (primaryPool.length > 1) {
    return primaryPool[Math.abs(slotIndex) % primaryPool.length].v;
  }
  const usablePool = scored.filter((item) => item.score >= 20);
  if (usablePool.length > 1 && slotIndex > 0) {
    return usablePool[Math.abs(slotIndex) % Math.min(usablePool.length, 4)].v;
  }
  return scored[0].score > -500 ? scored[0].v : voices[0];
}

interface UseVoiceEngineOptions {
  language: VoiceLanguage;
  rate: number;
  onFinalTranscript: (transcript: string, mode: 'voice') => void;
}

const BAR_COUNT = 16;
const IDLE_BARS: number[] = Array.from({ length: BAR_COUNT }, () => 0.16);

export function useVoiceEngine({ language, rate, onFinalTranscript }: UseVoiceEngineOptions) {
  const [isListening, setIsListening] = useState(false);
  const [isTranscribingFallback, setIsTranscribingFallback] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [audioLevels, setAudioLevels] = useState<number[]>(IDLE_BARS);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const onFinalRef = useRef(onFinalTranscript);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const speechGenIdRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const chunkPauseTimerRef = useRef<number | null>(null);
  const voicesCacheRef = useRef<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      try {
        const list = window.speechSynthesis.getVoices();
        if (list.length > 0) voicesCacheRef.current = list;
      } catch {
        // ignore
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  const stopMicAnalyser = useCallback((stopStream = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (stopStream && analyserStreamRef.current) {
      analyserStreamRef.current.getTracks().forEach((t) => t.stop());
      analyserStreamRef.current = null;
    }
    setAudioLevels(IDLE_BARS);
  }, []);

  const attachStreamAnalyser = useCallback(
    (stream: MediaStream, ownsStream: boolean) => {
      if (typeof window === 'undefined') return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      stopMicAnalyser(ownsStream);
      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);

        audioCtxRef.current = ctx;
        if (ownsStream) {
          analyserStreamRef.current = stream;
        }

        const bins = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(bins);
          const next = Array.from({ length: BAR_COUNT }, (_, idx) => {
            const binIdx = Math.min(bins.length - 1, Math.floor((idx / BAR_COUNT) * (bins.length * 0.75)));
            const norm = bins[binIdx] / 255;
            return Math.max(0.16, Math.min(1, 0.16 + norm * 0.95));
          });
          setAudioLevels(next);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        // fallback cadence handled cleanly by effect
      }
    },
    [stopMicAnalyser],
  );

  const startPassiveMicAnalyser = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      attachStreamAnalyser(stream, true);
    } catch {
      // SpeechRecognition may already hold exclusive mic access on some devices; organic cadence covers waveform
    }
  }, [attachStreamAnalyser]);

  // Organic fallback / TTS playback waveform levels when WebAudio stream isn't active
  useEffect(() => {
    if (!isSpeaking && !isTranscribingFallback && !(isListening && !audioCtxRef.current)) {
      if (!isListening) setAudioLevels(IDLE_BARS);
      return;
    }
    if (isListening && audioCtxRef.current) return;

    let phase = 0;
    const interval = window.setInterval(() => {
      phase += isSpeaking ? 0.45 : 0.35;
      const energy = interimTranscript ? 0.85 : isSpeaking ? 0.78 : 0.52;
      const next = Array.from({ length: BAR_COUNT }, (_, idx) => {
        const wave = Math.abs(Math.sin(phase + idx * 0.55) * Math.cos(phase * 0.5 + idx * 0.25));
        return Math.max(0.18, Math.min(1, 0.18 + wave * energy));
      });
      setAudioLevels(next);
    }, 95);

    return () => window.clearInterval(interval);
  }, [interimTranscript, isListening, isSpeaking, isTranscribingFallback]);

  const cleanupAudioElement = useCallback(() => {
    if (chunkPauseTimerRef.current !== null) {
      window.clearTimeout(chunkPauseTimerRef.current);
      chunkPauseTimerRef.current = null;
    }
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioElRef.current) {
      const el = audioElRef.current;
      audioElRef.current = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.onpause = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore
      }
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speechGenIdRef.current += 1;
    cleanupAudioElement();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, [cleanupAudioElement]);

  const speakWithNaturalBrowserQueue = useCallback(
    (
      cleanedText: string,
      targetLang: string,
      genId: number,
      messageId?: string,
      voiceMeta?: { pitchOffset: number; rateOffset: number; browserSlotIndex: number },
    ) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
        setVoiceError('La síntesis de voz no está disponible en este navegador.');
        return;
      }

      window.speechSynthesis.cancel();
      const voices =
        voicesCacheRef.current.length > 0
          ? voicesCacheRef.current
          : window.speechSynthesis.getVoices();
      const chosenVoice = pickBestNaturalVoice(
        voices,
        targetLang,
        voiceMeta?.browserSlotIndex ?? 0,
      );
      const phrases = splitSpeechIntoNaturalPhrases(cleanedText);

      let idx = 0;
      setIsSpeaking(true);
      setSpeakingMessageId(messageId ?? null);

      const speakNext = () => {
        if (speechGenIdRef.current !== genId) return;
        if (idx >= phrases.length) {
          setIsSpeaking(false);
          setSpeakingMessageId(null);
          return;
        }
        const phrase = phrases[idx++];
        const utterance = new SpeechSynthesisUtterance(phrase);
        utterance.lang = chosenVoice?.lang || targetLang;
        if (chosenVoice) {
          utterance.voice = chosenVoice;
        }
        const baseRate = rate * (voiceMeta?.rateOffset ?? 1);
        const clampedRate = Math.max(0.84, Math.min(1.3, baseRate));
        utterance.rate = clampedRate;
        const basePitch = voiceMeta?.pitchOffset ?? 1;
        utterance.pitch = Math.max(
          0.82,
          Math.min(1.18, phrase.endsWith('?') ? basePitch + 0.04 : basePitch),
        );

        utterance.onend = () => {
          if (speechGenIdRef.current !== genId) return;
          if (idx >= phrases.length) {
            setIsSpeaking(false);
            setSpeakingMessageId(null);
            return;
          }
          chunkPauseTimerRef.current = window.setTimeout(speakNext, 75);
        };
        utterance.onerror = () => {
          if (speechGenIdRef.current !== genId) return;
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        };

        window.speechSynthesis.speak(utterance);
      };

      speakNext();
    },
    [rate],
  );

  const speakText = useCallback(
    (text: string, messageId?: string, voiceOptions?: SpeakVoiceOptions) => {
      if (typeof window === 'undefined') return;
      stopSpeaking();
      const genId = speechGenIdRef.current;

      const cleaned = formatTextForNaturalSpeech(text);
      if (!cleaned) return;

      const resolvedProfile =
        voiceOptions?.role || voiceOptions?.speakerName
          ? resolveRoleVoiceProfile(voiceOptions.role, voiceOptions.speakerName)
          : null;
      const chosenVoiceName = voiceOptions?.voiceName || resolvedProfile?.geminiVoice;
      const voiceMeta = {
        pitchOffset: voiceOptions?.pitchOffset ?? resolvedProfile?.pitchOffset ?? 1,
        rateOffset: voiceOptions?.rateOffset ?? resolvedProfile?.rateOffset ?? 1,
        browserSlotIndex:
          voiceOptions?.browserSlotIndex ?? resolvedProfile?.browserSlotIndex ?? 0,
      };

      const targetLang = detectTextLanguageBcp47(cleaned, language);
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      setIsSpeaking(true);
      setSpeakingMessageId(messageId ?? null);

      void (async () => {
        let completedPlayback = false;
        let browserFallbackStarted = false;
        const triggerBrowserFallbackOnce = () => {
          if (completedPlayback || browserFallbackStarted || speechGenIdRef.current !== genId) {
            return;
          }
          browserFallbackStarted = true;
          cleanupAudioElement();
          speakWithNaturalBrowserQueue(
            cleaned,
            targetLang,
            genId,
            messageId,
            voiceMeta,
          );
        };

        try {
          const resp = await apiFetch('/api/pi/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              text: cleaned,
              language: targetLang,
              rate,
              ...(chosenVoiceName ? { voiceName: chosenVoiceName } : {}),
            }),
          });

          if (speechGenIdRef.current !== genId) return;

          if (resp.ok) {
            const payload = (await resp.json()) as {
              ok?: boolean;
              audioBase64?: string;
              mimeType?: string;
              fallbackToBrowser?: boolean;
            };
            if (payload.ok && payload.audioBase64) {
              const binaryStr = atob(payload.audioBase64);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i++) {
                bytes[i] = binaryStr.charCodeAt(i);
              }
              const blob = new Blob([bytes], {
                type: payload.mimeType || 'audio/wav',
              });
              const objUrl = URL.createObjectURL(blob);
              if (speechGenIdRef.current !== genId) {
                URL.revokeObjectURL(objUrl);
                return;
              }
              audioObjectUrlRef.current = objUrl;
              const audio = new Audio(objUrl);
              audio.playbackRate = Math.max(0.8, Math.min(1.4, rate * voiceMeta.rateOffset));
              (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
              audioElRef.current = audio;

              audio.onended = () => {
                if (speechGenIdRef.current !== genId || completedPlayback) return;
                completedPlayback = true;
                speechGenIdRef.current += 1;
                cleanupAudioElement();
                setIsSpeaking(false);
                setSpeakingMessageId(null);
              };
              audio.onerror = () => {
                if (speechGenIdRef.current !== genId || completedPlayback) return;
                triggerBrowserFallbackOnce();
              };

              await audio.play();
              return;
            }
          }
        } catch {
          if (controller.signal.aborted || completedPlayback || speechGenIdRef.current !== genId) {
            return;
          }
        }

        triggerBrowserFallbackOnce();
      })();
    },
    [cleanupAudioElement, language, rate, speakWithNaturalBrowserQueue, stopSpeaking],
  );

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    stopMicAnalyser(true);
    setIsListening(false);
    setInterimTranscript('');
  }, [stopMicAnalyser]);

  const startFallbackAudioCapture = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      attachStreamAnalyser(stream, false);
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stopMicAnalyser(false);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 400) return;

        setIsTranscribingFallback(true);
        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const audioBase64 = btoa(binary);
          const resp = await apiFetch('/api/pi/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: blob.type || 'audio/webm',
              languageHint: language,
            }),
          });
          const data = (await resp.json()) as { text?: string; error?: string };
          if (data.text) {
            onFinalRef.current(data.text, 'voice');
          } else if (data.error) {
            setVoiceError(data.error);
          }
        } catch {
          setVoiceError('No se pudo transcribir el audio.');
        } finally {
          setIsTranscribingFallback(false);
        }
      };

      recorder.start();
      setIsListening(true);
    } catch {
      stopMicAnalyser(true);
      setVoiceError('Permiso de micrófono denegado o dispositivo no encontrado.');
      setIsListening(false);
    }
  }, [attachStreamAnalyser, language, stopMicAnalyser]);

  const startListening = useCallback(() => {
    setVoiceError(null);
    stopSpeaking();

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      void startFallbackAudioCapture();
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = resolveBrowserLang(language);

      let collectedFinal = '';

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) {
            collectedFinal += (collectedFinal ? ' ' : '') + text.trim();
          } else {
            interim += text;
          }
        }
        setInterimTranscript(interim || collectedFinal);
        if (collectedFinal.trim() && !interim) {
          const finalText = collectedFinal.trim();
          collectedFinal = '';
          setInterimTranscript('');
          onFinalRef.current(finalText, 'voice');
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed') {
          setVoiceError('Activa el permiso de micrófono para usar comandos de voz.');
        } else if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
          setVoiceError(`Error de voz: ${event.error}`);
        }
        stopMicAnalyser(true);
        setIsListening(false);
        setInterimTranscript('');
      };

      recognition.onend = () => {
        if (collectedFinal.trim()) {
          onFinalRef.current(collectedFinal.trim(), 'voice');
        }
        stopMicAnalyser(true);
        setIsListening(false);
        setInterimTranscript('');
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      void startPassiveMicAnalyser();
    } catch {
      void startFallbackAudioCapture();
    }
  }, [language, startFallbackAudioCapture, startPassiveMicAnalyser, stopMicAnalyser, stopSpeaking]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      stopListening();
      stopSpeaking();
    };
  }, [stopListening, stopSpeaking]);

  return {
    isListening,
    isTranscribingFallback,
    interimTranscript,
    isSpeaking,
    speakingMessageId,
    voiceError,
    audioLevels,
    setVoiceError,
    startListening,
    stopListening,
    toggleListening,
    speakText,
    stopSpeaking,
  };
}
