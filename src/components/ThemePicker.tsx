import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import { APP_THEMES, getAppThemeMeta } from '../lib/themes';
import type { AppThemeId } from '../types/pi';

interface ThemePickerProps {
  value: AppThemeId;
  onChange: (theme: AppThemeId) => void;
  variant?: 'compact' | 'detailed';
}

export function ThemePicker({
  value,
  onChange,
  variant = 'compact',
}: ThemePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const current = getAppThemeMeta(value);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Seleccionar tema visual"
        onClick={() => setOpen((v) => !v)}
        className={`pi-neon-subtle flex w-full items-center justify-between gap-2 rounded-lg text-left transition-colors ${
          variant === 'detailed' ? 'px-3 py-2' : 'px-2.5 py-1.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Palette className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-cyan-400" />
          <div className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
            <span
              className="h-3 w-3 rounded-full border border-black/20 dark:border-white/25"
              style={{ backgroundColor: current.swatches[0] }}
            />
            <span
              className="h-3 w-3 rounded-full border border-black/20 dark:border-white/25"
              style={{ backgroundColor: current.swatches[1] }}
            />
            <span
              className="h-3 w-3 rounded-full border border-black/20 dark:border-white/25"
              style={{ backgroundColor: current.swatches[2] }}
            />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-xs font-medium text-slate-900 dark:text-slate-100">
              {current.name}
            </span>
            {variant === 'detailed' && (
              <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                Botones: {current.buttonStyleLabel} · {APP_THEMES.length} temas disponibles
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {variant === 'compact' && (
            <span className="hidden sm:inline font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {current.buttonStyleLabel}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-500 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Lista de temas visuales"
          className={`pi-neon-card absolute z-50 w-full min-w-[240px] max-h-72 overflow-y-auto rounded-xl p-1.5 shadow-xl space-y-1 ${
            variant === 'compact' ? 'bottom-full mb-1.5 left-0' : 'top-full mt-1.5 left-0'
          }`}
        >
          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200/70 dark:border-slate-800">
            <span>Temas e interfaz ({APP_THEMES.length})</span>
            <span>Colores · Botones</span>
          </div>
          {APP_THEMES.map((theme) => {
            const active = value === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(theme.id);
                  setOpen(false);
                }}
                title={theme.comfortNote}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  active
                    ? 'bg-blue-50 text-blue-900 dark:bg-cyan-950/50 dark:text-cyan-100'
                    : 'text-slate-700 hover:bg-slate-100/80 dark:text-slate-200 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/20 dark:border-white/25"
                      style={{ backgroundColor: theme.swatches[0] }}
                    />
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/20 dark:border-white/25"
                      style={{ backgroundColor: theme.swatches[1] }}
                    />
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/20 dark:border-white/25"
                      style={{ backgroundColor: theme.swatches[2] }}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{theme.name}</p>
                    <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      Botones: {theme.buttonStyleLabel} · {theme.comfortNote}
                    </p>
                  </div>
                </div>
                {active && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-cyan-400" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
