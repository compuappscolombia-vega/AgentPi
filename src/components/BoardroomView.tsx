import { useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Crown,
  FolderKanban,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  BOARDROOM_SPECIALIST_SUGGESTIONS,
  DIRECTOR_GENERAL_ROLE,
} from '../data/presetRoles';
import { getRoleVisualTheme } from '../lib/roleTheme';
import type {
  AgentRole,
  BoardroomMessage,
  BoardroomProject,
  BoardroomProjectStatus,
  BoardroomTask,
  BoardroomTaskStatus,
  MemoryItem,
} from '../types/pi';

interface BoardroomViewProps {
  roles: AgentRole[];
  projects: BoardroomProject[];
  memories: MemoryItem[];
  activeModelLabel: string;
  onUpdateProjects: (next: BoardroomProject[]) => void;
  onAddRole: (role: AgentRole) => void;
  onRunRoleTurn: (params: {
    role: AgentRole;
    messagesPayload: Array<{ role: 'user' | 'assistant'; content: string }>;
    memoriesPayload: MemoryItem[];
    groupParticipants: string[];
    signal: AbortSignal;
    onDeltaText: (accumulated: string) => void;
  }) => Promise<{ accumulated: string; modelUsed: string }>;
  onRequireAuth?: (actionLabel: string) => boolean;
}

const PROJECT_STATUS_META: Record<
  BoardroomProjectStatus,
  { label: string; badgeClass: string; desc: string }
> = {
  planned: {
    label: 'Por realizar',
    badgeClass:
      'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/40 dark:border-amber-900/60',
    desc: 'Iniciativas en definición, asignación de roles y alcance.',
  },
  active: {
    label: 'En curso',
    badgeClass:
      'text-blue-700 bg-blue-50 border-blue-200 dark:text-cyan-300 dark:bg-cyan-950/40 dark:border-cyan-900/60',
    desc: 'Proyectos en debate y ejecución activa con el equipo.',
  },
  executed: {
    label: 'Ejecutado',
    badgeClass:
      'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-900/60',
    desc: 'Proyectos entregados, auditados y cerrados.',
  },
};

const TASK_STATUS_LABEL: Record<BoardroomTaskStatus, string> = {
  pending: 'Pendiente',
  in_progress: 'En progreso',
  review: 'En revisión',
  delivered: 'Entregado',
};

