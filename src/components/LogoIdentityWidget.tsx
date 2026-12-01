import { useRef, useState } from 'react';
import { Check, ImagePlus, RotateCcw, Sparkles } from 'lucide-react';
import { PI_ASSETS } from '../lib/pdfManualGenerator';

interface LogoIdentityWidgetProps {
  customLogoUrl?: string;
  onChangeLogo: (nextLogoUrl: string) => void;
}

async function processLogoFileToDataUrl(file: File): Promise<string> {
  if (file.type === 'image/svg+xml') {
    const svgText = await file.text();
    if (svgText.length > 180_000) {
      throw new Error('El archivo SVG es demasiado pesado (máx. 180 KB).');
    }
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
      img.src = objectUrl;
    });

    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || maxDim, img.naturalHeight || maxDim));
    const width = Math.max(1, Math.round((img.naturalWidth || 256) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 256) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar el lienzo de imagen.');
    ctx.drawImage(img, 0, 0, width, height);

    const webp = canvas.toDataURL('image/webp', 0.9);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function LogoIdentityWidget({
  customLogoUrl = '',
  onChangeLogo,
}: LogoIdentityWidgetProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlDraft, setUrlDraft] = useState(
    customLogoUrl && !customLogoUrl.startsWith('data:') ? customLogoUrl : '',
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeSrc = customLogoUrl.trim() || PI_ASSETS.logo;
  const isOfficial = !customLogoUrl.trim() || customLogoUrl === PI_ASSETS.logo;
  const isClassic = customLogoUrl === PI_ASSETS.classicLogo;

  const notify = (msg: string) => {
    setError(null);
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2200);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      onChangeLogo(dataUrl);
      setUrlDraft('');
      notify('Logo aplicado en vivo sin reiniciar el servidor.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error procesando el logo.');
    }
  };

  const handleApplyUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = urlDraft.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean) && !clean.startsWith('/')) {
      setError('Ingresa una URL https:// o ruta local que inicie con /.');
      return;
    }
    onChangeLogo(clean);
    notify('Logo por URL aplicado al instante.');
  };

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Logo e identidad de PiAgent
          </h3>
        </div>
        <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
          Cambio en vivo
        </span>
      </div>

      <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
        <img
          src={activeSrc}
          alt="Logo actual de PiAgent"
          className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate">
            {isOfficial
              ? 'Logo Oficial PiAgent (π)'
              : isClassic
                ? 'Logo Clásico 3D (π)'
                : 'Logo personalizado'}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
            >
              <ImagePlus className="h-3 w-3" />
              <span>Subir imagen</span>
            </button>
            {!isOfficial && (
              <button
                type="button"
                onClick={() => {
                  onChangeLogo('');
                  setUrlDraft('');
                  notify('Logo oficial restaurado.');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Oficial</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <form onSubmit={handleApplyUrl} className="flex items-center gap-1.5">
        <input
          type="text"
          value={urlDraft}
          onChange={(e) => setUrlDraft(e.target.value)}
          placeholder="O pega URL de logo (https://... o /assets/...)"
          className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={!urlDraft.trim()}
          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          Aplicar
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            onChangeLogo('');
            setUrlDraft('');
            notify('Logo Oficial PiAgent activo.');
          }}
          className={`rounded border px-2 py-1 text-[10px] font-medium transition-colors ${
            isOfficial
              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-300'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          Oficial PiAgent
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeLogo(PI_ASSETS.classicLogo);
            setUrlDraft('');
            notify('Logo Clásico activo.');
          }}
          className={`rounded border px-2 py-1 text-[10px] font-medium transition-colors ${
            isClassic
              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-300'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          Clásico π
        </button>
      </div>

      {notice && (
        <p className="flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
          <Check className="h-3 w-3 shrink-0" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>
      )}
    </section>
  );
}
