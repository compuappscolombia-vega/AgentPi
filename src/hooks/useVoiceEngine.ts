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
const REMOTE_TTS_TIMEOUT_MS = 2500;
const REMOTE_TTS_COOLDOWN_MS = 90_000;
const TTS_CACHE_MAX_ENTRIES = 16;

interface CachedTtsAudio {
  audioBase64: string;
  mimeType: string;
}

function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
  const binaryStr = atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/wav' });
}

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
  const ttsPrefetchAbortRef = useRef<AbortController | null>(null);
  const ttsCacheRef = useRef<Map<string, CachedTtsAudio>>(new Map());
  const remoteTtsCooldownUntilRef = useRef<number>(0);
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
      if (typeof document !== 'undefined' && document.hidden) return;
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
    if (ttsPrefetchAbortRef.current) {
      ttsPrefetchAbortRef.current.abort();
      ttsPrefetchAbortRef.current = null;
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

      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }

      const voices =
        voicesCacheRef.current.length > 0
          ? voicesCacheRef.current
          : window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        voicesCacheRef.current = voices;
      }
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
          chunkPauseTimerRef.current = window.setTimeout(speakNext, 45);
        };
        utterance.onerror = () => {
          if (speechGenIdRef.current !== genId) return;
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        };

        try {
          window.speechSynthesis.resume();
        } catch {
          // ignore
        }
        window.speechSynthesis.speak(utterance);
      };

      speakNext();
    },
    [rate],
  );

  const fetchRemoteTtsChunk = useCallback(
    async (
      chunkText: string,
      targetLang: string,
      chosenVoiceName: PiVoicePresetId | undefined,
      signal: AbortSignal,
      timeoutMs: number,
    ): Promise<CachedTtsAudio | null> => {
      const cacheKey = `${chosenVoiceName || 'default'}|${targetLang}|${chunkText}`;
      const cached = ttsCacheRef.current.get(cacheKey);
      if (cached) {
        // Refresh LRU position
        ttsCacheRef.current.delete(cacheKey);
        ttsCacheRef.current.set(cacheKey, cached);
        return cached;
      }

      const timeoutController = new AbortController();
      const onParentAbort = () => timeoutController.abort();
      if (signal.aborted) return null;
      signal.addEventListener('abort', onParentAbort, { once: true });
      const timer = window.setTimeout(() => timeoutController.abort(), timeoutMs);

      try {
        const resp = await apiFetch('/api/pi/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: timeoutController.signal,
          body: JSON.stringify({
            text: chunkText,
            language: targetLang,
            rate,
            ...(chosenVoiceName ? { voiceName: chosenVoiceName } : {}),
          }),
        });

        if (!resp.ok) return null;

        const payload = (await resp.json()) as {
          ok?: boolean;
          audioBase64?: string;
          mimeType?: string;
          fallbackToBrowser?: boolean;
        };

        if (payload.ok && payload.audioBase64) {
          const entry: CachedTtsAudio = {
            audioBase64: payload.audioBase64,
            mimeType: payload.mimeType || 'audio/wav',
          };
          if (ttsCacheRef.current.size >= TTS_CACHE_MAX_ENTRIES) {
            const oldestKey = ttsCacheRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              ttsCacheRef.current.delete(oldestKey);
            }
          }
          ttsCacheRef.current.set(cacheKey, entry);
          return entry;
        }
        return null;
      } catch {
        return null;
      } finally {
        window.clearTimeout(timer);
        signal.removeEventListener('abort', onParentAbort);
      }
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
      const chunks = splitSpeechIntoNaturalPhrases(cleaned, 240);
      const firstCacheKey = `${chosenVoiceName || 'default'}|${targetLang}|${chunks[0]}`;
      const hasFirstCached = ttsCacheRef.current.has(firstCacheKey);

      setIsSpeaking(true);
      setSpeakingMessageId(messageId ?? null);

      // If remote TTS recently timed out or returned fallback, start instantly with browser natural voice
      if (!hasFirstCached && Date.now() < remoteTtsCooldownUntilRef.current) {
        speakWithNaturalBrowserQueue(cleaned, targetLang, genId, messageId, voiceMeta);
        return;
      }

      const controller = new AbortController();
      ttsAbortRef.current = controller;

      void (async () => {
        let browserFallbackStarted = false;
        const triggerBrowserFallbackFromIndex = (startIndex: number) => {
          if (browserFallbackStarted || speechGenIdRef.current !== genId) return;
          browserFallbackStarted = true;
          const remainingText =
            startIndex === 0 ? cleaned : chunks.slice(startIndex).join(' ');
          cleanupAudioElement();
          speakWithNaturalBrowserQueue(
            remainingText,
            targetLang,
            genId,
            messageId,
            voiceMeta,
          );
        };

        // Fetch chunk 0 with a tight 2.5s timeout so "Escuchar" never stalls silently
        const firstAudio = await fetchRemoteTtsChunk(
          chunks[0],
          targetLang,
          chosenVoiceName,
          controller.signal,
          REMOTE_TTS_TIMEOUT_MS,
        );

        if (speechGenIdRef.current !== genId || controller.signal.aborted) return;

        if (!firstAudio) {
          remoteTtsCooldownUntilRef.current = Date.now() + REMOTE_TTS_COOLDOWN_MS;
          triggerBrowserFallbackFromIndex(0);
          return;
        }

        // Start sequential playback while prefetching the next phrase in parallel
        let prefetchedAudio: Promise<CachedTtsAudio | null> | null = null;
        const startPrefetch = (nextIdx: number) => {
          if (nextIdx >= chunks.length) {
            prefetchedAudio = null;
            return;
          }
          if (ttsPrefetchAbortRef.current) {
            ttsPrefetchAbortRef.current.abort();
          }
          const prefetchCtrl = new AbortController();
          ttsPrefetchAbortRef.current = prefetchCtrl;
          prefetchedAudio = fetchRemoteTtsChunk(
            chunks[nextIdx],
            targetLang,
            chosenVoiceName,
            prefetchCtrl.signal,
            6000,
          );
        };

        const playChunkAudio = (audioData: CachedTtsAudio): Promise<'ended' | 'error'> =>
          new Promise((resolve) => {
            if (speechGenIdRef.current !== genId) {
              resolve('error');
              return;
            }
            const blob = decodeBase64ToBlob(audioData.audioBase64, audioData.mimeType);
            const objUrl = URL.createObjectURL(blob);
            if (audioObjectUrlRef.current) {
              URL.revokeObjectURL(audioObjectUrlRef.current);
            }
            audioObjectUrlRef.current = objUrl;

            const audio = new Audio(objUrl);
            audio.playbackRate = Math.max(0.8, Math.min(1.4, rate * voiceMeta.rateOffset));
            (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
            audioElRef.current = audio;

            let settled = false;
            const settle = (status: 'ended' | 'error') => {
              if (settled) return;
              settled = true;
              resolve(status);
            };

            audio.onended = () => settle('ended');
            audio.onerror = () => settle('error');
            audio.play().catch(() => settle('error'));
          });

        let currentAudio: CachedTtsAudio | null = firstAudio;
        for (let i = 0; i < chunks.length; i++) {
          if (speechGenIdRef.current !== genId) return;
          if (!currentAudio) {
            triggerBrowserFallbackFromIndex(i);
            return;
          }

          // Prefetch next chunk immediately while current chunk is playing
          startPrefetch(i + 1);
          const status = await playChunkAudio(currentAudio);
          if (speechGenIdRef.current !== genId) return;

          if (status !== 'ended') {
            triggerBrowserFallbackFromIndex(i);
            return;
          }

          if (i + 1 < chunks.length) {
            const nextAudio = prefetchedAudio ? await prefetchedAudio : null;
            if (speechGenIdRef.current !== genId) return;
            currentAudio = nextAudio;
          }
        }

        if (speechGenIdRef.current === genId) {
          speechGenIdRef.current += 1;
          cleanupAudioElement();
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        }
      })();
    },
    [
      cleanupAudioElement,
      fetchRemoteTtsChunk,
      language,
      rate,
      speakWithNaturalBrowserQueue,
      stopSpeaking,
    ],
  );

  const isListeningIntentRef = useRef(false);
  const recognitionRunIdRef = useRef(0);
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const stopListening = useCallback(() => {
    isListeningIntentRef.current = false;
    recognitionRunIdRef.current += 1;
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    stopMicAnalyser(true);
    setIsListening(false);
    setInterimTranscript('');
  }, [stopMicAnalyser]);

  const startFallbackAudioCapture = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Tu navegador o entorno no expone captura de micrófono.');
      isListeningIntentRef.current = false;
      setIsListening(false);
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setVoiceError('MediaRecorder no está disponible en este dispositivo.');
      isListeningIntentRef.current = false;
      setIsListening(false);
      return;
    }

    // Release any lingering SpeechRecognition instance before opening MediaStream
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      attachStreamAnalyser(stream, false);

      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const supportedMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;
      isListeningIntentRef.current = true;
      setVoiceError(null);
      setInterimTranscript('Grabando audio... pulsa «Detener voz» al terminar.');

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onerror = () => {
        stopMicAnalyser(false);
        stream.getTracks().forEach((t) => t.stop());
        mediaRecorderRef.current = null;
        isListeningIntentRef.current = false;
        setIsListening(false);
        setInterimTranscript('');
        setVoiceError('Error durante la grabación de audio en el micrófono.');
      };

      recorder.onstop = async () => {
        stopMicAnalyser(false);
        stream.getTracks().forEach((t) => t.stop());
        mediaRecorderRef.current = null;
        isListeningIntentRef.current = false;
        setIsListening(false);
        setInterimTranscript('');

        const finalMime = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        audioChunksRef.current = [];
        if (blob.size < 120) {
          setVoiceError('No se capturó audio suficiente. Mantén el micrófono activo mientras hablas.');
          return;
        }

        setIsTranscribingFallback(true);
        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          const chunkSize = 0x8000;
          const parts: string[] = [];
          for (let i = 0; i < bytes.byteLength; i += chunkSize) {
            parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
          }
          const audioBase64 = btoa(parts.join(''));
          const resp = await apiFetch('/api/pi/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: finalMime,
              languageHint: languageRef.current,
            }),
          });
          const rawText = await resp.text();
          let data: { text?: string; error?: string } = {};
          try {
            data = JSON.parse(rawText) as { text?: string; error?: string };
          } catch {
            data = { error: rawText || `Error HTTP ${resp.status} al transcribir audio.` };
          }
          if (!resp.ok) {
            setVoiceError(data.error || `No se pudo transcribir el audio (HTTP ${resp.status}).`);
            return;
          }
          const cleanText = (data.text || '').trim();
          if (cleanText) {
            onFinalRef.current(cleanText, 'voice');
          } else if (data.error) {
            setVoiceError(data.error);
          } else {
            setVoiceError('No se detectaron palabras claras en el audio grabado.');
          }
        } catch {
          setVoiceError('No se pudo transcribir el audio grabado.');
        } finally {
          setIsTranscribingFallback(false);
        }
      };

      recorder.start(250);
      setIsListening(true);
    } catch {
      stopMicAnalyser(true);
      isListeningIntentRef.current = false;
      setIsListening(false);
      setInterimTranscript('');
      setVoiceError('Permiso de micrófono denegado o dispositivo de audio ocupado.');
    }
  }, [attachStreamAnalyser, stopMicAnalyser]);

  const startListening = useCallback(() => {
    setVoiceError(null);
    stopSpeaking();

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }

    isListeningIntentRef.current = true;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      void startFallbackAudioCapture();
      return;
    }

    const launchWebSpeech = (restartAttempt = 0) => {
      if (!isListeningIntentRef.current) return;
      const runId = ++recognitionRunIdRef.current;

      try {
        const recognition = new Ctor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = resolveBrowserLang(languageRef.current);

        const startedAt = Date.now();
        let highestFinalIndex = -1;
        let receivedAnySpeech = false;
        let handedOffToFallback = false;

        recognition.onresult = (event) => {
          if (recognitionRunIdRef.current !== runId) return;
          receivedAnySpeech = true;
          let interim = '';
          const freshFinalParts: string[] = [];

          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            const transcriptChunk = (result[0]?.transcript ?? '').trim();
            if (!transcriptChunk) continue;
            if (result.isFinal) {
              if (i > highestFinalIndex) {
                highestFinalIndex = i;
                freshFinalParts.push(transcriptChunk);
              }
            } else {
              interim += (interim ? ' ' : '') + transcriptChunk;
            }
          }

          if (freshFinalParts.length > 0) {
            onFinalRef.current(freshFinalParts.join(' '), 'voice');
          }
          setInterimTranscript(interim.trim());
        };

        recognition.onerror = (event) => {
          if (recognitionRunIdRef.current !== runId) return;
          const errCode = event.error || '';
          if (errCode === 'not-allowed') {
            isListeningIntentRef.current = false;
            setIsListening(false);
            setInterimTranscript('');
            recognitionRef.current = null;
            setVoiceError('Activa el permiso de micrófono en tu navegador o sistema para dictar por voz.');
            return;
          }

          if (errCode === 'no-speech') {
            // Keep listening seamlessly; onend will restart if intent remains active
            return;
          }

          // network, service-not-allowed, audio-capture, language-not-supported, aborted -> auto fallback to MediaRecorder
          handedOffToFallback = true;
          recognitionRef.current = null;
          setInterimTranscript('');
          void startFallbackAudioCapture();
        };

        recognition.onend = () => {
          if (recognitionRunIdRef.current !== runId || handedOffToFallback) return;
          recognitionRef.current = null;
          setInterimTranscript('');

          if (!isListeningIntentRef.current) {
            setIsListening(false);
            return;
          }

          const elapsed = Date.now() - startedAt;
          // If browser SpeechRecognition silently closed immediately without capturing anything, switch to MediaRecorder
          if (!receivedAnySpeech && elapsed < 1500) {
            handedOffToFallback = true;
            void startFallbackAudioCapture();
            return;
          }

          // Continuous session: gently keep listening if browser ended after natural pause
          if (restartAttempt < 12) {
            window.setTimeout(() => {
              if (isListeningIntentRef.current && recognitionRunIdRef.current === runId) {
                launchWebSpeech(restartAttempt + 1);
              }
            }, 140);
            return;
          }

          isListeningIntentRef.current = false;
          setIsListening(false);
        };

        recognitionRef.current = recognition;
        // Do NOT call getUserMedia concurrently with SpeechRecognition to prevent exclusive mic lock
        recognition.start();
        setIsListening(true);
      } catch {
        void startFallbackAudioCapture();
      }
    };

    launchWebSpeech(0);
  }, [startFallbackAudioCapture, stopSpeaking]);

  const toggleListening = useCallback(() => {
    if (isListening || isListeningIntentRef.current) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const stopListeningRef = useRef(stopListening);
  stopListeningRef.current = stopListening;
  const stopSpeakingRef = useRef(stopSpeaking);
  stopSpeakingRef.current = stopSpeaking;

  useEffect(() => {
    return () => {
      stopListeningRef.current();
      stopSpeakingRef.current();
    };
  }, []);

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
