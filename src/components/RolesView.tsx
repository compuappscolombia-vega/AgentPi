import { useState } from 'react';
import { Check, EyeOff, Plus, Trash2 } from 'lucide-react';
import { ROLE_THEMES, resolveRoleStyleId } from '../lib/roleTheme';
import { PI_VOICE_CATALOG, PI_VOICE_IDS, resolveRoleVoiceProfile } from '../lib/roleVoice';
import type { AgentRole, PiVoicePresetId, RoleVisualStyleId } from '../types/pi';

interface RolesViewProps {
  roles: AgentRole[];
  activeRoleId: string;
  onActivateRole: (roleId: string) => void;
  onStartNewSessionWithRole: (roleId: string) => void;
  onCreateRole: (role: Omit<AgentRole, 'id' | 'updatedAt'>) => void;
  onUpdateRole: (roleId: string, patch: Partial<AgentRole>) => void;
  onDeleteRole: (roleId: string) => void;
  onOpenSilentAuditor?: () => void;
}

export function RolesView({
  roles,
  activeRoleId,
  onActivateRole,
  onStartNewSessionWithRole,
  onCreateRole,
  onUpdateRole,
  onDeleteRole,
  onOpenSilentAuditor,
}: RolesViewProps) {
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tone, setTone] = useState('Claro, experto y directo');
  const [visualStyle, setVisualStyle] = useState<RoleVisualStyleId>('sapphire');
  const [voiceId, setVoiceId] = useState<PiVoicePresetId | ''>('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const filtered = roles.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.title.toLowerCase().includes(q) ||
      r.domain.toLowerCase().includes(q) ||
      r.instructions.toLowerCase().includes(q)
    );
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instructions.trim()) return;

    if (editingId) {
      onUpdateRole(editingId, {
        title: title.trim(),
        domain: domain.trim() || 'Personalizado',
        instructions: instructions.trim(),
        tone: tone.trim() || 'Claro y resolutivo',
        visualStyle,
        voiceId: voiceId || undefined,
      });
      setEditingId(null);
    } else {
      onCreateRole({
        title: title.trim(),
        domain: domain.trim() || 'Personalizado',
        instructions: instructions.trim(),
        tone: tone.trim() || 'Claro y resolutivo',
        visualStyle,
        voiceId: voiceId || undefined,
        starterPrompts: [
          `Actúa como ${title.trim()} y dime cómo puedes ayudarme hoy`,
          `Define los principios clave de trabajo en ${domain.trim() || title.trim()}`,
        ],
        isCustom: true,
      });
    }

    setTitle('');
    setDomain('');
    setInstructions('');
    setTone('Claro, experto y directo');
    setVisualStyle('sapphire');
    setVoiceId('');
  };

  const startEdit = (role: AgentRole) => {
    setEditingId(role.id);
    setTitle(role.title);
    setDomain(role.domain);
    setInstructions(role.instructions);
    setTone(role.tone);
    setVisualStyle(resolveRoleStyleId(role));
    setVoiceId(role.voiceId || '');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 sm:p-6 lg:p-8 dark:bg-slate-950">
      <div className="mx-auto w-full max-w-[1680px] space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
          <div>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Estudio de roles de Pi
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Asigna cualquier rol profesional, académico o creativo para que Pi adapte su razonamiento de inmediato.
            </p>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar roles..."
            className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Role Builder Form */}
          <form
            onSubmit={handleSubmit}
            className="pi-neon-card rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Editar rol' : 'Crear nuevo rol'}
              </h2>
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setTitle('');
                    setDomain('');
                    setInstructions('');
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Cancelar
                </button>
              )}
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Nombre del rol
              </span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Director de Producto, Físico Teórico..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Área o especialidad
              </span>
              <input
                type="text"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="Ej. Tecnología, Salud, Educación..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Instrucciones y criterios
              </span>
              <textarea
                required
                rows={4}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Describe qué debe hacer Pi en este rol, su método y sus prioridades..."
                className="mt-1 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Tono de voz
              </span>
              <input
                type="text"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Estilo de interfaz asignado
              </span>
              <select
                value={visualStyle}
                onChange={(e) => setVisualStyle(e.target.value as RoleVisualStyleId)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                {(Object.keys(ROLE_THEMES) as RoleVisualStyleId[]).map((key) => (
                  <option key={key} value={key}>
                    {ROLE_THEMES[key].label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Voz natural del agente
              </span>
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value as PiVoicePresetId | '')}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">Automática según rol (recomendado)</option>
                {PI_VOICE_IDS.map((vid) => (
                  <option key={vid} value={vid}>
                    {PI_VOICE_CATALOG[vid].label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{editingId ? 'Guardar cambios' : 'Crear y activar rol'}</span>
            </button>
          </form>

          {/* Role Catalog */}
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {filtered.map((role) => {
              const isActive = role.id === activeRoleId;
              return (
                <div
                  key={role.id}
                  className={`flex flex-col justify-between rounded-xl p-5 transition-colors ${
                    isActive
                      ? 'pi-neon-card'
                      : 'pi-neon-subtle'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {role.domain} · {ROLE_THEMES[resolveRoleStyleId(role)].label} · Voz {resolveRoleVoiceProfile(role).geminiVoice}
                      </span>
                      {isActive && (
                        <span className="font-medium text-blue-700 dark:text-blue-400">
                          Activo
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 font-display text-base font-semibold text-slate-900 dark:text-white">
                      {role.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-3">
                      {role.instructions}
                    </p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onActivateRole(role.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                            : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700'
                        }`}
                      >
                        {isActive && <Check className="h-3.5 w-3.5" />}
                        <span>{isActive ? 'En uso' : 'Usar en sesión'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartNewSessionWithRole(role.id)}
                        className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Nueva sesión
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEdit(role)}
                        className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                      >
                        Editar
                      </button>
                      {role.isCustom && (
                        <button
                          type="button"
                          aria-label={`Eliminar rol ${role.title}`}
                          onClick={() => onDeleteRole(role.id)}
                          className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Isolated Structural Zone Notice (NOT part of roles[]) */}
        <section className="rounded-xl border border-amber-300/70 bg-amber-50/60 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-amber-500/35 dark:bg-amber-950/20">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <EyeOff className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Zona aislada · Vigilante SILENCIOSO (no listado en Roles)
              </h2>
              <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-200/80">
                Por regla de aislamiento estructural, <strong>SILENCIOSO</strong> (máscara pública: <em>Documentador de Procesos</em>) vive fuera de esta lista, de las carpetas de proyecto y de los prompts de los demás agentes. También puedes invocarlo en Chat escribiendo <code className="font-mono font-semibold">&quot;Silencioso, entrégame el informe&quot;</code>.
              </p>
            </div>
          </div>
          {onOpenSilentAuditor && (
            <button
              type="button"
              onClick={onOpenSilentAuditor}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/60 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-500/25 dark:text-amber-100 whitespace-nowrap shrink-0"
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span>Abrir panel reservado</span>
            </button>
          )}
        </section>

        <div className="h-8 shrink-0" aria-hidden="true" />
      </div>
    </div>
  );
}
