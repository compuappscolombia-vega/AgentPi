import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Video as VideoIcon,
  X,
} from 'lucide-react';
import { copyTextSafe } from '../lib/clipboard';
import { formatFileSize, parseCsvRows } from '../lib/fileAttachments';
import type { ChatAttachment } from '../types/pi';

interface AttachmentPreviewModalProps {
  attachment: ChatAttachment | null;
  onClose: () => void;
}

export function AttachmentPreviewModal({
  attachment,
  onClose,
}: AttachmentPreviewModalProps) {
  const [csvRawView, setCsvRawView] = useState(false);
  const [copied, setCopied] = useState(false);

  const generatedPdfBlobUrl = useMemo(() => {
    if (
      !attachment ||
      attachment.kind !== 'pdf' ||
      attachment.previewObjectUrl ||
      !attachment.base64Data
    ) {
      return null;
    }
    try {
      const binary = atob(attachment.base64Data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }, [attachment]);

  const pdfBlobUrl = attachment?.previewObjectUrl || generatedPdfBlobUrl;

  useEffect(() => {
    return () => {
      if (generatedPdfBlobUrl) URL.revokeObjectURL(generatedPdfBlobUrl);
    };
  }, [generatedPdfBlobUrl]);

  useEffect(() => {
    if (!attachment) return;
    setCsvRawView(false);
    setCopied(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attachment, onClose]);

  const parsedCsv = useMemo(() => {
    if (!attachment || attachment.kind !== 'csv' || !attachment.textContent) {
      return null;
    }
    return parseCsvRows(attachment.textContent, 150);
  }, [attachment]);

  if (!attachment) return null;

  const imageSrc =
    attachment.kind === 'image'
      ? attachment.base64Data
        ? `data:${attachment.mimeType};base64,${attachment.base64Data}`
        : attachment.previewDataUrl
      : undefined;

  const videoSrc =
    attachment.kind === 'video'
      ? attachment.previewDataUrl ||
        attachment.previewObjectUrl ||
        (attachment.base64Data
          ? `data:${attachment.mimeType || 'video/mp4'};base64,${attachment.base64Data}`
          : undefined)
      : undefined;

  const handleCopyText = async () => {
    if (!attachment.textContent) return;
    const ok = await copyTextSafe(attachment.textContent);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${attachment.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="pi-neon-card flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            {attachment.kind === 'image' ? (
              <ImageIcon className="h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
            ) : attachment.kind === 'video' ? (
              <VideoIcon className="h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
            ) : attachment.kind === 'csv' ? (
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
            ) : attachment.kind === 'zip' ? (
              <FileArchive className="h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                {attachment.name}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {attachment.kind.toUpperCase()} · {formatFileSize(attachment.sizeBytes)}
                {attachment.previewMeta ? ` · ${attachment.previewMeta}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {attachment.kind === 'csv' && attachment.textContent && (
              <button
                type="button"
                onClick={() => setCsvRawView((v) => !v)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {csvRawView ? 'Ver tabla' : 'Ver texto CSV'}
              </button>
            )}

            {attachment.textContent && (
              <button
                type="button"
                onClick={handleCopyText}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? 'Copiado' : 'Copiar'}</span>
              </button>
            )}

            <button
              type="button"
              aria-label="Cerrar vista previa"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4">
          {attachment.kind === 'image' && imageSrc && (
            <div className="flex items-center justify-center rounded-xl bg-slate-100 p-3 dark:bg-slate-950">
              <img
                src={imageSrc}
                alt={attachment.name}
                className="max-h-[70vh] w-auto rounded-lg object-contain"
              />
            </div>
          )}

          {attachment.kind === 'video' && videoSrc && (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl bg-slate-950 p-3">
              <video
                src={videoSrc}
                controls
                playsInline
                preload="metadata"
                className="max-h-[68vh] w-full rounded-lg bg-black"
              />
              <a
                href={videoSrc}
                download={attachment.name || 'video.mp4'}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
              >
                Abrir / Descargar video
              </a>
            </div>
          )}

          {attachment.kind === 'pdf' && (
            pdfBlobUrl ? (
              <iframe
                title={attachment.name}
                src={pdfBlobUrl}
                className="h-[70vh] w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800"
              />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                La vista previa embebida solo está disponible mientras el PDF binario permanece en la sesión actual; Pi ya recibió y procesó este documento.
              </div>
            )
          )}

          {attachment.kind === 'csv' && parsedCsv && !csvRawView && (
            <div className="space-y-2">
              {parsedCsv.totalRows > parsedCsv.rows.length && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mostrando las primeras {parsedCsv.rows.length} de {parsedCsv.totalRows} filas.
                </p>
              )}
              <div className="overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <tr>
                      {parsedCsv.headers.map((h, i) => (
                        <th
                          key={i}
                          className="border-b border-slate-200 px-3 py-2 font-semibold whitespace-nowrap dark:border-slate-700"
                        >
                          {h || `Col ${i + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {parsedCsv.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        {parsedCsv.headers.map((_, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-3 py-1.5 text-slate-700 whitespace-nowrap dark:text-slate-300"
                          >
                            {row[cIdx] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {((attachment.kind === 'text' && attachment.textContent !== undefined) ||
            (attachment.kind === 'csv' && csvRawView && attachment.textContent !== undefined)) && (
            <pre className="max-h-[68vh] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 whitespace-pre-wrap dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {attachment.textContent}
            </pre>
          )}

          {attachment.kind === 'zip' && (
            <div className="space-y-3">
              {attachment.zipSummary && (
                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Archivos totales</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                      {attachment.zipSummary.totalFiles}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Código / Config</p>
                    <p className="text-sm font-semibold text-violet-600 dark:text-violet-400 tabular-nums">
                      {attachment.zipSummary.sourceFiles}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Binarios / Assets</p>
                    <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                      {attachment.zipSummary.binaryFiles}
                    </p>
                  </div>
                </div>
              )}
              {attachment.zipSummary && attachment.zipSummary.topPaths.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <p className="mb-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Estructura detectada en el archivo .ZIP
                  </p>
                  <div className="max-h-40 overflow-y-auto font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 space-y-0.5">
                    {attachment.zipSummary.topPaths.map((p) => (
                      <div key={p} className="truncate">
                        {p}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {attachment.textContent && (
                <pre className="max-h-[45vh] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 whitespace-pre-wrap dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  {attachment.textContent}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
