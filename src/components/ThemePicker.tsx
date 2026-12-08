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
          <div
            className="flex h-4 w-8 shrink-0 items-center justify-end rounded-md border border-black/20 px-0.5 dark:border-white/25"
            aria-hidden="true"
            style={{
              backgroundImage: `linear-gradient(135deg, ${current.swatches[0]} 0%, ${current.swatches[1]} 52%, ${current.swatches[2]} 100%)`,
              boxShadow: `0 0 8px -1px ${current.swatches[2]}`,
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: current.swatches[3],
                boxShadow: `0 0 6px ${current.swatches[3]}`,
              }}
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
          className={`pi-neon-card absolute z-50 w-full min-w-[260px] max-h-80 overflow-y-auto rounded-xl p-1.5 shadow-xl space-y-1 ${
            variant === 'compact' ? 'bottom-full mb-1.5 left-0' : 'top-full mt-1.5 left-0'
          }`}
        >
          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200/70 dark:border-slate-800">
            <span>Temas e interfaz ({APP_THEMES.length})</span>
            <span>Gradiente · Neón vivo</span>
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
                style={
                  active
                    ? {
                        borderColor: theme.swatches[2],
                        boxShadow: `0 0 12px -4px ${theme.swatches[2]}`,
                      }
                    : undefined
                }
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left transition-all ${
                  active
                    ? 'bg-blue-50/80 text-slate-900 dark:bg-slate-800/80 dark:text-white'
                    : 'border-transparent text-slate-700 hover:bg-slate-200/50 dark:text-slate-200 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-6 w-9 shrink-0 items-center justify-between rounded-md border px-1"
                    aria-hidden="true"
                    style={{
                      borderColor: theme.swatches[2],
                      backgroundImage: `linear-gradient(135deg, ${theme.swatches[0]} 0%, ${theme.swatches[1]} 55%, ${theme.swatches[2]}55 100%)`,
                      boxShadow: `0 0 9px -3px ${theme.swatches[2]}`,
                    }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{
                        backgroundColor: theme.swatches[2],
                        boxShadow: `0 0 5px ${theme.swatches[2]}`,
                      }}
                    />
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: theme.swatches[3],
                        boxShadow: `0 0 5px ${theme.swatches[3]}`,
                      }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold">{theme.name}</p>
                      <span
                        className="rounded px-1 py-0.2 text-[9px] font-medium"
                        style={{
                          backgroundColor: `${theme.swatches[2]}22`,
                          color: theme.isDark ? theme.swatches[2] : theme.swatches[3],
                        }}
                      >
                        {theme.buttonStyleLabel}
                      </span>
                    </div>
                    <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      {theme.comfortNote}
                    </p>
                  </div>
                </div>
                {active && (
                  <Check
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: theme.swatches[2] }}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
