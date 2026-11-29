import { useEffect, useState } from 'react';
import { Check, Code2, Copy, Download } from 'lucide-react';

interface CodeBlockCardProps {
  code: string;
  displayLanguage: string;
  filename: string;
  isStreamingOpen?: boolean;
}

export function CodeBlockCard({
  code,
  displayLanguage,
  filename,
  isStreamingOpen = false,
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

  const lines = code ? code.split('\n') : [''];
  const lineCount = code ? lines.length : 0;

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

  return (
    <section
      aria-label={`Bloque de código ${displayLanguage} (${filename})`}
      className="w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-300 bg-[#0b1220] text-slate-100 shadow-sm dark:border-slate-700/90 dark:bg-[#070d18]"
    >
      {/* Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#111a2e] px-3.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 text-slate-300">
          <Code2 className="h-3.5 w-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
          <span className="font-semibold text-slate-100 whitespace-nowrap">
            {displayLanguage}
          </span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span
            className="truncate font-mono text-[11px] text-cyan-300"
            title={filename}
          >
            {filename}
          </span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
            {lineCount} {lineCount === 1 ? 'línea' : 'líneas'}
          </span>
          {isStreamingOpen && (
            <>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="text-[11px] font-medium text-cyan-400 whitespace-nowrap">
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
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-700/90 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3 text-slate-300" />
            )}
            <span>{copied ? 'Copiado' : 'Copiar código'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCode}
            disabled={!code}
            title={`Descargar como ${filename}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition-colors hover:border-cyan-400/70 hover:bg-cyan-500/25 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {downloaded ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Download className="h-3 w-3 text-cyan-300" />
            )}
            <span>{downloaded ? 'Descargado' : 'Descargar'}</span>
          </button>
        </div>
      </header>

      {/* Scrollable Code Viewport */}
      <div className="max-h-[480px] w-full overflow-x-auto overflow-y-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.6]">
        <div className="flex min-w-max items-start">
          <div
            aria-hidden="true"
            className="select-none pr-4 text-right text-slate-600 tabular-nums"
          >
            {lines.map((_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          <pre className="m-0 flex-1 whitespace-pre text-slate-100">
            <code>{code}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
