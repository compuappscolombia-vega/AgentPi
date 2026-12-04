import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Download } from 'lucide-react';
import { highlightCodeToLines } from '../lib/prismHighlighter';
import { isDarkAppTheme } from '../lib/themes';
import type { AppThemeId } from '../types/pi';

interface CodeBlockCardProps {
  code: string;
  displayLanguage: string;
  filename: string;
  isStreamingOpen?: boolean;
  theme?: AppThemeId;
}

export function CodeBlockCard({
  code,
  displayLanguage,
  filename,
  isStreamingOpen = false,
  theme = 'light',
}: CodeBlockCardProps) {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!downloaded) return;
    const timer = window.setTimeout(() => setDownloaded(false), 1800);
    return () => window.clearTimeout(timer);
  }, [downloaded]);

  const highlightedLines = useMemo(
    () => highlightCodeToLines(code, displayLanguage),
    [code, displayLanguage],
  );
  const lineCount = code ? highlightedLines.length : 0;
  const darkSurface = isDarkAppTheme(theme);

  const handleCopyCode = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const helper = document.createElement('textarea');
        helper.value = code;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.focus();
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopied(true);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleDownloadCode = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'codigo_pi.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };

  const cardSurfaceClass =
    theme === 'paper'
      ? 'bg-[#faf5ea] text-[#2f271e]'
      : theme === 'mint'
        ? 'bg-[#ffffff] text-[#0f2922]'
        : theme === 'sage'
          ? 'bg-[#0b1410] text-emerald-50'
          : theme === 'nord'
            ? 'bg-[#181e29] text-slate-100'
            : theme === 'aurora'
              ? 'bg-[#0b1224] text-slate-100'
              : theme === 'sakura'
                ? 'bg-[#161022] text-rose-50'
                : darkSurface
                  ? 'bg-[#070d18] text-slate-100'
                  : 'bg-white text-slate-900';

  const headerSurfaceClass =
    theme === 'paper'
      ? 'border-[#dfd5c2] bg-[#f2eadb]'
      : theme === 'mint'
        ? 'border-[#ccebe0] bg-[#e6f7f1]'
        : theme === 'sage'
          ? 'border-[#1d3129] bg-[#11201a]'
          : theme === 'nord'
            ? 'border-[#2d3648] bg-[#212836]'
            : theme === 'aurora'
              ? 'border-[#1d2a4a] bg-[#121c36]'
              : theme === 'sakura'
                ? 'border-[#332447] bg-[#211833]'
                : darkSurface
                  ? 'border-slate-800 bg-[#111a2e]'
                  : 'border-slate-200 bg-slate-50';

  return (
    <section
      aria-label={`Bloque de código ${displayLanguage} (${filename})`}
      className={`pi-neon-card w-full min-w-0 max-w-full overflow-hidden rounded-xl shadow-sm transition-colors ${cardSurfaceClass}`}
    >
      {/* Header Bar */}
      <header
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs ${headerSurfaceClass}`}
      >
        <div className="flex min-w-0 items-center gap-2 text-slate-600 dark:text-slate-300">
          <Code2
            className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-cyan-400"
            aria-hidden="true"
          />
          <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {displayLanguage}
          </span>
          <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
            ·
          </span>
          <span
            className="truncate font-mono text-[11px] text-blue-700 dark:text-cyan-300"
            title={filename}
          >
            {filename}
          </span>
          <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
            ·
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {lineCount} {lineCount === 1 ? 'línea' : 'líneas'}
          </span>
          {isStreamingOpen && (
            <>
              <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                ·
              </span>
              <span className="text-[11px] font-medium text-blue-600 dark:text-cyan-400 whitespace-nowrap">
                Generando...
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyCode}
            disabled={!code}
            title="Copiar código al portapapeles"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:bg-slate-700/90 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3 text-slate-500 dark:text-slate-300" />
            )}
            <span>{copied ? 'Copiado' : 'Copiar código'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCode}
            disabled={!code}
            title={`Descargar como ${filename}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-600/30 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-40 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-200 dark:hover:border-cyan-400/70 dark:hover:bg-cyan-500/25 whitespace-nowrap shrink-0"
          >
            {downloaded ? (
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Download className="h-3 w-3 text-blue-600 dark:text-cyan-300" />
            )}
            <span>{downloaded ? 'Descargado' : 'Descargar'}</span>
          </button>
        </div>
      </header>

      {/* Scrollable Code Viewport with Prism.js Highlighting */}
      <div className="pi-prism-code max-h-[480px] w-full overflow-x-auto overflow-y-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.6]">
        <div className="min-w-max">
          {highlightedLines.map((spans, idx) => (
            <div key={idx} className="flex items-start">
              <span
                aria-hidden="true"
                className="w-8 shrink-0 select-none pr-4 text-right text-slate-400 dark:text-slate-600 tabular-nums"
              >
                {idx + 1}
              </span>
              <code className="flex-1 whitespace-pre">
                {spans.length === 0 ? (
                  '\u200B'
                ) : (
                  spans.map((span, sIdx) =>
                    span.className ? (
                      <span key={sIdx} className={span.className}>
                        {span.text}
                      </span>
                    ) : (
                      span.text
                    ),
                  )
                )}
              </code>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
