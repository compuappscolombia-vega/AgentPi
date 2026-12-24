import { useEffect, useState } from 'react';
import { Download, Film, RefreshCw } from 'lucide-react';

export interface AssetBridgeVideoRef {
  filename: string;
  playbackUrl: string;
  statusUrl: string;
}

const VIDEO_URL_REGEX =
  /(?:https?:\/\/(?:localhost|127\.0\.0\.1):5000\/video\/|\/api\/asset-bridge\/video\/)([a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(?:mp4|webm|mov))/gi;

/**
 * Extracts verified Asset Bridge video references from Markdown/text responses
 * without ever rendering untrusted raw HTML.
 */
export function extractAssetBridgeVideos(text: string): AssetBridgeVideoRef[] {
  if (!text) return [];
  const seen = new Set<string>();
  const results: AssetBridgeVideoRef[] = [];
  const regex = new RegExp(VIDEO_URL_REGEX.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const filename = match[1];
    if (!filename || seen.has(filename.toLowerCase())) continue;
    seen.add(filename.toLowerCase());
    const encoded = encodeURIComponent(filename);
    results.push({
      filename,
      playbackUrl: `/api/asset-bridge/video/${encoded}`,
      statusUrl: `/api/asset-bridge/status/${encoded}`,
    });
  }
  return results;
}

interface AssetBridgeVideoPlayerProps {
  video: AssetBridgeVideoRef;
}

export function AssetBridgeVideoPlayer({ video }: AssetBridgeVideoPlayerProps) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  const checkStatus = async () => {
    setChecking(true);
    try {
      const res = await fetch(video.statusUrl);
      if (!res.ok) {
        setReady(false);
        return;
      }
      const data = (await res.json()) as { ready?: boolean };
      setReady(Boolean(data.ready));
    } catch {
      setReady(false);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.statusUrl]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-slate-100 shadow-sm dark:border-slate-700">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate font-medium text-slate-100">{video.filename}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void checkStatus()}
            title="Verificar estado en Asset Bridge"
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
          {ready && (
            <a
              href={video.playbackUrl}
              download={video.filename}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
            >
              <Download className="h-3 w-3" />
              <span>MP4</span>
            </a>
          )}
        </div>
      </div>

      {ready ? (
        <video
          className="block max-h-[380px] w-full bg-black"
          controls
          preload="metadata"
          src={video.playbackUrl}
        >
          Tu navegador no soporta reproducción de video HTML5.
        </video>
      ) : (
        <div className="flex flex-col items-center justify-center gap-1 px-4 py-6 text-center text-xs text-slate-300">
          <p className="font-medium text-slate-100">
            {ready === null
              ? 'Verificando archivo en Asset Bridge...'
              : 'Video aún no disponible en ./assets/render_output'}
          </p>
          <p className="text-[11px] text-slate-400">
            Guarda {video.filename} en ./assets/render_output o ejecuta scripts/render_manager.py y pulsa Actualizar.
          </p>
        </div>
      )}
    </div>
  );
}
