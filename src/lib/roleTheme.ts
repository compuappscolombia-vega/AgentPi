import type { AgentRole, RoleVisualStyleId } from '../types/pi';

export interface RoleVisualTheme {
  id: RoleVisualStyleId;
  label: string;
  headerTint: string;
  canvasBg: string;
  accentText: string;
  primaryButton: string;
  activeTab: string;
  focusRing: string;
  accentBar: string;
  starterCardHover: string;
}

export const ROLE_THEMES: Record<RoleVisualStyleId, RoleVisualTheme> = {
  sapphire: {
    id: 'sapphire',
    label: 'Zafiro Universal',
    headerTint: 'bg-white/95 dark:bg-slate-900/95',
    canvasBg: 'bg-white dark:bg-slate-900',
    accentText: 'text-blue-700 dark:text-blue-400',
    primaryButton: 'bg-blue-600 hover:bg-blue-700 text-white',
    activeTab:
      'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/70 dark:text-blue-200',
    focusRing: 'focus-within:border-blue-600 focus:border-blue-600',
    accentBar: 'bg-blue-600 dark:bg-blue-500',
    starterCardHover: 'hover:border-blue-300 dark:hover:border-blue-700',
  },
  blueprint: {
    id: 'blueprint',
    label: 'Plano Técnico',
    headerTint: 'bg-sky-50/40 dark:bg-slate-900/95',
    canvasBg:
      'bg-[radial-gradient(#cbd5e1_0.8px,transparent_0.8px)] [background-size:20px_20px] bg-white dark:bg-[radial-gradient(#1e293b_0.8px,transparent_0.8px)] dark:bg-slate-900',
    accentText: 'text-sky-700 dark:text-sky-400',
    primaryButton: 'bg-sky-700 hover:bg-sky-800 text-white dark:bg-sky-600 dark:hover:bg-sky-500',
    activeTab:
      'border-sky-600 bg-sky-50 text-sky-900 dark:border-sky-500 dark:bg-sky-950/70 dark:text-sky-200',
    focusRing: 'focus-within:border-sky-600 focus:border-sky-600',
    accentBar: 'bg-sky-600 dark:bg-sky-500',
    starterCardHover: 'hover:border-sky-400 dark:hover:border-sky-700',
  },
  emerald: {
    id: 'emerald',
    label: 'Estrategia Ejecutiva',
    headerTint: 'bg-emerald-50/35 dark:bg-slate-900/95',
    canvasBg: 'bg-white dark:bg-slate-900',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    primaryButton:
      'bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500',
    activeTab:
      'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/70 dark:text-emerald-200',
    focusRing: 'focus-within:border-emerald-600 focus:border-emerald-600',
    accentBar: 'bg-emerald-600 dark:bg-emerald-500',
    starterCardHover: 'hover:border-emerald-400 dark:hover:border-emerald-700',
  },
  amber: {
    id: 'amber',
    label: 'Taller Políglota',
    headerTint: 'bg-amber-50/40 dark:bg-slate-900/95',
    canvasBg: 'bg-stone-50/30 dark:bg-slate-900',
    accentText: 'text-amber-700 dark:text-amber-400',
    primaryButton:
      'bg-amber-700 hover:bg-amber-800 text-white dark:bg-amber-600 dark:hover:bg-amber-500',
    activeTab:
      'border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-500 dark:bg-amber-950/70 dark:text-amber-200',
    focusRing: 'focus-within:border-amber-600 focus:border-amber-600',
    accentBar: 'bg-amber-600 dark:bg-amber-500',
    starterCardHover: 'hover:border-amber-400 dark:hover:border-amber-700',
  },
  teal: {
    id: 'teal',
    label: 'Observatorio Científico',
    headerTint: 'bg-teal-50/40 dark:bg-slate-900/95',
    canvasBg:
      'bg-[linear-gradient(to_right,rgba(20,184,166,0.03)_1px,transparent_1px),linear-gradient(to_bottom,rgba(20,184,166,0.03)_1px,transparent_1px)] [background-size:28px_28px] bg-white dark:bg-slate-900',
    accentText: 'text-teal-700 dark:text-teal-400',
    primaryButton:
      'bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-600 dark:hover:bg-teal-500',
    activeTab:
      'border-teal-600 bg-teal-50 text-teal-900 dark:border-teal-500 dark:bg-teal-950/70 dark:text-teal-200',
    focusRing: 'focus-within:border-teal-600 focus:border-teal-600',
    accentBar: 'bg-teal-600 dark:bg-teal-500',
    starterCardHover: 'hover:border-teal-400 dark:hover:border-teal-700',
  },
  crimson: {
    id: 'crimson',
    label: 'Estudio Editorial',
    headerTint: 'bg-rose-50/35 dark:bg-slate-900/95',
    canvasBg: 'bg-white dark:bg-slate-900',
    accentText: 'text-rose-700 dark:text-rose-400',
    primaryButton:
      'bg-rose-700 hover:bg-rose-800 text-white dark:bg-rose-600 dark:hover:bg-rose-500',
    activeTab:
      'border-rose-600 bg-rose-50 text-rose-900 dark:border-rose-500 dark:bg-rose-950/70 dark:text-rose-200',
    focusRing: 'focus-within:border-rose-600 focus:border-rose-600',
    accentBar: 'bg-rose-600 dark:bg-rose-500',
    starterCardHover: 'hover:border-rose-400 dark:hover:border-rose-700',
  },
};

const ROLE_ID_MAP: Record<string, RoleVisualStyleId> = {
  'pi-universal': 'sapphire',
  'pi-architect': 'blueprint',
  'pi-strategist': 'emerald',
  'pi-polyglot': 'amber',
  'pi-scientist': 'teal',
  'pi-editor': 'crimson',
};

const STYLE_LIST: RoleVisualStyleId[] = [
  'sapphire',
  'blueprint',
  'emerald',
  'amber',
  'teal',
  'crimson',
];

export function resolveRoleStyleId(role: AgentRole): RoleVisualStyleId {
  if (role.visualStyle && ROLE_THEMES[role.visualStyle]) {
    return role.visualStyle;
  }
  if (ROLE_ID_MAP[role.id]) {
    return ROLE_ID_MAP[role.id];
  }
  let hash = 0;
  for (let i = 0; i < role.title.length; i++) {
    hash = (hash * 31 + role.title.charCodeAt(i)) >>> 0;
  }
  return STYLE_LIST[hash % STYLE_LIST.length];
}

export function getRoleVisualTheme(role: AgentRole): RoleVisualTheme {
  return ROLE_THEMES[resolveRoleStyleId(role)];
}
