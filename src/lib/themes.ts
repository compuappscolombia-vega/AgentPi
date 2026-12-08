import type { AppThemeId } from '../types/pi';

export interface AppThemeMeta {
  id: AppThemeId;
  name: string;
  shortName: string;
  comfortNote: string;
  buttonStyleLabel: string;
  isDark: boolean;
  /** Preview swatches: [canvasBg, cardBg, accent, text] */
  swatches: [string, string, string, string];
}

export const APP_THEMES: AppThemeMeta[] = [
  {
    id: 'light',
    name: 'Claro',
    shortName: 'Claro',
    comfortNote: 'Lienzo limpio de alta nitidez para luz natural de día.',
    buttonStyleLabel: 'Clásico',
    isDark: false,
    swatches: ['#f8fafc', '#ffffff', '#2563eb', '#0f172a'],
  },
  {
    id: 'dark',
    name: 'Oscuro',
    shortName: 'Oscuro',
    comfortNote: 'Pizarra nocturna profunda con acentos cian equilibrados.',
    buttonStyleLabel: 'Neón',
    isDark: true,
    swatches: ['#020617', '#0f172a', '#22d3ee', '#f1f5f9'],
  },
  {
    id: 'silver',
    name: 'Plata Mate',
    shortName: 'Plata',
    comfortNote: 'Claro opaco con gradiente blanco humo, gris rata y plateado metálico sin brillo blanco agresivo.',
    buttonStyleLabel: 'Satinado',
    isDark: false,
    swatches: ['#d3d8e0', '#e3e7ed', '#0284c7', '#151c27'],
  },
  {
    id: 'paper',
    name: 'Papel Cálido',
    shortName: 'Papel',
    comfortNote: 'Tono sepia editorial sin destello azul, ideal para lectura prolongada.',
    buttonStyleLabel: 'Editorial',
    isDark: false,
    swatches: ['#f6f1e7', '#fcf9f2', '#b45309', '#241e17'],
  },
  {
    id: 'sage',
    name: 'Bosque Sereno',
    shortName: 'Bosque',
    comfortNote: 'Verde salvia nocturno de baja fatiga ocular para sesiones largas.',
    buttonStyleLabel: 'Botánico',
    isDark: true,
    swatches: ['#0c1512', '#13201b', '#10b981', '#e5efe9'],
  },
  {
    id: 'nord',
    name: 'Ártico Nord',
    shortName: 'Nord',
    comfortNote: 'Azul crepuscular ergonómico sin negros puros ni brillo agresivo.',
    buttonStyleLabel: 'Nórdico',
    isDark: true,
    swatches: ['#191e28', '#212734', '#5e81ac', '#e5e9f0'],
  },
  {
    id: 'mint',
    name: 'Glaciar Menta',
    shortName: 'Menta',
    comfortNote: 'Verde menta diurno con bordes neón esmeralda y cian de alta claridad.',
    buttonStyleLabel: 'Fresco',
    isDark: false,
    swatches: ['#eefaf6', '#ffffff', '#059669', '#0f2922'],
  },
  {
    id: 'aurora',
    name: 'Aurora Nocturna',
    shortName: 'Aurora',
    comfortNote: 'Índigo profundo con destellos neón cian, violeta y esmeralda.',
    buttonStyleLabel: 'Degradado',
    isDark: true,
    swatches: ['#080d1a', '#10192e', '#a855f7', '#e2e8f0'],
  },
  {
    id: 'sakura',
    name: 'Crepúsculo Amatista',
    shortName: 'Amatista',
    comfortNote: 'Ciruela crepuscular cálida con gradientes neón rosa, magenta y ámbar.',
    buttonStyleLabel: 'Prisma',
    isDark: true,
    swatches: ['#140f1d', '#1e172c', '#fb7185', '#f3e8ff'],
  },
  {
    id: 'titanium',
    name: 'Titanio Ejecutivo',
    shortName: 'Titanio',
    comfortNote: 'Gris titanio opaco con botones biselados 3D metálicos y relieves precisos.',
    buttonStyleLabel: 'Biselado 3D',
    isDark: false,
    swatches: ['#cfd6e0', '#dde2ea', '#0369a1', '#0f172a'],
  },
  {
    id: 'obsidian',
    name: 'Obsidiana Filo',
    shortName: 'Obsidiana',
    comfortNote: 'Carbón mate de alto contraste con botones rectos de filo cian-ácido.',
    buttonStyleLabel: 'Filo Recto',
    isDark: true,
    swatches: ['#090a0d', '#12141a', '#06b6d4', '#f8fafc'],
  },
  {
    id: 'cobalt',
    name: 'Cobalto Técnico',
    shortName: 'Cobalto',
    comfortNote: 'Azul cobalto ingeniería con botones táctiles elevados y acento eléctrico.',
    buttonStyleLabel: 'Táctil Pro',
    isDark: true,
    swatches: ['#0b162c', '#132242', '#3b82f6', '#eff6ff'],
  },
  {
    id: 'emerald-glass',
    name: 'Cristal Esmeralda',
    shortName: 'Cristal',
    comfortNote: 'Superficie perla-esmeralda translúcida con botones redondeados tipo cristal.',
    buttonStyleLabel: 'Cristal Suave',
    isDark: false,
    swatches: ['#e4efe9', '#f2f8f5', '#047857', '#06281e'],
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
