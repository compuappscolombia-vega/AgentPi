import { useEffect, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';
import type { ChatMessage } from '../types/pi';

interface LatencyChartProps {
  messages: ChatMessage[];
  isStreaming?: boolean;
}

interface LatencySample {
  turn: number;
  latencyMs: number;
  runningAvgMs: number;
  modelUsed?: string;
}

export function LatencyChart({ messages, isStreaming = false }: LatencyChartProps) {
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!isStreaming) {
      setLiveElapsedMs(0);
      return;
    }
    const started = performance.now();
    setLiveElapsedMs(0);
    const id = window.setInterval(() => {
      setLiveElapsedMs(Math.round(performance.now() - started));
    }, 90);
    return () => window.clearInterval(id);
  }, [isStreaming]);

  const { samples, avgMs, minMs, maxMs, latest } = useMemo(() => {
    const raw = messages.filter(
      (m) =>
        m.role === 'assistant' &&
        typeof m.latencyMs === 'number' &&
        Number.isFinite(m.latencyMs) &&
        m.latencyMs > 0,
    );

    const recent = raw.slice(-16);
    let cumulativeSum = 0;
    let minVal = Number.POSITIVE_INFINITY;
    let maxVal = 0;

    const list: LatencySample[] = recent.map((m, idx) => {
      const val = Math.round(m.latencyMs || 0);
      cumulativeSum += val;
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
      return {
        turn: raw.length - recent.length + idx + 1,
        latencyMs: val,
        runningAvgMs: Math.round(cumulativeSum / (idx + 1)),
        modelUsed: m.modelUsed,
      };
    });

    const overallAvg =
      raw.length > 0
        ? Math.round(
            raw.reduce((sum, m) => sum + (m.latencyMs || 0), 0) / raw.length,
          )
        : 0;

    return {
      samples: list,
      avgMs: overallAvg,
      minMs: list.length > 0 ? minVal : 0,
      maxMs: list.length > 0 ? maxVal : 0,
      latest: list.length > 0 ? list[list.length - 1] : null,
    };
  }, [messages]);

  const activeSample =
    hoveredIdx !== null && samples[hoveredIdx] ? samples[hoveredIdx] : latest;

  // Chart geometry
  const W = 280;
  const H = 96;
  const padL = 6;
  const padR = 6;
  const padT = 10;
  const padB = 14;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const ceiling = Math.max(maxMs, liveElapsedMs, 500) * 1.12;

  const avgY =
    samples.length > 0
      ? padT + plotH - Math.min(1, avgMs / ceiling) * plotH
      : padT + plotH / 2;

  const polylinePoints = samples
    .map((s, idx) => {
      const step = plotW / Math.max(samples.length, 1);
      const x = padL + step * idx + step / 2;
      const y = padT + plotH - Math.min(1, s.runningAvgMs / ceiling) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity
            className={`h-3.5 w-3.5 shrink-0 ${
              isStreaming
                ? 'text-orange-500 animate-pulse'
                : 'text-blue-600 dark:text-cyan-400'
            }`}
          />
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
            Latencia promedio de sesión
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
          {isStreaming
            ? `${liveElapsedMs} ms`
            : samples.length > 0
              ? `${avgMs} ms`
              : '— ms'}
        </span>
      </div>

      {samples.length === 0 ? (
        <div className="flex h-20 flex-col items-center justify-center rounded border border-dashed border-slate-200 bg-white/60 px-3 text-center dark:border-slate-800 dark:bg-slate-900/40">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isStreaming
              ? `Midiendo primera respuesta en tiempo real (${liveElapsedMs} ms)...`
              : 'Envía un mensaje para visualizar la curva de latencia promedio (ms).'}
          </p>
        </div>
      ) : (
        <>
          <div className="relative">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-24 w-full overflow-visible"
              role="img"
              aria-label={`Gráfico de latencia promedio de sesión: ${avgMs} milisegundos en ${samples.length} respuestas`}
            >
              {/* Horizontal baseline & midpoint guides */}
              <line
                x1={padL}
                y1={padT}
                x2={W - padR}
                y2={padT}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth="0.75"
                strokeDasharray="2 3"
              />
              <line
                x1={padL}
                y1={padT + plotH / 2}
                x2={W - padR}
                y2={padT + plotH / 2}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth="0.75"
                strokeDasharray="2 3"
              />
              <line
                x1={padL}
                y1={padT + plotH}
                x2={W - padR}
                y2={padT + plotH}
                stroke="currentColor"
                className="text-slate-300 dark:text-slate-700"
                strokeWidth="1"
              />

              {/* Overall session average reference line */}
              <line
                x1={padL}
                y1={avgY}
                x2={W - padR}
                y2={avgY}
                stroke="currentColor"
                className="text-emerald-500/60 dark:text-emerald-400/50"
                strokeWidth="1"
                strokeDasharray="3 2"
              />

              {/* Per-response bars */}
              {samples.map((s, idx) => {
                const step = plotW / Math.max(samples.length, 1);
                const barW = Math.min(14, Math.max(4, step * 0.54));
                const x = padL + step * idx + (step - barW) / 2;
                const barH = Math.max(3, Math.min(plotH, (s.latencyMs / ceiling) * plotH));
                const y = padT + plotH - barH;
                const isSelected =
                  hoveredIdx === idx || (hoveredIdx === null && idx === samples.length - 1);

                return (
                  <g
                    key={`bar-${s.turn}`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx="2"
                      className={
                        isSelected
                          ? 'fill-blue-600/85 dark:fill-cyan-400/85 transition-colors'
                          : 'fill-slate-300/80 hover:fill-blue-500/70 dark:fill-slate-700/80 dark:hover:fill-cyan-500/60 transition-colors'
                      }
                    />
                  </g>
                );
              })}

              {/* Running session average curve */}
              {samples.length > 1 && (
                <polyline
                  fill="none"
                  stroke="currentColor"
                  className="text-blue-700 dark:text-cyan-300 pointer-events-none"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />
              )}

              {/* Running average points */}
              {samples.map((s, idx) => {
                const step = plotW / Math.max(samples.length, 1);
                const cx = padL + step * idx + step / 2;
                const cy = padT + plotH - Math.min(1, s.runningAvgMs / ceiling) * plotH;
                const isSelected =
                  hoveredIdx === idx || (hoveredIdx === null && idx === samples.length - 1);
                return (
                  <circle
                    key={`pt-${s.turn}`}
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 3.2 : 2.1}
                    className={
                      isSelected
                        ? 'fill-white stroke-blue-700 dark:fill-slate-950 dark:stroke-cyan-300 pointer-events-none'
                        : 'fill-blue-600 dark:fill-cyan-400 pointer-events-none'
                    }
                    strokeWidth="1.5"
                  />
                );
              })}
            </svg>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-slate-200/80 pt-1.5 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400 font-mono tabular-nums">
            <span>
              #{activeSample?.turn ?? 1}: {activeSample?.latencyMs ?? 0} ms (prom. {activeSample?.runningAvgMs ?? 0} ms)
            </span>
            <span>
              mín {minMs} · máx {maxMs} ms
            </span>
          </div>
        </>
      )}
    </div>
  );
}