function createStarterProject(roles: AgentRole[]): BoardroomProject {
  const now = Date.now();
  const initialIds = roles.slice(0, 2).map((r) => r.id);
  return {
    id: `proj_${now}`,
    name: 'Plan estratégico y arquitectura PiAgent',
    objective:
      'Coordinación entre roles para revisar avances, asignar entregables y validar resultados con el Director General.',
    status: 'active',
    participantRoleIds: initialIds,
    directorEnabled: roles.some((r) => r.id === DIRECTOR_GENERAL_ROLE.id),
    tasks: [],
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function BoardroomView({
  roles,
  projects,
  memories,
  activeModelLabel,
  onUpdateProjects,
  onAddRole,
  onRunRoleTurn,
  onRequireAuth,
}: BoardroomViewProps) {
  const effectiveProjects = useMemo(
    () => (projects.length > 0 ? projects : [createStarterProject(roles)]),
    [projects, roles],
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    effectiveProjects[0]?.id || '',
  );
  const activeProject = useMemo(
    () =>
      effectiveProjects.find((p) => p.id === selectedProjectId) ||
      effectiveProjects[0],
    [effectiveProjects, selectedProjectId],
  );

  // New Project Composer
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjObjective, setNewProjObjective] = useState('');
  const [newProjStatus, setNewProjStatus] =
    useState<BoardroomProjectStatus>('planned');

  // New Task Composer
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssigneeId, setTaskAssigneeId] = useState('');

  // Roundtable Chat Input & Running State
  const [chatInput, setChatInput] = useState('');
  const [targetRoleFilter, setTargetRoleFilter] = useState<'all' | string>('all');
  const [runningRoleId, setRunningRoleId] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [runningLabel, setRunningLabel] = useState('');
  const [boardError, setBoardError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const hasDirectorRole = useMemo(
    () => roles.some((r) => r.id === DIRECTOR_GENERAL_ROLE.id),
    [roles],
  );
  const directorRoleObj = useMemo(
    () =>
      roles.find((r) => r.id === DIRECTOR_GENERAL_ROLE.id) ||
      DIRECTOR_GENERAL_ROLE,
    [roles],
  );

  const roleTitleById = (roleId: string): string =>
    roles.find((r) => r.id === roleId)?.title ||
    (roleId === DIRECTOR_GENERAL_ROLE.id ? DIRECTOR_GENERAL_ROLE.title : roleId);

  const participantRoles = useMemo(() => {
    const ids = activeProject?.participantRoleIds || [];
    const list = ids
      .map((id) => roles.find((r) => r.id === id))
      .filter((r): r is AgentRole => Boolean(r));
    if (activeProject?.directorEnabled && hasDirectorRole) {
      if (!list.some((r) => r.id === directorRoleObj.id)) {
        list.unshift(directorRoleObj);
      }
    }
    return list;
  }, [activeProject, directorRoleObj, hasDirectorRole, roles]);

  const mutateProject = (
    projectId: string,
    updater: (proj: BoardroomProject) => BoardroomProject,
  ) => {
    const baseList =
      projects.length > 0 ? projects : [createStarterProject(roles)];
    const exists = baseList.some((p) => p.id === projectId);
    const nextList = exists
      ? baseList.map((p) =>
          p.id === projectId ? { ...updater(p), updatedAt: Date.now() } : p,
        )
      : [updater(activeProject), ...baseList];
    onUpdateProjects(nextList);
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjName.trim();
    if (!name) return;
    const now = Date.now();
    const defaultParticipantIds = (
      activeProject?.participantRoleIds?.length
        ? activeProject.participantRoleIds
        : roles.slice(0, 3).map((r) => r.id)
    ).slice(0, 6);
    const created: BoardroomProject = {
      id: `proj_${now}_${Math.random().toString(36).slice(2, 5)}`,
      name,
      objective: newProjObjective.trim() || 'Sesión ejecutiva de seguimiento y ejecución.',
      status: newProjStatus,
      participantRoleIds: defaultParticipantIds,
      directorEnabled: hasDirectorRole,
      tasks: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    const baseList = projects.length > 0 ? projects : [];
    onUpdateProjects([created, ...baseList]);
    setSelectedProjectId(created.id);
    setNewProjName('');
    setNewProjObjective('');
    setShowNewProject(false);
  };

  const handleDeleteProject = (id: string) => {
    const remaining = effectiveProjects.filter((p) => p.id !== id);
    onUpdateProjects(remaining);
    if (selectedProjectId === id) {
      setSelectedProjectId(remaining[0]?.id || '');
    }
  };

  const handleActivateDirectorSuperRole = () => {
    if (!hasDirectorRole) {
      onAddRole({ ...DIRECTOR_GENERAL_ROLE, updatedAt: Date.now() });
    }
    mutateProject(activeProject.id, (p) => {
      const nextIds = p.participantRoleIds.includes(DIRECTOR_GENERAL_ROLE.id)
        ? p.participantRoleIds
        : [DIRECTOR_GENERAL_ROLE.id, ...p.participantRoleIds];
      return {
        ...p,
        directorEnabled: true,
        participantRoleIds: nextIds,
      };
    });
  };

  const handleEnsureSpecialistRole = (template: AgentRole) => {
    const existing = roles.find(
      (r) =>
        r.id === template.id ||
        r.title.toLowerCase() === template.title.toLowerCase(),
    );
    const targetId = existing ? existing.id : template.id;
    if (!existing) {
      onAddRole({ ...template, updatedAt: Date.now() });
    }
    mutateProject(activeProject.id, (p) => {
      const existsInProj = p.participantRoleIds.includes(targetId);
      return {
        ...p,
        participantRoleIds: existsInProj
          ? p.participantRoleIds
          : [...p.participantRoleIds, targetId],
      };
    });
  };

  const handleToggleParticipant = (roleId: string) => {
    mutateProject(activeProject.id, (p) => {
      const exists = p.participantRoleIds.includes(roleId);
      const nextIds = exists
        ? p.participantRoleIds.filter((id) => id !== roleId)
        : [...p.participantRoleIds, roleId];
      return {
        ...p,
        participantRoleIds: nextIds,
      };
    });
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const title = taskTitle.trim();
    if (!title) return;
    const assignee =
      roles.find((r) => r.id === taskAssigneeId) ||
      participantRoles.find((r) => r.id !== DIRECTOR_GENERAL_ROLE.id) ||
      participantRoles[0] ||
      roles[0];
    if (!assignee) return;
    const now = Date.now();
    const nextTask: BoardroomTask = {
      id: `task_${now}_${Math.random().toString(36).slice(2, 5)}`,
      title,
      assignedRoleId: assignee.id,
      status: 'pending',
      updatedAt: now,
    };
    mutateProject(activeProject.id, (p) => ({
      ...p,
      tasks: [nextTask, ...p.tasks],
    }));
    setTaskTitle('');
  };

  const handleUpdateTask = (taskId: string, patch: Partial<BoardroomTask>) => {
    mutateProject(activeProject.id, (p) => ({
      ...p,
      tasks: p.tasks.map((t) =>
        t.id === taskId ? { ...t, ...patch, updatedAt: Date.now() } : t,
      ),
    }));
  };

  const handleDeleteTask = (taskId: string) => {
    mutateProject(activeProject.id, (p) => ({
      ...p,
      tasks: p.tasks.filter((t) => t.id !== taskId),
    }));
  };

  const buildBoardroomContextHeader = (proj: BoardroomProject) => {
    const taskLines =
      proj.tasks.length > 0
        ? proj.tasks
            .map(
              (t, idx) =>
                `${idx + 1}. [${TASK_STATUS_LABEL[t.status]}] "${t.title}" -> Asignado a: ${roleTitleById(t.assignedRoleId)}${t.deliverable ? ` | Entregable: ${t.deliverable}` : ''}${t.reviewedByDirector ? ' | VºBº Director General' : ''}`,
            )
            .join('\n')
        : 'Aún no hay tareas registradas en este proyecto.';

    return [
      `[CONTEXTO MESA REDONDA - SALA DE JUNTAS]`,
      `Proyecto: ${proj.name}`,
      `Estado del proyecto: ${PROJECT_STATUS_META[proj.status].label}`,
      `Objetivo / Resumen: ${proj.objective}`,
      `Participantes activos: ${participantRoles.map((r) => r.title).join(', ') || 'Equipo PiAgent'}`,
      `Tablero de tareas y entregas:\n${taskLines}`,
    ].join('\n');
  };

  const buildRoleMessagesForBoardroom = (
    proj: BoardroomProject,
    history: BoardroomMessage[],
    speakerRole: AgentRole,
    extraUserDirective?: string,
  ): Array<{ role: 'user' | 'assistant'; content: string }> => {
    const contextHeader = buildBoardroomContextHeader(proj);
    const recent = history.slice(-18);
    const payload: Array<{ role: 'user' | 'assistant'; content: string }> = [
      { role: 'user', content: contextHeader },
    ];

    for (const msg of recent) {
      if (msg.senderType === 'user') {
        payload.push({
          role: 'user',
          content: `[Usuario / Socio Directivo]: ${msg.content}`,
        });
      } else if (msg.senderId === speakerRole.id) {
        payload.push({
          role: 'assistant',
          content: msg.content,
        });
      } else {
        payload.push({
          role: 'user',
          content: `[${msg.senderName}]: ${msg.content}`,
        });
      }
    }

    if (extraUserDirective) {
      payload.push({ role: 'user', content: extraUserDirective });
    } else if (
      payload.length <= 1 ||
      payload[payload.length - 1]?.role !== 'user'
    ) {
      payload.push({
        role: 'user',
        content: `Como ${speakerRole.title}, aporta tu análisis, estado de trabajo o propuesta concreta sobre el proyecto "${proj.name}".`,
      });
    }

    return payload;
  };

  const handleStopBoardroom = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunningRoleId(null);
    setStreamingText('');
    setRunningLabel('');
  };

  const executeRoleSequence = async (
    speakers: AgentRole[],
    initialMessages: BoardroomMessage[],
    directiveForSpeakers?: string,
  ) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setBoardError(null);
    let workingHistory = [...initialMessages];
    const teamTitles = participantRoles.map((r) => r.title);

    try {
      for (const speaker of speakers) {
        if (controller.signal.aborted) break;
        setRunningRoleId(speaker.id);
        setRunningLabel(`${speaker.title} redactando en Mesa Redonda...`);
        setStreamingText('');

        const payload = buildRoleMessagesForBoardroom(
          activeProject,
          workingHistory,
          speaker,
          directiveForSpeakers,
        );

        const res = await onRunRoleTurn({
          role: speaker,
          messagesPayload: payload,
          memoriesPayload: memories.slice(0, 6),
          groupParticipants: teamTitles.filter((t) => t !== speaker.title),
          signal: controller.signal,
          onDeltaText: (acc) => setStreamingText(acc),
        });

        const newMsg: BoardroomMessage = {
          id: `bmsg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          senderType:
            speaker.id === DIRECTOR_GENERAL_ROLE.id ? 'director' : 'role',
          senderId: speaker.id,
          senderName: speaker.title,
          content: res.accumulated,
          modelUsed: res.modelUsed,
          timestamp: Date.now(),
        };

        workingHistory = [...workingHistory, newMsg];
        const snapshotMessages = [...workingHistory];
        mutateProject(activeProject.id, (p) => ({
          ...p,
          messages: snapshotMessages,
        }));
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setBoardError(
          err instanceof Error
            ? err.message
            : 'No se pudo completar la intervención del rol en la Sala de Juntas.',
        );
      }
    } finally {
      setRunningRoleId(null);
      setStreamingText('');
      setRunningLabel('');
      abortRef.current = null;
    }
  };

  const handleSendToBoardroom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (runningRoleId) return;
    if (onRequireAuth && !onRequireAuth('dirigir la Mesa Redonda - Sala de Juntas')) {
      return;
    }
    const clean = chatInput.trim();
    if (!clean) return;

    const speakers =
      targetRoleFilter === 'all'
        ? participantRoles
        : participantRoles.filter((r) => r.id === targetRoleFilter);

    if (speakers.length === 0) {
      setBoardError(
        'Selecciona al menos un rol participante en el panel izquierdo para iniciar la junta.',
      );
      return;
    }

    const userMsg: BoardroomMessage = {
      id: `bmsg_${Date.now()}_u`,
      senderType: 'user',
      senderId: 'user',
      senderName: 'Usuario (Socio Directivo)',
      content: clean,
      timestamp: Date.now(),
    };
    const nextHistory = [...activeProject.messages, userMsg];
    mutateProject(activeProject.id, (p) => ({ ...p, messages: nextHistory }));
    setChatInput('');

    await executeRoleSequence(speakers, nextHistory);
  };

  const handleDirectorSupervisionAudit = async () => {
    if (runningRoleId) return;
    if (
      onRequireAuth &&
      !onRequireAuth('ejecutar supervisión del Director General PiAgent')
    ) {
      return;
    }
    if (!hasDirectorRole || !activeProject.directorEnabled) {
      handleActivateDirectorSuperRole();
    }

    const directive = [
      'Como Director General PiAgent (mano derecha del Usuario), audita el estado completo de esta Mesa Redonda:',
      '1) Resume lo realizado por cada rol y evalúa la calidad real de las tareas pendientes, en revisión o entregadas.',
      '2) Detecta cuellos de botella, riesgos técnicos o de seguridad y asigna responsabilidades claras por rol.',
      '3) Entrega un veredicto ejecutivo consolidado con los entregables listos para el Usuario y los próximos 3 pasos concretos.',
    ].join('\n');

    await executeRoleSequence(
      [directorRoleObj],
      activeProject.messages,
      directive,
    );
  };

  const deliveredCount = activeProject.tasks.filter(
    (t) => t.status === 'delivered',
  ).length;

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-4 sm:p-6 dark:bg-slate-950">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Executive Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2.5">
              <Briefcase className="h-5 w-5 text-blue-600 dark:text-cyan-400" />
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white">
                Mesa Redonda - Sala de Juntas
              </h1>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Coordina proyectos ejecutados y por realizar, asigna tareas por rol, debate soluciones y apoya tu gestión con el Super Rol Director General PiAgent.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleActivateDirectorSuperRole}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                hasDirectorRole && activeProject.directorEnabled
                  ? 'border-blue-600/40 bg-blue-50 text-blue-800 dark:border-cyan-400/50 dark:bg-cyan-950/40 dark:text-cyan-200'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
              }`}
            >
              <Crown className="h-3.5 w-3.5 text-amber-500" />
              <span>
                {hasDirectorRole && activeProject.directorEnabled
                  ? 'Director General PiAgent activo'
                  : 'Crear Super Rol: Director General PiAgent'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowNewProject((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuevo proyecto</span>
            </button>
          </div>
        </div>

        {/* New Project Panel */}
        {showNewProject && (
          <form
            onSubmit={handleCreateProject}
            className="pi-neon-card rounded-xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                Registrar proyecto en Sala de Juntas
              </h2>
              <button
                type="button"
                onClick={() => setShowNewProject(false)}
                className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400"
              >
                Cancelar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
                placeholder="Nombre del proyecto (ej. Lanzamiento App Móvil)"
                className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
              <select
                value={newProjStatus}
                onChange={(e) =>
                  setNewProjStatus(e.target.value as BoardroomProjectStatus)
                }
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="planned">Por realizar</option>
                <option value="active">En curso / Debate</option>
                <option value="executed">Ejecutado</option>
              </select>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={newProjObjective}
                onChange={(e) => setNewProjObjective(e.target.value)}
                placeholder="Objetivo, alcance o criterios de éxito..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                Crear proyecto
              </button>
            </div>
          </form>
        )}

        {/* Main Boardroom Layout */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left Rail: Projects + Role Roster + Tasks */}
          <div className="space-y-4 lg:col-span-4">
            {/* Projects Card */}
            <section className="pi-neon-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <FolderKanban className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Proyectos ({effectiveProjects.length})
                  </h2>
                </div>
                <select
                  aria-label="Estado del proyecto activo"
                  value={activeProject.status}
                  onChange={(e) =>
                    mutateProject(activeProject.id, (p) => ({
                      ...p,
                      status: e.target.value as BoardroomProjectStatus,
                    }))
                  }
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="planned">Por realizar</option>
                  <option value="active">En curso</option>
                  <option value="executed">Ejecutado</option>
                </select>
              </div>

              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {effectiveProjects.map((proj) => {
                  const selected = proj.id === activeProject.id;
                  const meta = PROJECT_STATUS_META[proj.status];
                  return (
                    <div
                      key={proj.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/30'
                          : 'border-slate-200/80 bg-white/70 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedProjectId(proj.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {proj.name}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                          <span className={`rounded border px-1.5 py-0 text-[9px] font-medium ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                          <span>{proj.tasks.length} tareas</span>
                          <span>·</span>
                          <span>{proj.messages.length} interv.</span>
                        </div>
                      </button>
                      {effectiveProjects.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Eliminar proyecto ${proj.name}`}
                          onClick={() => handleDeleteProject(proj.id)}
                          className="rounded p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Participants & Quick Specialists */}
            <section className="pi-neon-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Equipo en la Sala ({participantRoles.length})
                  </h2>
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                  {activeModelLabel}
                </span>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Agregar especialistas sugeridos a la mesa:
                </span>
                <div className="flex flex-wrap gap-1">
                  {BOARDROOM_SPECIALIST_SUGGESTIONS.map((sp) => {
                    const inRoom = participantRoles.some(
                      (r) =>
                        r.id === sp.id ||
                        r.title.toLowerCase() === sp.title.toLowerCase(),
                    );
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => handleEnsureSpecialistRole(sp)}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition-colors ${
                          inRoom
                            ? 'border-blue-500/40 bg-blue-50 text-blue-800 dark:border-cyan-400/40 dark:bg-cyan-950/35 dark:text-cyan-200'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        <UserPlus className="h-2.5 w-2.5" />
                        <span>{sp.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                {roles.map((r) => {
                  const checked = activeProject.participantRoleIds.includes(r.id);
                  const isDirector = r.id === DIRECTOR_GENERAL_ROLE.id;
                  const rt = getRoleVisualTheme(r);
                  return (
                    <label
                      key={r.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-blue-500/40 bg-blue-50/50 dark:border-cyan-400/40 dark:bg-cyan-950/25'
                          : 'border-transparent hover:bg-slate-100/70 dark:hover:bg-slate-900/70'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleParticipant(r.id)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${rt.accentBar}`}
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {r.title}
                        </span>
                      </div>
                      {isDirector && (
                        <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      )}
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Task Assignment Board */}
            <section className="pi-neon-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <ClipboardCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Asignación de trabajos ({deliveredCount}/{activeProject.tasks.length})
                  </h2>
                </div>
              </div>

              <form onSubmit={handleAddTask} className="space-y-2">
                <input
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="Nueva tarea o entregable..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex gap-1.5">
                  <select
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                  >
                    <option value="">Asignar al mejor rol del equipo...</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={!taskTitle.trim()}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600"
                  >
                    Asignar
                  </button>
                </div>
              </form>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                {activeProject.tasks.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Asigna trabajos por rol para que el Director General PiAgent supervise su cumplimiento y entrega.
                  </p>
                ) : (
                  activeProject.tasks.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-lg border border-slate-200/80 bg-white/80 p-2.5 space-y-1.5 dark:border-slate-800 dark:bg-slate-900/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                            {t.title}
                          </p>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            Responsable: {roleTitleById(t.assignedRoleId)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(t.id)}
                          aria-label="Eliminar tarea"
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label="Estado de tarea"
                          value={t.status}
                          onChange={(e) =>
                            handleUpdateTask(t.id, {
                              status: e.target.value as BoardroomTaskStatus,
                            })
                          }
                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <option value="pending">Pendiente</option>
                          <option value="in_progress">En progreso</option>
                          <option value="review">En revisión</option>
                          <option value="delivered">Entregado</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateTask(t.id, {
                              reviewedByDirector: !t.reviewedByDirector,
                              status: !t.reviewedByDirector ? 'delivered' : t.status,
                            })
                          }
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                            t.reviewedByDirector
                              ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'border-slate-200 text-slate-500 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400'
                          }`}
                        >
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          <span>
                            {t.reviewedByDirector ? 'VºBº Director' : 'Aprobar entrega'}
                          </span>
                        </button>
                      </div>
                      <input
                        type="text"
                        value={t.deliverable || ''}
                        onChange={(e) =>
                          handleUpdateTask(t.id, { deliverable: e.target.value })
                        }
                        placeholder="Enlace, resumen o entregable..."
                        className="w-full rounded border border-slate-200/80 bg-slate-50/70 px-2 py-1 text-[10px] text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                      />
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Right Main Column: Roundtable Debate & Director Supervision */}
          <div className="space-y-4 lg:col-span-8 flex flex-col">
            <section className="pi-neon-card rounded-xl p-4 sm:p-5 flex flex-col min-h-[540px]">
              {/* Active Project Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate font-display text-base font-semibold text-slate-900 dark:text-white">
                      {activeProject.name}
                    </h2>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${PROJECT_STATUS_META[activeProject.status].badgeClass}`}
                    >
                      {PROJECT_STATUS_META[activeProject.status].label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {activeProject.objective}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={Boolean(runningRoleId)}
                  onClick={() => void handleDirectorSupervisionAudit()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-50/80 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Supervisar y entregar (Director General)</span>
                </button>
              </div>

              {/* Roundtable Feed */}
              <div className="flex-1 overflow-y-auto py-4 space-y-3 max-h-[430px] pr-1">
                {activeProject.messages.length === 0 && !runningRoleId ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
                    <MessageSquare className="mx-auto h-7 w-7 text-slate-400" />
                    <h3 className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                      Sala de Juntas lista para sesionar
                    </h3>
                    <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                      Plantea un proyecto, una duda, un debate técnico o comercial abajo. Todos los roles seleccionados responderán en secuencia y el Director General PiAgent consolidará las entregas.
                    </p>
                  </div>
                ) : (
                  activeProject.messages.map((m) => {
                    const isUser = m.senderType === 'user';
                    const isDirector = m.senderType === 'director';
                    return (
                      <div
                        key={m.id}
                        className={`rounded-xl border p-3.5 ${
                          isUser
                            ? 'ml-auto max-w-[90%] border-blue-200 bg-blue-50/80 dark:border-blue-900/60 dark:bg-blue-950/35'
                            : isDirector
                              ? 'max-w-[96%] border-amber-300/80 bg-amber-50/70 dark:border-amber-700/60 dark:bg-amber-950/25'
                              : 'max-w-[94%] border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                            {isDirector && (
                              <Crown className="h-3.5 w-3.5 text-amber-500" />
                            )}
                            <span>{m.senderName}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {m.modelUsed ? `${m.modelUsed} · ` : ''}
                            {new Date(m.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                          {m.content}
                        </div>
                      </div>
                    );
                  })
                )}

                {runningRoleId && (
                  <div className="rounded-xl border border-blue-300 bg-blue-50/60 p-3.5 dark:border-cyan-500/40 dark:bg-cyan-950/25">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-blue-800 dark:text-cyan-300 mb-1">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{runningLabel}</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleStopBoardroom}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2 py-0.5 text-[10px] text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300"
                      >
                        <Square className="h-2.5 w-2.5" />
                        <span>Detener</span>
                      </button>
                    </div>
                    <div className="whitespace-pre-wrap text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                      {streamingText || 'Analizando contexto de la junta...'}
                    </div>
                  </div>
                )}
              </div>

              {boardError && (
                <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                  {boardError}
                </p>
              )}

              {/* Composer */}
              <form
                onSubmit={(e) => void handleSendToBoardroom(e)}
                className="mt-3 border-t border-slate-200 pt-3 space-y-2.5 dark:border-slate-800"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="boardroom-target-select"
                      className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
                    >
                      Dirigir intervención a:
                    </label>
                    <select
                      id="boardroom-target-select"
                      value={targetRoleFilter}
                      onChange={(e) => setTargetRoleFilter(e.target.value)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <option value="all">
                        Todos los roles en la sala ({participantRoles.length})
                      </option>
                      {participantRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          Solo {r.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeProject.messages.length > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(runningRoleId)}
                      onClick={() =>
                        void executeRoleSequence(
                          participantRoles,
                          activeProject.messages,
                          'Continúen el debate respondiendo a lo planteado por sus colegas y afinen el plan de acción o entregables pendientes.',
                        )
                      }
                      className="text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-40 dark:text-cyan-400"
                    >
                      + Nueva ronda de debate entre roles
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <textarea
                    rows={2}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Plantea un proyecto, asigna objetivos, haz preguntas o inicia un debate entre los roles..."
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!chatInput.trim() || Boolean(runningRoleId)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Sesionar</span>
                  </button>
                </div>
              </form>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
