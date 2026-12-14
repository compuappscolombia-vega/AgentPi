import { useId } from 'react';
import type { WorkspaceView } from '../types/pi';

interface Icon3DProps {
  active?: boolean;
  className?: string;
}

interface PlatinumDefs {
  face: string;
  bevel: string;
  recess: string;
  sheen: string;
  rimGlow: string;
  shadow: string;
}

function usePlatinumIds(): PlatinumDefs {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    face: `${uid}_f`,
    bevel: `${uid}_b`,
    recess: `${uid}_r`,
    sheen: `${uid}_s`,
    rimGlow: `${uid}_g`,
    shadow: `${uid}_d`,
  };
}

function PlatinumSvgDefs({
  ids,
  active,
}: {
  ids: PlatinumDefs;
  active?: boolean;
}) {
  return (
    <defs>
      <linearGradient id={ids.face} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#f1f5f9" />
        <stop offset="22%" stopColor="#bcc4cf" />
        <stop offset="48%" stopColor="#7c8593" />
        <stop offset="72%" stopColor="#9aa3b0" />
        <stop offset="88%" stopColor="#565e6b" />
        <stop offset="100%" stopColor="#323842" />
      </linearGradient>

      <linearGradient id={ids.bevel} x1="5" y1="5" x2="57" y2="57" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
        <stop offset="34%" stopColor="#d0d7e2" stopOpacity="0.86" />
        <stop offset="68%" stopColor="#58606d" stopOpacity="0.92" />
        <stop offset="100%" stopColor="#191e26" stopOpacity="0.96" />
      </linearGradient>

      <linearGradient id={ids.recess} x1="14" y1="14" x2="50" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1b2028" />
        <stop offset="48%" stopColor="#383f4b" />
        <stop offset="100%" stopColor="#7b8492" />
      </linearGradient>

      <radialGradient id={ids.sheen} cx="28%" cy="22%" r="68%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.56" />
        <stop offset="48%" stopColor="#e2e8f0" stopOpacity="0.14" />
        <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
      </radialGradient>

      <linearGradient id={ids.rimGlow} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="var(--pi-neon-1, #38bdf8)" stopOpacity={active ? '0.95' : '0.35'} />
        <stop offset="52%" stopColor="#e2e8f0" stopOpacity={active ? '0.6' : '0.28'} />
        <stop offset="100%" stopColor="var(--pi-neon-2, #6366f1)" stopOpacity={active ? '0.95' : '0.35'} />
      </linearGradient>

      <filter id={ids.shadow} x="-18%" y="-18%" width="145%" height="145%">
        <feDropShadow dx="1.4" dy="2.9" stdDeviation="1.9" floodColor="#070a10" floodOpacity="0.6" />
      </filter>
    </defs>
  );
}

const EXTRUDE_LAYERS = [
  { dx: 3.1, dy: 3.6, fill: '#14171d' },
  { dx: 2.2, dy: 2.6, fill: '#282e38' },
  { dx: 1.3, dy: 1.6, fill: '#414957' },
  { dx: 0.55, dy: 0.7, fill: '#646e7d' },
];

export function BrandPiIcon3D({ active = true, className = 'h-9 w-9' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const basePlate = 'M 14 7 H 46 A 7 7 0 0 1 53 14 V 46 A 7 7 0 0 1 46 53 H 14 A 7 7 0 0 1 7 46 V 14 A 7 7 0 0 1 14 7 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={basePlate} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={basePlate} fill={`url(#${ids.recess})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.4" />
          <path d={basePlate} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="1.0" />
          <rect x="11" y="11" width="38" height="38" rx="5" fill="#171b22" stroke="#4c5563" strokeWidth="0.9" />
          {/* 3D Pi glyph */}
          <path
            d="M 18 22.5 C 21 20 28 20.5 42.5 20.5 V 24.5 H 35.5 V 38 C 35.5 40.5 37 41.5 38.5 41.5 C 39.8 41.5 41 40.5 41.5 39.2 L 43 42.5 C 41.5 44.6 39 45.5 36.8 45.5 C 33.2 45.5 31 43 31 38.5 V 24.5 H 25.5 V 37.5 C 25.5 41.8 24 44.5 21.8 45.4 L 18.8 43 C 20.4 41.5 21 39.4 21 37 V 24.5 H 18 V 22.5 Z"
            transform="translate(1.4 1.8)"
            fill="#0b0e14"
          />
          <path
            d="M 18 22.5 C 21 20 28 20.5 42.5 20.5 V 24.5 H 35.5 V 38 C 35.5 40.5 37 41.5 38.5 41.5 C 39.8 41.5 41 40.5 41.5 39.2 L 43 42.5 C 41.5 44.6 39 45.5 36.8 45.5 C 33.2 45.5 31 43 31 38.5 V 24.5 H 25.5 V 37.5 C 25.5 41.8 24 44.5 21.8 45.4 L 18.8 43 C 20.4 41.5 21 39.4 21 37 V 24.5 H 18 V 22.5 Z"
            fill={`url(#${ids.face})`}
            stroke={`url(#${ids.bevel})`}
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
          <path d={basePlate} fill={`url(#${ids.sheen})`} />
        </g>
      </svg>
    </span>
  );
}

