import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { ROLE_THEMES, resolveRoleStyleId } from '../lib/roleTheme';
import type {
  AgentRole,
  MemoryItem,
  PanelWidgetId,
  PiControlConfig,
  ReasoningMode,
  ResponseStyle,
  RoleVisualStyleId,
  VoiceLanguage,
} from '../types/pi';

interface ControlPanelProps {
  config: PiControlConfig;
  activeRole: AgentRole;
  lastUsedMemories: MemoryItem[];
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onUpdateActiveRole: (patch: Partial<AgentRole>) => void;
  onCloseMobile?: () => void;
}

const WIDGET_LABELS: Record<PanelWidgetId, string> = {
  role: 'Rol y directivas',
  reasoning: 'Motor y latencia',
  memory: 'Memoria en contexto',
  voice: 'Voz e idioma',
  notes: 'Directivas fijas',
};

const VOICE_LANGUAGES: Array<{ code: VoiceLanguage; label: string }> = [
  { code: 'auto', label: 'Automático (Multilingüe)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'en-US', label: 'English' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'pt-BR', label: 'Português' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'ja-JP', label: '日本語' },
];

export function ControlPanel({
  config,
  activeRole,
  lastUsedMemories,
  onUpdateConfig,
  onUpdateActiveRole,
  onCloseMobile,
}: ControlPanelProps) {
  const [customizing, setCustomizing] = useState(false);

  const moveWidget = (id: PanelWidgetId, dir: -1 | 1) => {
    const idx = config.widgetOrder.indexOf(id);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= config.widgetOrder.length) return;
    const copy = [...config.widgetOrder];
    const [removed] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, removed);
    onUpdateConfig({ widgetOrder: copy });
  };

  const toggleWidgetVisibility = (id: PanelWidgetId) => {
    onUpdateConfig({
      visibleWidgets: {
        ...config.visibleWidgets,
        [id]: !config.visibleWidgets[id],
      },
    });
  };

  const renderWidget = (id: PanelWidgetId) => {
    if (!config.visibleWidgets[id]) return null;

    if (id === 'role') {
      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Rol asignado en tiempo real
            </h3>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Editable
            </span>
          </div>

          <div className="space-y-2">
            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Nombre del rol
              </span>
              <input
                type="text"
                value={activeRole.title}
                onChange={(e) => onUpdateActiveRole({ title: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Directivas del comportamiento
              </span>
              <textarea
                rows={3}
                value={activeRole.instructions}
                onChange={(e) => onUpdateActiveRole({ instructions: e.target.value })}
                className="mt-1 w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Estilo visual de interfaz
              </span>
              <select
                value={resolveRoleStyleId(activeRole)}
                onChange={(e) =>
                  onUpdateActiveRole({
                    visualStyle: e.target.value as RoleVisualStyleId,
                  })
                }
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                {(Object.keys(ROLE_THEMES) as RoleVisualStyleId[]).map((key) => (
                  <option key={key} value={key}>
                    {ROLE_THEMES[key].label}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Formato de salida
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                {(
                  [
                    { id: 'concise', label: 'Conciso' },
                    { id: 'balanced', label: 'Equilibrado' },
                    { id: 'detailed', label: 'Detallado' },
                  ] as Array<{ id: ResponseStyle; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateConfig({ responseStyle: opt.id })}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      config.responseStyle === opt.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      );
    }

    if (id === 'reasoning') {
      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Motor y latencia
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {config.reasoningMode === 'fast'
                ? 'Flash Lite'
                : 'Hydrogen'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
            {(
              [
                { id: 'fast', label: 'Rápido' },
                { id: 'balanced', label: 'Estándar' },
                { id: 'deep', label: 'Profundo' },
              ] as Array<{ id: ReasoningMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateConfig({ reasoningMode: opt.id })}
                className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  config.reasoningMode === opt.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                Poda local de contexto
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Reduce latencia y uso de tokens en chats largos
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.ecoContextPruning}
              onChange={(e) => onUpdateConfig({ ecoContextPruning: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>
        </section>
      );
    }

    if (id === 'memory') {
      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Memoria a largo plazo
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Máx {config.maxInjectedMemories}
            </span>
          </div>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                Aprendizaje automático
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Extrae preferencias y contexto localmente
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.autoLearnMemory}
              onChange={(e) => onUpdateConfig({ autoLearnMemory: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Recuerdos inyectados por turno</span>
              <span className="font-mono tabular-nums">{config.maxInjectedMemories}</span>
            </div>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={config.maxInjectedMemories}
              onChange={(e) =>
                onUpdateConfig({ maxInjectedMemories: Number(e.target.value) })
              }
              className="mt-1.5 w-full accent-blue-600"
            />
          </label>

          {lastUsedMemories.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Activos en el último turno
              </span>
              <ul className="space-y-1">
                {lastUsedMemories.slice(0, 3).map((m) => (
                  <li
                    key={m.id}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 truncate"
                    title={m.content}
                  >
                    {m.content}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      );
    }

    if (id === 'voice') {
      return (
        <section key={id} className="p-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Voz y multilingüe
          </h3>

          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Idioma preferido
            </span>
            <select
              value={config.voiceLanguage}
              onChange={(e) =>
                onUpdateConfig({ voiceLanguage: e.target.value as VoiceLanguage })
              }
              className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            >
              {VOICE_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs text-slate-700 dark:text-slate-200">
              Leer respuestas en voz alta
            </span>
            <input
              type="checkbox"
              checked={config.autoSpeakReplies}
              onChange={(e) => onUpdateConfig({ autoSpeakReplies: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs text-slate-700 dark:text-slate-200">
              Envío automático al finalizar voz
            </span>
            <input
              type="checkbox"
              checked={config.continuousVoiceMode}
              onChange={(e) =>
                onUpdateConfig({ continuousVoiceMode: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Velocidad de voz</span>
              <span className="font-mono tabular-nums">{config.voiceRate.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.8}
              max={1.45}
              step={0.05}
              value={config.voiceRate}
              onChange={(e) => onUpdateConfig({ voiceRate: Number(e.target.value) })}
              className="mt-1 w-full accent-blue-600"
            />
          </label>
        </section>
      );
    }

    if (id === 'notes') {
      return (
        <section key={id} className="p-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Directivas fijas del usuario
          </h3>
          <textarea
            rows={3}
            value={config.userNotes}
            onChange={(e) => onUpdateConfig({ userNotes: e.target.value })}
            placeholder="Ej. Prefiero ejemplos en TypeScript, vivo en Bogotá, respóndeme siempre con pasos claros..."
            className="w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
          />
        </section>
      );
    }

    return null;
  };

  return (
    <aside className="flex h-full w-full flex-col bg-white dark:bg-slate-900">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Panel de control
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCustomizing((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              customizing
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{customizing ? 'Listo' : 'Personalizar'}</span>
          </button>
          {onCloseMobile && (
            <button
              type="button"
              aria-label="Cerrar panel"
              onClick={onCloseMobile}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {customizing && (
        <div className="border-b border-slate-200 bg-slate-50 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950">
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
            Activa, oculta o reordena los módulos de tu panel:
          </p>
          <div className="space-y-1">
            {config.widgetOrder.map((id, index) => {
              const visible = config.visibleWidgets[id];
              return (
                <div
                  key={id}
                  className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <span
                    className={
                      visible
                        ? 'font-medium text-slate-800 dark:text-slate-200'
                        : 'text-slate-400 line-through'
                    }
                  >
                    {WIDGET_LABELS[id]}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Subir ${WIDGET_LABELS[id]}`}
                      disabled={index === 0}
                      onClick={() => moveWidget(id, -1)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar ${WIDGET_LABELS[id]}`}
                      disabled={index === config.widgetOrder.length - 1}
                      onClick={() => moveWidget(id, 1)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={visible ? `Ocultar ${WIDGET_LABELS[id]}` : `Mostrar ${WIDGET_LABELS[id]}`}
                      onClick={() => toggleWidgetVisibility(id)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {visible ? (
                        <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {config.widgetOrder.map((id) => {
          const widget = renderWidget(id);
          if (!widget) return null;
          return (
            <div key={id} className="pi-neon-subtle rounded-xl overflow-hidden">
              {widget}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
