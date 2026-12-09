import { useId } from 'react';

interface ControlPanelLogo3DProps {
  active?: boolean;
  className?: string;
}

/**
 * Generates involute-inspired precision spur gear SVG path around (cx, cy).
 */
function buildGearPath(
  cx: number,
  cy: number,
  teeth: number,
  outerR: number,
  rootR: number,
  toothTopRatio = 0.24,
  toothBaseRatio = 0.42,
): string {
  const step = (Math.PI * 2) / teeth;
  const points: string[] = [];

  for (let i = 0; i < teeth; i += 1) {
    const centerAngle = i * step - Math.PI / 2;
    const baseHalf = step * (toothBaseRatio * 0.5);
    const tipHalf = step * (toothTopRatio * 0.5);
    const midR = rootR + (outerR - rootR) * 0.55;
    const flankHalf = (baseHalf + tipHalf) * 0.52;

    const a1 = centerAngle - baseHalf;
    const a2 = centerAngle - flankHalf;
    const a3 = centerAngle - tipHalf;
    const a4 = centerAngle + tipHalf;
    const a5 = centerAngle + flankHalf;
    const a6 = centerAngle + baseHalf;

    const p1 = `${(cx + Math.cos(a1) * rootR).toFixed(2)},${(cy + Math.sin(a1) * rootR).toFixed(2)}`;
    const p2 = `${(cx + Math.cos(a2) * midR).toFixed(2)},${(cy + Math.sin(a2) * midR).toFixed(2)}`;
    const p3 = `${(cx + Math.cos(a3) * outerR).toFixed(2)},${(cy + Math.sin(a3) * outerR).toFixed(2)}`;
    const p4 = `${(cx + Math.cos(a4) * outerR).toFixed(2)},${(cy + Math.sin(a4) * outerR).toFixed(2)}`;
    const p5 = `${(cx + Math.cos(a5) * midR).toFixed(2)},${(cy + Math.sin(a5) * midR).toFixed(2)}`;
    const p6 = `${(cx + Math.cos(a6) * rootR).toFixed(2)},${(cy + Math.sin(a6) * rootR).toFixed(2)}`;

    if (i === 0) {
      points.push(`M ${p1}`);
    } else {
      points.push(`A ${rootR} ${rootR} 0 0 1 ${p1}`);
    }
    points.push(`L ${p2} L ${p3} L ${p4} L ${p5} L ${p6}`);
  }

  points.push('Z');
  return points.join(' ');
}

const GEAR_TEETH = 12;
const FRONT_GEAR_PATH = buildGearPath(30.4, 29.8, GEAR_TEETH, 25.4, 20.1);
const EXTRUSION_OFFSETS: Array<{ dx: number; dy: number; fill: string }> = [
  { dx: 3.4, dy: 4.1, fill: '#14171d' },
  { dx: 2.8, dy: 3.4, fill: '#222730' },
  { dx: 2.2, dy: 2.7, fill: '#303744' },
  { dx: 1.6, dy: 2.0, fill: '#414957' },
  { dx: 1.0, dy: 1.3, fill: '#555e6d' },
  { dx: 0.45, dy: 0.6, fill: '#6c7585' },
];

const BOLT_ANGLES = [0, 60, 120, 180, 240, 300];