export function ChatIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const bubblePath =
    'M 13 11 H 47 A 7 7 0 0 1 54 18 V 39 A 7 7 0 0 1 47 46 H 26 L 14 54 V 46 H 13 A 7 7 0 0 1 6 39 V 18 A 7 7 0 0 1 13 11 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={bubblePath} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={bubblePath} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.25" strokeLinejoin="round" />
          <path d={bubblePath} fill={`url(#${ids.sheen})`} />
          <path d={bubblePath} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" strokeLinejoin="round" />
          <rect x="13" y="18" width="34" height="21" rx="4" fill={`url(#${ids.recess})`} stroke="#212731" strokeWidth="0.9" />
          <rect x="17" y="23.5" width="22" height="3.2" rx="1.6" fill="#eef2f6" />
          <rect x="17" y="30.5" width="14" height="3.2" rx="1.6" fill={active ? 'var(--pi-neon-1, #38bdf8)' : '#b4bdc9'} />
          <circle cx="38" cy="32.1" r="2.1" fill={active ? 'var(--pi-neon-2, #818cf8)' : '#dce2eb'} />
        </g>
      </svg>
    </span>
  );
}

export function BoardroomIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const tableArc = 'M 10 38 C 10 31.5 19.5 28 30 28 C 40.5 28 50 31.5 50 38 V 47 C 50 50.5 46 53 41 53 H 19 C 14 53 10 50.5 10 47 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {/* Left and right executive nodes */}
          <circle cx="16.5" cy="21" r="6.5" fill="#232832" transform="translate(2 2.5)" />
          <circle cx="16.5" cy="21" r="6.3" fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1" />
          <circle cx="43.5" cy="21" r="6.5" fill="#232832" transform="translate(2 2.5)" />
          <circle cx="43.5" cy="21" r="6.3" fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1" />
          {/* Center executive hub head */}
          <circle cx="30" cy="16.5" r="8.2" fill="#1b2028" transform="translate(2.2 2.8)" />
          <circle cx="30" cy="16.5" r="8.0" fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" />
          <circle cx="30" cy="16.5" r="8.0" fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" />
          {/* Extruded Roundtable */}
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={tableArc} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={tableArc} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" />
          <path d={tableArc} fill={`url(#${ids.sheen})`} />
          <path d={tableArc} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.95" />
          <ellipse cx="30" cy="40.5" rx="13" ry="5.5" fill={`url(#${ids.recess})`} stroke="#202630" strokeWidth="0.9" />
          <circle cx="30" cy="40.5" r="2.8" fill={active ? 'var(--pi-neon-1, #38bdf8)' : '#cbd5e1'} />
        </g>
      </svg>
    </span>
  );
}

export function StudioIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const slateBox = 'M 9 22 H 51 V 47 A 5 5 0 0 1 46 52 H 14 A 5 5 0 0 1 9 47 V 22 Z';
  const clapperTop = 'M 8 15 L 49 8 L 51 17 L 10 24 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={slateBox} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={slateBox} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" />
          <path d={slateBox} fill={`url(#${ids.sheen})`} />
          <path d={slateBox} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" />
          {/* Tilted Clapper Top */}
          <path d={clapperTop} transform="translate(2 2.4)" fill="#181c24" />
          <path d={clapperTop} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.1" />
          <path d="M 16 14 L 22 13 L 19 22 L 13 23 Z" fill="#202630" />
          <path d="M 29 11.7 L 35 10.6 L 32 19.7 L 26 20.8 Z" fill="#202630" />
          <path d="M 42 9.4 L 47 8.5 L 44.5 17.5 L 39 18.5 Z" fill="#202630" />
          {/* Play prism inside studio */}
          <rect x="15" y="27" width="30" height="19" rx="3.5" fill={`url(#${ids.recess})`} stroke="#1d222b" strokeWidth="0.9" />
          <path
            d="M 26.5 31.2 L 37.5 36.5 L 26.5 41.8 Z"
            fill={active ? 'var(--pi-neon-1, #38bdf8)' : '#e2e8f0'}
            stroke="#0f172a"
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </span>
  );
}

