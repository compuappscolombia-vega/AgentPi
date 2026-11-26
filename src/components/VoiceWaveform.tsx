interface VoiceWaveformProps {
  levels: number[];
  mode: 'listening' | 'transcribing' | 'speaking';
  compact?: boolean;
}

export function VoiceWaveform({ levels, mode, compact = false }: VoiceWaveformProps) {
  const gradientClass =
    mode === 'listening'
      ? 'from-cyan-500 via-blue-600 to-emerald-400 dark:from-cyan-400 dark:via-blue-500 dark:to-emerald-300'
      : mode === 'transcribing'
        ? 'from-amber-500 via-orange-500 to-cyan-500 dark:from-amber-400 dark:via-orange-400 dark:to-cyan-300'
        : 'from-emerald-500 via-teal-500 to-cyan-500 dark:from-emerald-400 dark:via-teal-300 dark:to-cyan-400';

  const displayBars = compact ? levels.slice(0, 8) : levels;

  return (
    <div
      role="img"
      aria-label={
        mode === 'listening'
          ? 'Onda de voz en tiempo real durante el dictado'
          : mode === 'transcribing'
            ? 'Procesando audio grabado'
            : 'Onda de reproducción de voz en tiempo real'
      }
      className={`flex items-center ${compact ? 'h-4 gap-0.5' : 'h-7 gap-1'}`}
    >
      {displayBars.map((level, idx) => {
        const clamped = Math.max(0.16, Math.min(1, level));
        return (
          <span
            key={idx}
            className={`inline-block rounded-full bg-gradient-to-t ${gradientClass} transition-transform duration-100 ease-out ${
              compact ? 'h-4 w-0.5' : 'h-7 w-1'
            } ${mode === 'speaking' ? 'pi-wave-bar-playback' : ''}`}
            style={{
              transform: `scaleY(${clamped})`,
              opacity: 0.45 + clamped * 0.55,
              animationDelay: mode === 'speaking' ? `${(idx % 6) * 110}ms` : undefined,
            }}
          />
        );
      })}
    </div>
  );
}