export function ControlPanelLogo3D({
  active = false,
  className = 'h-10 w-10',
}: ControlPanelLogo3DProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const idFace = `${uid}_plat_face`;
  const idBevel = `${uid}_plat_bevel`;
  const idRecess = `${uid}_plat_recess`;
  const idHub = `${uid}_plat_hub`;
  const idBoreWall = `${uid}_plat_bore_wall`;
  const idSheen = `${uid}_plat_sheen`;
  const idRimGlow = `${uid}_plat_rim_glow`;
  const idDropShadow = `${uid}_plat_shadow`;

  const cx = 30.4;
  const cy = 29.8;

  return (
    <span className={`pi-gear-3d-wrap inline-flex items-center justify-center ${active ? 'pi-gear-3d-active' : ''} ${className}`}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="pi-gear-3d-svg h-full w-full overflow-visible"
      >
        <defs>
          {/* Hyper-realistic platinum rat-gray brushed metal face */}
          <linearGradient id={idFace} x1="8" y1="6" x2="54" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#eef2f6" />
            <stop offset="20%" stopColor="#b8c0cb" />
            <stop offset="44%" stopColor="#7a8390" />
            <stop offset="68%" stopColor="#9aa3b0" />
            <stop offset="86%" stopColor="#58606d" />
            <stop offset="100%" stopColor="#353b45" />
          </linearGradient>

          {/* Specular chamfer bevel edge */}
          <linearGradient id={idBevel} x1="6" y1="5" x2="55" y2="55" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="32%" stopColor="#cfd6e0" stopOpacity="0.85" />
            <stop offset="65%" stopColor="#59616e" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#1b2028" stopOpacity="0.95" />
          </linearGradient>

          {/* CNC recessed planetary groove shadow-to-sheen */}
          <linearGradient id={idRecess} x1="16" y1="15" x2="45" y2="45" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#21262e" />
            <stop offset="45%" stopColor="#3a414d" />
            <stop offset="78%" stopColor="#666f7d" />
            <stop offset="100%" stopColor="#8d96a4" />
          </linearGradient>

          {/* Machined central hub */}
          <radialGradient id={idHub} cx="38%" cy="32%" r="70%">
            <stop offset="0%" stopColor="#f5f8fc" />
            <stop offset="35%" stopColor="#b6bec9" />
            <stop offset="72%" stopColor="#6c7583" />
            <stop offset="100%" stopColor="#363c46" />
          </radialGradient>

          {/* Inner bore 3D cylindrical depth */}
          <linearGradient id={idBoreWall} x1="23" y1="22" x2="39" y2="39" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#171b21" />
            <stop offset="50%" stopColor="#4f5764" />
            <stop offset="100%" stopColor="#cdd4de" />
          </linearGradient>

          {/* Anisotropic brushed metal sheen sweep */}
          <radialGradient id={idSheen} cx="30%" cy="24%" r="65%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.58" />
            <stop offset="45%" stopColor="#e2e8f0" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
          </radialGradient>

          {/* Subtle theme neon metallic reflection on active/hover */}
          <linearGradient id={idRimGlow} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--pi-neon-1, #38bdf8)" stopOpacity={active ? '0.85' : '0.32'} />
            <stop offset="55%" stopColor="#e2e8f0" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--pi-neon-2, #6366f1)" stopOpacity={active ? '0.85' : '0.32'} />
          </linearGradient>

          <filter id={idDropShadow} x="-15%" y="-15%" width="140%" height="140%">
            <feDropShadow dx="1.5" dy="3.2" stdDeviation="2.1" floodColor="#090c12" floodOpacity="0.62" />
          </filter>
        </defs>

        <g filter={`url(#${idDropShadow})`}>
          {/* True 3D Extruded Gunmetal Rat-Gray Side Thickness */}
          {EXTRUSION_OFFSETS.map((layer, idx) => (
            <path
              key={idx}
              d={FRONT_GEAR_PATH}
              transform={`translate(${layer.dx} ${layer.dy})`}
              fill={layer.fill}
              stroke="#0f1319"
              strokeWidth="0.35"
            />
          ))}

          {/* Front Hyper-Realistic Platinum Rat-Gray Machined Face */}
          <path
            d={FRONT_GEAR_PATH}
            fill={`url(#${idFace})`}
            stroke={`url(#${idBevel})`}
            strokeWidth="1.25"
            strokeLinejoin="round"
          />

          {/* Metallic Anisotropic Sheen Overlay */}
          <path d={FRONT_GEAR_PATH} fill={`url(#${idSheen})`} />

          {/* Subtle Theme Neon Rim Specular Catchlight */}
          <path
            d={FRONT_GEAR_PATH}
            fill="none"
            stroke={`url(#${idRimGlow})`}
            strokeWidth="0.7"
            strokeLinejoin="round"
          />

          {/* Outer Machined Shoulder Ring */}
          <circle
            cx={cx}
            cy={cy}
            r="17.8"
            fill="none"
            stroke="#e2e8f0"
            strokeOpacity="0.48"
            strokeWidth="0.75"
          />
          <circle
            cx={cx}
            cy={cy}
            r="17.1"
            fill="none"
            stroke="#1e242d"
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />

          {/* Recessed CNC Planetary Channel */}
          <circle
            cx={cx}
            cy={cy}
            r="16.4"
            fill={`url(#${idRecess})`}
            stroke="#1f242c"
            strokeWidth="0.9"
          />

          {/* Bottom-right catchlight inside recessed channel */}
          <path
            d={`M ${cx - 11.4} ${cy + 11.4} A 16.1 16.1 0 0 0 ${cx + 11.4} ${cy - 11.4}`}
            fill="none"
            stroke="#d8dfe8"
            strokeOpacity="0.45"
            strokeWidth="0.8"
          />

          {/* 6 Countersunk 3D Allen Bolts around Hub */}
          {BOLT_ANGLES.map((deg) => {
            const rad = ((deg - 30) * Math.PI) / 180;
            const bx = cx + Math.cos(rad) * 13.0;
            const by = cy + Math.sin(rad) * 13.0;
            return (
              <g key={deg}>
                <circle cx={bx + 0.3} cy={by + 0.35} r="2.15" fill="#181c23" />
                <circle cx={bx} cy={by} r="1.85" fill={`url(#${idHub})`} stroke="#454d59" strokeWidth="0.35" />
                <circle cx={bx} cy={by} r="0.72" fill="#1e232b" />
                <circle cx={bx - 0.55} cy={by - 0.55} r="0.4" fill="#ffffff" fillOpacity="0.85" />
              </g>
            );
          })}

          {/* Raised Machined Central Bearing Collar */}
          <circle
            cx={cx + 0.55}
            cy={cy + 0.65}
            r="9.8"
            fill="#1f242d"
          />
          <circle
            cx={cx}
            cy={cy}
            r="9.6"
            fill={`url(#${idHub})`}
            stroke={`url(#${idBevel})`}
            strokeWidth="1"
          />

          {/* Inner Precision Race Ring */}
          <circle
            cx={cx}
            cy={cy}
            r="7.1"
            fill="none"
            stroke="#2a303a"
            strokeWidth="0.8"
          />
          <circle
            cx={cx}
            cy={cy}
            r="6.4"
            fill="none"
            stroke="#f1f5f9"
            strokeOpacity="0.55"
            strokeWidth="0.6"
          />

          {/* 3D Cylindrical Inner Axle Bore Wall + Hollow Center */}
          <circle
            cx={cx}
            cy={cy}
            r="5.6"
            fill={`url(#${idBoreWall})`}
            stroke="#161a21"
            strokeWidth="0.7"
          />
          {/* Hollow transparent shaft opening */}
          <circle
            cx={cx + 0.4}
            cy={cy + 0.45}
            r="4.1"
            fill="#0b0e14"
            fillOpacity="0.78"
            stroke="#9aa3b0"
            strokeOpacity="0.45"
            strokeWidth="0.65"
          />
          {/* Top-left bright platinum catchlight crescent */}
          <path
            d={`M ${cx - 8.2} ${cy - 2.4} A 8.6 8.6 0 0 1 ${cx + 2.6} ${cy - 8.1}`}
            fill="none"
            stroke="#ffffff"
            strokeOpacity="0.8"
            strokeWidth="0.95"
            strokeLinecap="round"
          />
        </g>
      </svg>
    </span>
  );
}