export function RolesIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const badge = 'M 13 10 H 47 A 6 6 0 0 1 53 16 V 45 A 6 6 0 0 1 47 51 H 13 A 6 6 0 0 1 7 45 V 16 A 6 6 0 0 1 13 10 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={badge} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={badge} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" />
          <path d={badge} fill={`url(#${ids.sheen})`} />
          <path d={badge} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" />
          <rect x="11.5" y="14.5" width="37" height="32" rx="4" fill={`url(#${ids.recess})`} stroke="#202630" strokeWidth="0.9" />
          {/* Bust silhouette + precision gear emblem */}
          <circle cx="24.5" cy="25.5" r="5.5" fill={`url(#${ids.face})`} stroke="#e2e8f0" strokeWidth="0.8" />
          <path d="M 15.5 41.5 C 15.5 35.5 19.5 33 24.5 33 C 29.5 33 33.5 35.5 33.5 41.5 Z" fill={`url(#${ids.face})`} stroke="#cbd5e1" strokeWidth="0.8" />
          <circle cx="40.5" cy="36.5" r="6.2" fill={`url(#${ids.face})`} stroke={active ? 'var(--pi-neon-1, #38bdf8)' : '#e2e8f0'} strokeWidth="1.2" />
          <circle cx="40.5" cy="36.5" r="2.4" fill="#181c23" />
        </g>
      </svg>
    </span>
  );
}

export function MemoryIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const hexShell = 'M 30 6 L 51 18 V 42 L 30 54 L 9 42 V 18 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={hexShell} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={hexShell} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.25" strokeLinejoin="round" />
          <path d={hexShell} fill={`url(#${ids.sheen})`} />
          <path d={hexShell} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.95" strokeLinejoin="round" />
          <path d="M 30 12 L 45.5 21 V 39 L 30 48 L 14.5 39 V 21 Z" fill={`url(#${ids.recess})`} stroke="#20252f" strokeWidth="0.9" />
          {/* Neural web nodes */}
          <path d="M 30 30 L 21 23 M 30 30 L 39 23 M 30 30 L 21 37 M 30 30 L 39 37 M 30 30 L 30 18" stroke="#b8c2cf" strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="21" cy="23" r="2.3" fill="#e2e8f0" />
          <circle cx="39" cy="23" r="2.3" fill="#e2e8f0" />
          <circle cx="21" cy="37" r="2.3" fill="#e2e8f0" />
          <circle cx="39" cy="37" r="2.3" fill="#e2e8f0" />
          <circle cx="30" cy="18" r="2.3" fill="#e2e8f0" />
          <circle cx="30" cy="30" r="4.2" fill={active ? 'var(--pi-neon-1, #38bdf8)' : '#cbd5e1'} stroke="#0f172a" strokeWidth="0.9" />
        </g>
      </svg>
    </span>
  );
}

export function ManualIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const bookShape = 'M 8 13 C 16 10 24 11 30 15 C 36 11 44 10 52 13 V 48 C 44 45 36 46 30 50 C 24 46 16 45 8 48 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={bookShape} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={bookShape} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" strokeLinejoin="round" />
          <path d={bookShape} fill={`url(#${ids.sheen})`} />
          <path d={bookShape} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" strokeLinejoin="round" />
          <line x1="30" y1="15" x2="30" y2="50" stroke="#1e242e" strokeWidth="1.8" />
          <path d="M 14 21 H 24 M 14 28 H 24 M 14 35 H 22" stroke="#1d232d" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M 36 21 H 46 M 36 28 H 46 M 36 35 H 44" stroke="#1d232d" strokeWidth="2.1" strokeLinecap="round" />
          {/* Metallic bookmark ribbon */}
          <path d="M 39 11.5 V 26 L 42 23.2 L 45 26 V 11.5 Z" fill={active ? 'var(--pi-neon-1, #38bdf8)' : '#e2e8f0'} stroke="#0f172a" strokeWidth="0.7" />
        </g>
      </svg>
    </span>
  );
}

