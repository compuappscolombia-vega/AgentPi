import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Clapperboard,
  MessageSquare,
  PanelLeft,
  PanelLeftOpen,
  Settings,
  UserCircle2,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PI_ASSETS } from '../lib/pdfManualGenerator';
import { ControlPanelLogo3D } from './ControlPanelLogo3D';
import {
  BrandPiIcon3D,
  NavViewIcon3D,
  SessionsIcon3D,
} from './TopBarIcons3D';
import { PushNotificationBell } from './PushNotificationCenter';
import type { WorkspaceView } from '../types/pi';

interface TopBarProps {
  activeView: WorkspaceView;
  accentBarClass: string;
  logoSrc?: string;
  controlPanelOpen: boolean;
  sessionsSidebarOpen?: boolean;
  iconStyle?: '3d' | 'flat';
  onSelectView: (view: WorkspaceView) => void;
  onToggleControlPanel: () => void;
  onToggleSessions?: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceView;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
}> = [
  { id: 'chat', label: 'Conversación', icon: MessageSquare },
  {
    id: 'boardroom',
    label: 'Mesa Redonda - Sala de Juntas',
    shortLabel: 'Mesa Redonda',
    icon: Users,
  },
  { id: 'media', label: 'Estudio', icon: Clapperboard },
  { id: 'roles', label: 'Roles', icon: UserCog },
  { id: 'memory', label: 'Memoria', icon: Brain },
  { id: 'manual', label: 'Manual', icon: BookOpen },
  { id: 'profile', label: 'Perfil', icon: UserCircle2 },
];

interface IndicatorRect {
  left: number;
  width: number;
  ready: boolean;
}

