import { useState } from 'react';
import { PI_ASSETS } from '../lib/pdfManualGenerator';
import type { WorkspaceView } from '../types/pi';

interface TopBarProps {
  activeView: WorkspaceView;
  accentBarClass: string;
  onSelectView: (view: WorkspaceView) => void;
  onNewSession: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'chat', label: 'Conversación' },
  { id: 'roles', label: 'Roles' },
  { id: 'memory', label: 'Memoria' },
  { id: 'manual', label: 'Manual' },
  { id: 'profile', label: 'Perfil' },
];

export function TopBar({
  activeView,
  accentBarClass,
  onSelectView,
  onNewSession,
}: TopBarProps) {
  const [logoError, setLogoError] = useState(false);

  return (
    <header className="shrink-0 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex h-14 items-center justify-between gap-8">
        {/* Zone 1: Single-line brand mark with 3D photographic Agent(π) icon */}
        <button
          type="button"
          onClick={() => onSelectView('chat')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
        >
          {logoError ? (
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-semibold text-white dark:bg-blue-600"
            >
              π
            </span>
          ) : (
            <img
              src={PI_ASSETS.logo}
              alt="Logo 3D del Agente Pi"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-8 w-8 rounded-lg border border-slate-300/70 object-cover dark:border-slate-700"
            />
          )}
          <span className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            Pi{' '}
            <span className="font-mono text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              3.1416
            </span>
          </span>
        </button>

        {/* Zone 2: 5 concise single-line text navigation links */}
        <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-6">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 h-0.5 ${accentBarClass}`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary CTA action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onNewSession}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            Nueva sesión
          </button>
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        aria-label="Navegación móvil"
        className="flex md:hidden items-center justify-between border-t border-slate-200 bg-white -mx-4 px-3 py-1.5 overflow-x-auto gap-1 dark:border-slate-800 dark:bg-slate-900"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 rounded-md ${
                active
                  ? 'text-blue-700 bg-blue-50 dark:text-blue-400 dark:bg-blue-950/60'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