export function ProfileIcon3D({ active = false, className = 'h-7 w-7' }: Icon3DProps) {
  const ids = usePlatinumIds();
  const cx = 30;
  const cy = 30;
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <circle key={idx} cx={cx + l.dx} cy={cy + l.dy} r="22.5" fill={l.fill} />
          ))}
          <circle cx={cx} cy={cy} r="22.5" fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.25" />
          <circle cx={cx} cy={cy} r="22.5" fill={`url(#${ids.sheen})`} />
          <circle cx={cx} cy={cy} r="22.5" fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.95" />
          <circle cx={cx} cy={cy} r="17.5" fill={`url(#${ids.recess})`} stroke="#1d222b" strokeWidth="0.9" />
          <circle cx={cx} cy="24.5" r="5.8" fill={`url(#${ids.face})`} stroke="#eef2f6" strokeWidth="0.9" />
          <path
            d="M 18.5 42 C 19.5 35.5 24 32.8 30 32.8 C 36 32.8 40.5 35.5 41.5 42 A 16.5 16.5 0 0 1 18.5 42 Z"
            fill={active ? 'var(--pi-neon-1, #38bdf8)' : `url(#${ids.face})`}
            stroke="#e2e8f0"
            strokeWidth="0.85"
          />
        </g>
      </svg>
    </span>
  );
}

export function SessionsIcon3D({
  active = false,
  open = true,
  className = 'h-7 w-7',
}: Icon3DProps & { open?: boolean }) {
  const ids = usePlatinumIds();
  const frame = 'M 11 10 H 49 A 6 6 0 0 1 55 16 V 45 A 6 6 0 0 1 49 51 H 11 A 6 6 0 0 1 5 45 V 16 A 6 6 0 0 1 11 10 Z';
  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="pi-gear-3d-svg h-full w-full overflow-visible">
        <PlatinumSvgDefs ids={ids} active={active} />
        <g filter={`url(#${ids.shadow})`}>
          {EXTRUDE_LAYERS.map((l, idx) => (
            <path key={idx} d={frame} transform={`translate(${l.dx} ${l.dy})`} fill={l.fill} />
          ))}
          <path d={frame} fill={`url(#${ids.face})`} stroke={`url(#${ids.bevel})`} strokeWidth="1.2" />
          <path d={frame} fill={`url(#${ids.sheen})`} />
          <path d={frame} fill="none" stroke={`url(#${ids.rimGlow})`} strokeWidth="0.9" />
          {/* Left pane vs main pane */}
          <rect x="9.5" y="14.5" width="41" height="32" rx="3.5" fill={`url(#${ids.recess})`} stroke="#1d222b" strokeWidth="0.9" />
          <rect
            x="10.5"
            y="15.5"
            width={open ? '14' : '8'}
            height="30"
            rx="2.5"
            fill={open ? 'var(--pi-neon-1, #38bdf8)' : '#9aa3b0'}
            fillOpacity={open ? '0.88' : '0.65'}
          />
          <path
            d={open ? 'M 38 25 L 32 30.5 L 38 36' : 'M 32 25 L 38 30.5 L 32 36'}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </span>
  );
}

export function NavViewIcon3D({
  view,
  active,
  className = 'h-7 w-7',
}: {
  view: WorkspaceView;
  active?: boolean;
  className?: string;
}) {
  switch (view) {
    case 'chat':
      return <ChatIcon3D active={active} className={className} />;
    case 'boardroom':
      return <BoardroomIcon3D active={active} className={className} />;
    case 'media':
      return <StudioIcon3D active={active} className={className} />;
    case 'roles':
      return <RolesIcon3D active={active} className={className} />;
    case 'memory':
      return <MemoryIcon3D active={active} className={className} />;
    case 'manual':
      return <ManualIcon3D active={active} className={className} />;
    case 'profile':
      return <ProfileIcon3D active={active} className={className} />;
    default:
      return <ChatIcon3D active={active} className={className} />;
  }
}
