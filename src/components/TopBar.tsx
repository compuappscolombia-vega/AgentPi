import { useEffect, useState } from 'react';
import { PI_ASSETS } from '../lib/pdfManualGenerator';
import { ControlPanelLogo3D } from './ControlPanelLogo3D';
import type { WorkspaceView } from '../types/pi';

interface TopBarProps {
  activeView: WorkspaceView;
  accentBarClass: string;
  logoSrc?: string;
  controlPanelOpen: boolean;
  onSelectView: (view: WorkspaceView) => void;
  onToggleControlPanel: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string; shortLabel?: string }> = [
  { id: 'chat', label: 'Conversación' },
  { id: 'boardroom', label: 'Mesa Redonda - Sala de Juntas', shortLabel: 'Mesa Redonda' },
  { id: 'media', label: 'Estudio' },
  { id: 'roles', label: 'Roles' },
  { id: 'memory', label: 'Memoria' },
  { id: 'manual', label: 'Manual' },
  { id: 'profile', label: 'Perfil' },
];

export function TopBar({
  activeView,
  accentBarClass,
  logoSrc,
  controlPanelOpen,
  onSelectView,
  onToggleControlPanel,
}: TopBarProps) {
  const [logoError, setLogoError] = useState(false);
  const resolvedLogo = logoSrc?.trim() || PI_ASSETS.logo;

  useEffect(() => {
    setLogoError(false);
  }, [resolvedLogo]);

  return (
    <header className="shrink-0 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex h-14 items-center justify-between gap-8">
        {/* Zone 1: Single logo mark */}
        <button
          type="button"
          aria-label="Inicio"
          data-no-neon-hover="true"
          onClick={() => onSelectView('chat')}
          className="flex items-center text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
        >
          {logoError ? (
            <span
              aria-hidden="true"
              className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-base font-semibold text-white dark:bg-blue-600"
            >
              π
            </span>
          ) : (
            <img
              src={resolvedLogo}
              alt="Pi Agent"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-10 w-10 object-contain drop-shadow-xs"
            />
          )}
        </button>

        {/* Zone 2: Concise single-line text navigation links */}
        <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-3.5 lg:gap-5 xl:gap-6 min-w-0">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => onSelectView(item.id)}
                className={`relative rounded-lg px-2.5 py-2 text-xs lg:text-sm font-medium transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.shortLabel ? (
                  <>
                    <span className="xl:hidden">{item.shortLabel}</span>
                    <span className="hidden xl:inline">{item.label}</span>
                  </>
                ) : (
                  item.label
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-1.5 bottom-0.5 h-0.5 rounded-full ${accentBarClass}`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Hyper-Realistic 3D Platinum Gear Control Panel button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onToggleControlPanel}
            aria-pressed={controlPanelOpen}
            aria-label={
              controlPanelOpen
                ? 'Cerrar Panel de Control'
                : 'Abrir Panel de Control'
            }
            title={
              controlPanelOpen
                ? 'Cerrar Panel de Control'
                : 'Abrir Panel de Control'
            }
            className={`group pi-neon-subtle inline-flex items-center gap-2 rounded-xl px-2 py-1 transition-all duration-150 hover:scale-[1.03] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              controlPanelOpen ? 'pi-gear-btn-active' : ''
            }`}
          >
            <ControlPanelLogo3D
              active={controlPanelOpen}
              className="h-9 w-9 sm:h-10 sm:w-10 shrink-0"
            />
            <span className="hidden xl:inline pr-1 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
              Panel
            </span>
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
