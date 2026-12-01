import { Check, Palette } from 'lucide-react';
import { APP_THEMES } from '../lib/themes';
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
  if (variant === 'detailed') {
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Palette className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
            <span>Tema visual y descanso ocular (5 modos)</span>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {APP_THEMES.find((t) => t.id === value)?.name || 'Claro'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          {APP_THEMES.map((theme) => {
            const active = value === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onChange(theme.id)}
                title={theme.comfortNote}
                aria-pressed={active}
                className={`flex flex-col justify-between rounded-lg border p-2.5 text-left transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/30'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center -space-x-1">
                    <span
                      className="h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
                      style={{ backgroundColor: theme.swatches[0] }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
                      style={{ backgroundColor: theme.swatches[1] }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
                      style={{ backgroundColor: theme.swatches[2] }}
                    />
                  </div>
                  {active && (
                    <Check className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400 shrink-0" />
                  )}
                </div>

                <div className="mt-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {theme.name}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">
                    {theme.comfortNote}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
        <span className="inline-flex items-center gap-1 font-medium">
          <Palette className="h-3 w-3 text-blue-600 dark:text-cyan-400" />
          <span>Tema visual</span>
        </span>
        <span className="font-medium text-slate-800 dark:text-slate-200">
          {APP_THEMES.find((t) => t.id === value)?.name || 'Claro'}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Seleccionar tema visual"
        className="grid grid-cols-5 gap-1"
      >
        {APP_THEMES.map((theme) => {
          const active = value === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(theme.id)}
              title={`${theme.name}: ${theme.comfortNote}`}
              className={`flex flex-col items-center gap-1 rounded-md border px-1 py-1.5 text-[10px] font-medium transition-colors ${
                active
                  ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-200'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span className="flex items-center gap-0.5">
                <span
                  className="h-2.5 w-2.5 rounded-full border border-black/20 dark:border-white/25"
                  style={{ backgroundColor: theme.swatches[0] }}
                />
                <span
                  className="h-2.5 w-2.5 rounded-full border border-black/20 dark:border-white/25"
                  style={{ backgroundColor: theme.swatches[2] }}
                />
              </span>
              <span className="w-full truncate text-center leading-none">
                {theme.shortName}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