export function TopBar({
  activeView,
  accentBarClass,
  logoSrc,
  controlPanelOpen,
  sessionsSidebarOpen = true,
  iconStyle = '3d',
  onSelectView,
  onToggleControlPanel,
  onToggleSessions,
}: TopBarProps) {
  const [logoError, setLogoError] = useState(false);
  const customLogo = logoSrc?.trim() && logoSrc.trim() !== PI_ASSETS.logo ? logoSrc.trim() : '';
  const resolvedLogo = logoSrc?.trim() || PI_ASSETS.logo;
  const is3d = iconStyle !== 'flat';

  const desktopNavRef = useRef<HTMLDivElement | null>(null);
  const desktopItemRefs = useRef<Partial<Record<WorkspaceView, HTMLButtonElement | null>>>({});
  const [desktopIndicator, setDesktopIndicator] = useState<IndicatorRect>({
    left: 0,
    width: 0,
    ready: false,
  });

  const mobileNavRef = useRef<HTMLDivElement | null>(null);
  const mobileItemRefs = useRef<Partial<Record<WorkspaceView, HTMLButtonElement | null>>>({});
  const [mobileIndicator, setMobileIndicator] = useState<IndicatorRect>({
    left: 0,
    width: 0,
    ready: false,
  });

  const updateIndicators = useCallback(() => {
    const dContainer = desktopNavRef.current;
    const dBtn = desktopItemRefs.current[activeView];
    if (dContainer && dBtn && dBtn.offsetWidth > 0) {
      setDesktopIndicator({
        left: dBtn.offsetLeft,
        width: dBtn.offsetWidth,
        ready: true,
      });
    }

    const mContainer = mobileNavRef.current;
    const mBtn = mobileItemRefs.current[activeView];
    if (mContainer && mBtn && mBtn.offsetWidth > 0) {
      setMobileIndicator({
        left: mBtn.offsetLeft,
        width: mBtn.offsetWidth,
        ready: true,
      });
    }
  }, [activeView]);

  useLayoutEffect(() => {
    updateIndicators();
  }, [updateIndicators, sessionsSidebarOpen, controlPanelOpen, iconStyle]);

  useEffect(() => {
    window.addEventListener('resize', updateIndicators);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateIndicators);
      if (desktopNavRef.current) ro.observe(desktopNavRef.current);
      if (mobileNavRef.current) ro.observe(mobileNavRef.current);
    }
    return () => {
      window.removeEventListener('resize', updateIndicators);
      ro?.disconnect();
    };
  }, [updateIndicators]);

  useEffect(() => {
    setLogoError(false);
  }, [resolvedLogo]);

  return (
    <header className="shrink-0 border-b border-slate-200/90 bg-white/95 backdrop-blur-md px-2 sm:px-4 lg:px-5 transition-colors duration-200 dark:border-slate-800/90 dark:bg-slate-900/95">
      <div className="flex h-13 sm:h-14 items-center justify-between gap-1.5 sm:gap-3 lg:gap-5 min-w-0">
        {/* Zone 1: Brand mark (3D Platinum or Flat according to iconStyle) */}
        <button
          type="button"
          aria-label="Inicio"
          data-no-neon-hover="true"
          onClick={() => onSelectView('chat')}
          className="flex items-center text-left whitespace-nowrap shrink-0 transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
        >
          {customLogo && !logoError ? (
            <img
              src={customLogo}
              alt="Pi Agent"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-9 w-9 object-contain drop-shadow-xs"
            />
          ) : is3d ? (
            <BrandPiIcon3D active className="h-9 w-9 shrink-0" />
          ) : logoError ? (
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-base font-semibold text-white dark:bg-blue-600"
            >
              π
            </span>
          ) : (
            <img
              src={resolvedLogo}
              alt="Pi Agent"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-9 w-9 object-contain drop-shadow-xs"
            />
          )}
        </button>

        {/* Zone 2: Sessions Toggle + Section navigation with smooth sliding active indicator */}
        <nav
          aria-label="Navegación principal"
          className="hidden md:flex flex-1 items-center justify-center gap-1 lg:gap-1.5 xl:gap-2 min-w-0 overflow-x-auto no-scrollbar"
        >
          {onToggleSessions && (
            <button
              type="button"
              data-no-neon-hover="true"
              onClick={onToggleSessions}
              aria-pressed={sessionsSidebarOpen}
              aria-label={
                sessionsSidebarOpen
                  ? 'Ocultar columna de chats y sesiones'
                  : 'Mostrar columna de chats y sesiones'
              }
              title={
                sessionsSidebarOpen
                  ? 'Ocultar columna de sesiones'
                  : 'Abrir columna de sesiones'
              }
              className={`group inline-flex h-9 w-9 items-center justify-center rounded-lg bg-transparent border-0 p-1 transition-all duration-200 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 shrink-0 ${
                sessionsSidebarOpen
                  ? 'text-blue-600 dark:text-cyan-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {is3d ? (
                <SessionsIcon3D
                  open={sessionsSidebarOpen}
                  active={sessionsSidebarOpen}
                  className="h-7 w-7 shrink-0"
                />
              ) : sessionsSidebarOpen ? (
                <PanelLeft className="h-[22px] w-[22px] shrink-0 stroke-[1.85]" />
              ) : (
                <PanelLeftOpen className="h-[22px] w-[22px] shrink-0 stroke-[1.85]" />
              )}
            </button>
          )}

          <div
            ref={desktopNavRef}
            className="relative flex items-center gap-0.5 lg:gap-1 xl:gap-1.5 rounded-xl bg-slate-100/70 p-1 dark:bg-slate-950/60"
          >
            {/* Sliding soft pill background */}
            <span
              aria-hidden="true"
              className={`pi-nav-indicator-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-lg bg-white shadow-xs ring-1 ring-slate-200/80 dark:bg-slate-800/95 dark:ring-slate-700/80 ${
                desktopIndicator.ready ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                width: `${desktopIndicator.width}px`,
                transform: `translate3d(${desktopIndicator.left}px, 0, 0)`,
              }}
            />

            {/* Sliding bottom accent line */}
            <span
              aria-hidden="true"
              className={`pi-nav-indicator-bar pointer-events-none absolute bottom-0.5 left-0 h-0.5 rounded-full ${accentBarClass} ${
                desktopIndicator.ready ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                width: `${Math.max(16, desktopIndicator.width - 14)}px`,
                transform: `translate3d(${desktopIndicator.left + 7}px, 0, 0)`,
              }}
            />

            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    desktopItemRefs.current[item.id] = el;
                  }}
                  type="button"
                  data-no-neon-hover="true"
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectView(item.id)}
                  className={`relative z-10 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs xl:text-[13px] font-medium transition-colors duration-200 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {is3d ? (
                    <NavViewIcon3D
                      view={item.id}
                      active={active}
                      className={`h-6 w-6 shrink-0 transition-transform duration-200 ${
                        active ? 'scale-105' : ''
                      }`}
                    />
                  ) : (
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors duration-200 ${
                        active
                          ? 'text-blue-600 dark:text-cyan-300'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="h-[19px] w-[19px] stroke-[1.85]" />
                    </span>
                  )}
                  <span className="hidden lg:inline">
                    {item.shortLabel ? (
                      <>
                        <span className="2xl:hidden">{item.shortLabel}</span>
                        <span className="hidden 2xl:inline">{item.label}</span>
                      </>
                    ) : (
                      item.label
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Zone 3: Real-time Notifications Bell + Control Panel Icon */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <PushNotificationBell onNavigateView={onSelectView} />
          <button
            type="button"
            data-no-neon-hover="true"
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
            className={`group inline-flex h-9 w-9 items-center justify-center rounded-full bg-transparent border-0 p-1 transition-all duration-200 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              controlPanelOpen
                ? is3d
                  ? 'pi-gear-btn-active'
                  : 'text-blue-600 dark:text-cyan-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {is3d ? (
              <ControlPanelLogo3D
                active={controlPanelOpen}
                className="h-7 w-7 shrink-0"
              />
            ) : (
              <Settings className="h-[22px] w-[22px] shrink-0 stroke-[1.85]" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile navigation strip with smooth sliding pill */}
      <nav
        aria-label="Navegación móvil"
        className="flex md:hidden items-center justify-start sm:justify-between border-t border-slate-200 bg-white -mx-2 sm:-mx-4 px-2 py-1 overflow-x-auto no-scrollbar gap-1 dark:border-slate-800 dark:bg-slate-900"
      >
        {onToggleSessions && (
          <button
            type="button"
            data-no-neon-hover="true"
            onClick={onToggleSessions}
            aria-pressed={sessionsSidebarOpen}
            aria-label={
              sessionsSidebarOpen
                ? 'Ocultar columna de sesiones'
                : 'Abrir columna de sesiones'
            }
            title={sessionsSidebarOpen ? 'Ocultar sesiones' : 'Abrir sesiones'}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 rounded-md transition-colors duration-200 ${
              sessionsSidebarOpen
                ? 'text-blue-700 bg-blue-50 dark:text-cyan-300 dark:bg-cyan-950/50'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {is3d ? (
              <SessionsIcon3D
                open={sessionsSidebarOpen}
                active={sessionsSidebarOpen}
                className="h-5 w-5 shrink-0"
              />
            ) : sessionsSidebarOpen ? (
              <PanelLeft className="h-5 w-5 shrink-0 stroke-[1.75]" />
            ) : (
              <PanelLeftOpen className="h-5 w-5 shrink-0 stroke-[1.75]" />
            )}
          </button>
        )}

        <div ref={mobileNavRef} className="relative flex items-center gap-0.5 shrink-0">
          <span
            aria-hidden="true"
            className={`pi-nav-indicator-pill pointer-events-none absolute top-0 bottom-0 left-0 rounded-md bg-blue-50 dark:bg-cyan-950/55 ${
              mobileIndicator.ready ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              width: `${mobileIndicator.width}px`,
              transform: `translate3d(${mobileIndicator.left}px, 0, 0)`,
            }}
          />
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  mobileItemRefs.current[item.id] = el;
                }}
                type="button"
                data-no-neon-hover="true"
                title={item.label}
                onClick={() => onSelectView(item.id)}
                className={`relative z-10 inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 rounded-md transition-colors duration-200 ${
                  active
                    ? 'text-blue-700 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {is3d ? (
                  <NavViewIcon3D
                    view={item.id}
                    active={active}
                    className="h-5 w-5 shrink-0"
                  />
                ) : (
                  <Icon className="h-5 w-5 shrink-0 stroke-[1.75]" />
                )}
                <span>{item.shortLabel || item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
