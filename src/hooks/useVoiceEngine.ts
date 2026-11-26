import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceLanguage } from '../types/pi';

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

interface UseVoiceEngineOptions {
  language: VoiceLanguage;
  rate: number;
  onFinalTranscript: (transcript: string, mode: 'voice') => void;
}

export function useVoiceEngine({ language, rate, onFinalTranscript }: UseVoiceEngineOptions) {
  const [isListening, setIsListening] = useState(false);
  const [isTranscribingFallback, setIsTranscribingFallback] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const onFinalRef = useRef(onFinalTranscript);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, []);

  const speakText = useCallback(
    (text: string, messageId?: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setVoiceError('La síntesis de voz no está disponible en este navegador.');
        return;
      }

      window.speechSynthesis.cancel();
      const cleaned = text
        .replace(/```[\s\S]*?```/g, ' bloque de código ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/[#*_>~]/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();

      if (!cleaned) return;

      const utterance = new SpeechSynthesisUtterance(cleaned);
      const targetLang = detectTextLanguageBcp47(cleaned, language);
      utterance.lang = targetLang;
      utterance.rate = rate;

      const voices = window.speechSynthesis.getVoices();
      const langPrefix = targetLang.split('-')[0].toLowerCase();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      utterance.onstart = () => {
        setIsSpeaking(true);
        setSpeakingMessageId(messageId ?? null);
      };
      utterance.onend = () => {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
      };
      utterance.onerror = () => {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
      };

      window.speechSynthesis.speak(utterance);
    },
    [language, rate],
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
    setIsListening(false);
    setInterimTranscript('');
  }, []);

  const startFallbackAudioCapture = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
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
          const resp = await fetch('/api/pi/transcribe', {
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
      setVoiceError('Permiso de micrófono denegado o dispositivo no encontrado.');
      setIsListening(false);
    }
  }, [language]);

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
        setIsListening(false);
        setInterimTranscript('');
      };

      recognition.onend = () => {
        if (collectedFinal.trim()) {
          onFinalRef.current(collectedFinal.trim(), 'voice');
        }
        setIsListening(false);
        setInterimTranscript('');
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      void startFallbackAudioCapture();
    }
  }, [language, startFallbackAudioCapture, stopSpeaking]);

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
    setVoiceError,
    startListening,
    stopListening,
    toggleListening,
    speakText,
    stopSpeaking,
  };
}
