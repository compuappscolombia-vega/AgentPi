import type { AppThemeId } from '../types/pi';

export interface AppThemeMeta {
  id: AppThemeId;
  name: string;
  shortName: string;
  comfortNote: string;
  buttonStyleLabel: string;
  isDark: boolean;
  /** Preview swatches: [canvasBg, cardGradMid, neonPrimary, neonSecondary] */
  swatches: [string, string, string, string];
}

export const APP_THEMES: AppThemeMeta[] = [
  {
    id: 'light',
    name: 'Claro',
    shortName: 'Claro',
    comfortNote: 'Gris perla mate suave sin blanco cegador con halo neón azul-índigo vivo.',
    buttonStyleLabel: 'Clásico',
    isDark: false,
    swatches: ['#e2e8f0', '#edf1f7', '#0284c7', '#6366f1'],
  },
  {
    id: 'dark',
    name: 'Oscuro',
    shortName: 'Oscuro',
    comfortNote: 'Carbón espacial profundo con neón eléctrico cian-menta palpitante.',
    buttonStyleLabel: 'Neón',
    isDark: true,
    swatches: ['#070b12', '#101826', '#22d3ee', '#34d399'],
  },
  {
    id: 'silver',
    name: 'Plata Mate',
    shortName: 'Plata',
    comfortNote: 'Aluminio cepillado y humo metálico con destello neón acero-violeta.',
    buttonStyleLabel: 'Satinado',
    isDark: false,
    swatches: ['#cbd2dc', '#dde3ec', '#0ea5e9', '#8b5cf6'],
  },
  {
    id: 'paper',
    name: 'Papel Cálido',
    shortName: 'Papel',
    comfortNote: 'Pergamino toscano cálido anti-fatiga con bordes neón ámbar y turquesa.',
    buttonStyleLabel: 'Editorial',
    isDark: false,
    swatches: ['#e9dfc9', '#f2ead8', '#d97706', '#0d9488'],
  },
  {
    id: 'sage',
    name: 'Bosque Sereno',
    shortName: 'Bosque',
    comfortNote: 'Selva nocturna profunda con bioluminiscencia esmeralda y lima neón.',
    buttonStyleLabel: 'Botánico',
    isDark: true,
    swatches: ['#081711', '#10291e', '#10b981', '#a3e635'],
  },
  {
    id: 'nord',
    name: 'Ártico Nord',
    shortName: 'Nord',
    comfortNote: 'Fiordo ártico crepuscular con gradientes neón hielo, lavanda y menta.',
    buttonStyleLabel: 'Nórdico',
    isDark: true,
    swatches: ['#151d2b', '#202b3f', '#7dd3fc', '#818cf8'],
  },
  {
    id: 'mint',
    name: 'Glaciar Menta',
    shortName: 'Menta',
    comfortNote: 'Niebla pistacho mate sin blanco puro y pulso neón jade-cerúleo.',
    buttonStyleLabel: 'Fresco',
    isDark: false,
    swatches: ['#cde5da', '#dff0e8', '#059669', '#0284c7'],
  },
  {
    id: 'aurora',
    name: 'Aurora Nocturna',
    shortName: 'Aurora',
    comfortNote: 'Ultravioleta cósmico vibrante con gradientes neón púrpura, cian y magenta.',
    buttonStyleLabel: 'Degradado',
    isDark: true,
    swatches: ['#140829', '#221044', '#c084fc', '#22d3ee'],
  },
  {
    id: 'sakura',
    name: 'Crepúsculo Amatista',
    shortName: 'Amatista',
    comfortNote: 'Vino crepuscular cálido con neón coral, rosa incandescente y oro solar.',
    buttonStyleLabel: 'Prisma',
    isDark: true,
    swatches: ['#210b19', '#341226', '#fb7185', '#fbbf24'],
  },
  {
    id: 'titanium',
    name: 'Titanio Ejecutivo',
    shortName: 'Titanio',
    comfortNote: 'Titanio anodizado opaco con botones biselados 3D e índigo eléctrico.',
    buttonStyleLabel: 'Biselado 3D',
    isDark: false,
    swatches: ['#c3ccd9', '#d6dde7', '#0369a1', '#4f46e5'],
  },
  {
    id: 'obsidian',
    name: 'Obsidiana Filo',
    shortName: 'Obsidiana',
    comfortNote: 'Grafito negro puro con botones rectos y filo neón oro-ácido palpitante.',
    buttonStyleLabel: 'Filo Recto',
    isDark: true,
    swatches: ['#09090b', '#15151a', '#facc15', '#84cc16'],
  },
  {
    id: 'cobalt',
    name: 'Cobalto Técnico',
    shortName: 'Cobalto',
    comfortNote: 'Azul zafiro de ingeniería con botones táctiles y neón azul eléctrico.',
    buttonStyleLabel: 'Táctil Pro',
    isDark: true,
    swatches: ['#07183b', '#102a61', '#38bdf8', '#6366f1'],
  },
  {
    id: 'emerald-glass',
    name: 'Cristal Esmeralda',
    shortName: 'Cristal',
    comfortNote: 'Jade celadón translúcido sin blanco cegador y botones cristal suave.',
    buttonStyleLabel: 'Cristal Suave',
    isDark: false,
    swatches: ['#cce1d6', '#ddece4', '#047857', '#0891b2'],
  },
  {
    id: 'matte-black',
    name: 'Negro Mate (Estático)',
    shortName: 'Negro Mate',
    comfortNote: 'Negro mate estático con letras blancas. Sin brillos, neón ni animaciones para máximo rendimiento.',
    buttonStyleLabel: 'Mate Estático',
    isDark: true,
    swatches: ['#0c0c0e', '#161619', '#f5f5f7', '#a1a1aa'],
  },
];

const VALID_THEME_IDS = new Set<AppThemeId>([
  'light',
  'dark',
  'silver',
  'paper',
  'sage',
  'nord',
  'mint',
  'aurora',
  'sakura',
  'titanium',
  'obsidian',
  'cobalt',
  'emerald-glass',
  'matte-black',
]);

export function isValidAppTheme(value: unknown): value is AppThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as AppThemeId);
}

export function normalizeAppTheme(value: unknown): AppThemeId {
  return isValidAppTheme(value) ? value : 'light';
}

export function getAppThemeMeta(theme: AppThemeId | unknown): AppThemeMeta {
  const norm = normalizeAppTheme(theme);
  return APP_THEMES.find((t) => t.id === norm) || APP_THEMES[0];
}

export function isDarkAppTheme(theme: AppThemeId | unknown): boolean {
  return getAppThemeMeta(theme).isDark;
}

export function applyThemeToDocument(theme: AppThemeId | unknown): void {
  if (typeof document === 'undefined') return;
  const meta = getAppThemeMeta(theme);
  document.documentElement.classList.toggle('dark', meta.isDark);
  document.documentElement.dataset.theme = meta.id;
}
