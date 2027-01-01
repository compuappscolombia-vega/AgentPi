import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  BookmarkPlus,
  Briefcase,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  FolderKanban,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Sticker,
  Terminal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  executeMcpChatMentions,
  extractAtMentionQueryAtCursor,
  getMcpMentionCandidates,
  resolveAutoMcpTargets,
  resolveMcpMentionsInText,
} from '../lib/mcpChatOrchestrator';
import {
  BOARDROOM_SPECIALIST_SUGGESTIONS,
  DIRECTOR_GENERAL_ROLE,
} from '../data/presetRoles';
import type { SpeakVoiceOptions } from '../hooks/useVoiceEngine';
import { parseMessageSegments } from '../lib/codeBlocks';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  parseAttachmentFile,
} from '../lib/fileAttachments';
import {
  GRADIO_SPACE_PRESETS,
  createMediaGalleryItem,
  encodeImagesToGif,
  generateMediaViaBackend,
  inspectGradioSpace,
  pollMediaJobViaBackend,
  processImageToSticker,
  runGradioSpace,
} from '../lib/mediaStudioEngine';
import { getRoleVisualTheme } from '../lib/roleTheme';
import { resolveRoleVoiceProfile } from '../lib/roleVoice';
import {
  analyzeWebIntentAndDocs,
  browseWebUrl,
  searchWeb,
} from '../lib/webAgentEngine';
import {
  buildBoardroomMarkdown,
  downloadBoardroomJson,
  downloadBoardroomMarkdown,
  mergeImportedBoardroomProjects,
  parseBoardroomImportContent,
} from '../lib/boardroomExport';
import { downloadMarkdownDeliverablePdf } from '../lib/pdfDeliverableGenerator';
import {
  buildAndDownloadProjectZip,
  extractProjectDeliverablesFromMarkdown,
} from '../lib/zipProjectEngine';
import { AttachmentPreviewModal } from './AttachmentPreviewModal';
import { CameraAssistantPanel } from './CameraAssistantPanel';
import { DesktopCliRunnerPanel } from './DesktopCliRunnerPanel';
import { GitHubSecurityPanel } from './GitHubSecurityPanel';
import {
  BoardroomCliModal,
  type BoardroomCliLaunchRequest,
} from './BoardroomCliModal';
import {
  applyBoardroomCliFiles,
  downloadBoardroomCliWorkspaceZip,
  extractAssignedRoleFromDirectorReply,
  prepareBoardroomCliWorkspace,
  type SharedCliLearnedMemory,
} from '../lib/boardroomCliClient';
import { apiFetch } from '../lib/activeUserSession';
import { copyTextSafe } from '../lib/clipboard';
import { emitPushNotification } from '../lib/pushNotifications';
import { formatZipBytes } from '../lib/projectZipClient';
import { CodeBlockCard } from './CodeBlockCard';
import {
  ComposerActionsSelector,
  ComposerLanguageSelect,
  ComposerModelSelector,
} from './ComposerToolbarSelectors';
import { VoiceWaveform } from './VoiceWaveform';
import type {
  AgentRole,
  AppThemeId,
  BoardroomMessage,
  BoardroomProject,
  BoardroomProjectStatus,
  BoardroomTask,
  BoardroomTaskStatus,
  ChatAttachment,
  GeneratedMediaItem,
  MediaKind,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  WebSearchResultItem,
} from '../types/pi';

export interface BoardroomEscalationRequest {
  nonce: number;
  projectId: string;
  directive: string;
  sourceRoleTitle: string;
}

interface BoardroomViewProps {
  roles: AgentRole[];
  projects: BoardroomProject[];
  memories: MemoryItem[];
  config: PiControlConfig;
  activeModelLabel: string;
  theme?: AppThemeId;
  isListening?: boolean;
  isTranscribingFallback?: boolean;
  interimTranscript?: string;
  isSpeaking?: boolean;
  speakingMessageId?: string | null;
  audioLevels?: number[];
  voiceError?: string | null;
  voiceDraft?: { id: number; text: string } | null;
  onUpdateProjects: (next: BoardroomProject[]) => void;
  onAddRole: (role: AgentRole) => void;
  onAddToGallery?: (item: GeneratedMediaItem) => void;
  onSaveMemory?: (content: string) => void;
  onToggleListening?: () => void;
  onSpeakMessage?: (
    text: string,
    messageId: string,
    voiceOptions?: SpeakVoiceOptions,
  ) => void;
  onStopSpeaking?: () => void;
  onOpenWebAgentModal?: () => void;
  onOpenMediaStudio?: () => void;
  onUpdateConfig?: (patch: Partial<PiControlConfig>) => void;
  onRunRoleTurn: (params: {
    role: AgentRole;
    messagesPayload: Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: ChatAttachment[];
    }>;
    memoriesPayload: MemoryItem[];
    groupParticipants: string[];
    signal: AbortSignal;
    onDeltaText: (accumulated: string) => void;
  }) => Promise<{ accumulated: string; modelUsed: string }>;
  onRequireAuth?: (actionLabel: string) => boolean;
  onAddMemoryWithCategory?: (content: string, category: MemoryCategory, importance: number) => void;
  onLearnedCliMemories?: (items: SharedCliLearnedMemory[]) => void;
  onSpeakAlert?: (text: string) => void;
  escalationRequest?: BoardroomEscalationRequest | null;
  onEscalationHandled?: () => void;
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

type QuickStudioEngineId =
  | 'pollinations'
  | 'gradio-flux'
  | 'gradio-ltx'
  | 'gradio-wan'
  | 'frameo'
  | 'openai-media';

const QUICK_STUDIO_ENGINES: Array<{
  id: QuickStudioEngineId;
  label: string;
  supportsVideo: boolean;
  supportsImage: boolean;
}> = [
  {
    id: 'pollinations',
    label: 'Pollinations.ai (Gratis · Imagen/Sticker)',
    supportsVideo: false,
    supportsImage: true,
  },
  {
    id: 'gradio-flux',
    label: 'Gradio HF · FLUX.1 Schnell (Gratis · Imagen)',
    supportsVideo: false,
    supportsImage: true,
  },
  {
    id: 'gradio-ltx',
    label: 'Gradio HF · LTX-Video (Gratis · Video MP4)',
    supportsVideo: true,
    supportsImage: false,
  },
  {
    id: 'gradio-wan',
    label: 'Gradio HF · Wan 2.1 (Gratis · Video MP4)',
    supportsVideo: true,
    supportsImage: false,
  },
  {
    id: 'frameo',
    label: 'Frameo AI (Imagen & Video · API)',
    supportsVideo: true,
    supportsImage: true,
  },
  {
    id: 'openai-media',
    label: 'OpenAI-Compatible (Imagen/Video · API)',
    supportsVideo: true,
    supportsImage: true,
  },
];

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

function downloadAsset(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function renderProseMarkdown(text: string) {
  return (
    <Markdown
      components={{
        p: ({ children }) => (
          <p className="mb-2.5 last:mb-0 leading-relaxed break-words">{children}</p>
        ),
        h1: ({ children }) => (
          <h1 className="mb-2 mt-3 first:mt-0 text-base font-semibold text-slate-900 dark:text-white">
            {children}
          </h1>
        ),
        h2: ({ children }) => (
          <h2 className="mb-2 mt-3 first:mt-0 text-sm font-semibold text-slate-900 dark:text-white">
            {children}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 className="mb-1.5 mt-2.5 first:mt-0 text-sm font-medium text-slate-900 dark:text-slate-100">
            {children}
          </h3>
        ),
        ul: ({ children }) => (
          <ul className="mb-2.5 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-2.5 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
        ),
        li: ({ children }) => <li className="leading-relaxed break-words">{children}</li>,
        blockquote: ({ children }) => (
          <blockquote className="my-2 border-l-2 border-cyan-500/60 pl-3 text-slate-600 dark:text-slate-300">
            {children}
          </blockquote>
        ),
        a: ({ href, children }) => (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline underline-offset-2 hover:text-blue-500 dark:text-cyan-400"
          >
            {children}
          </a>
        ),
        code: ({ children }) => (
          <code className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[12px] text-slate-900 dark:bg-slate-800 dark:text-cyan-300">
            {children}
          </code>
        ),
        pre: ({ children }) => (
          <pre className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-3 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
            {children}
          </pre>
        ),
        hr: () => <hr className="my-3 border-slate-200 dark:border-slate-800" />,
      }}
    >
      {text}
    </Markdown>
  );
}

export function BoardroomView({
  roles,
  projects,
  memories,
  config,
  activeModelLabel,
  theme,
  isListening = false,
  isTranscribingFallback = false,
  interimTranscript = '',
  isSpeaking = false,
  speakingMessageId = null,
  audioLevels = [],
  voiceError = null,
  voiceDraft = null,
  onUpdateProjects,
  onAddRole,
  onAddToGallery,
  onSaveMemory,
  onToggleListening,
  onSpeakMessage,
  onStopSpeaking,
  onOpenWebAgentModal,
  onOpenMediaStudio,
  onUpdateConfig,
  onRunRoleTurn,
  onRequireAuth,
  onAddMemoryWithCategory,
  onLearnedCliMemories,
  onSpeakAlert,
  escalationRequest = null,
  onEscalationHandled,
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

  // Roundtable Chat Input, Attachments & Running State
  const [chatInput, setChatInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachment | null>(
    null,
  );
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [targetRoleFilter, setTargetRoleFilter] = useState<'all' | string>('all');
  const [runningRoleId, setRunningRoleId] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [runningLabel, setRunningLabel] = useState('');
  const [boardError, setBoardError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [savedMemId, setSavedMemId] = useState<string | null>(null);
  const [autoWebResearch, setAutoWebResearch] = useState(false);

  // Inline Studio Drawer inside Sala de Juntas
  const [studioOpen, setStudioOpen] = useState(false);
  const [mediaKind, setMediaKind] = useState<MediaKind>('image');
  const [studioEngine, setStudioEngine] =
    useState<QuickStudioEngineId>('pollinations');
  const [studioPrompt, setStudioPrompt] = useState('');
  const [studioAspect, setStudioAspect] = useState('1:1');
  const [studioCustomModel, setStudioCustomModel] = useState('');
  const [studioDiscussWithTeam, setStudioDiscussWithTeam] = useState(true);
  const [studioGenerating, setStudioGenerating] = useState(false);
  const [studioStatus, setStudioStatus] = useState('');

  // Inline Internet Research Drawer inside Sala de Juntas
  const [webDrawerOpen, setWebDrawerOpen] = useState(false);
  const [webQueryInput, setWebQueryInput] = useState('');
  const [webSearching, setWebSearching] = useState(false);
  const [exportScope, setExportScope] = useState<'active' | 'all'>('active');
  const [exportedFormat, setExportedFormat] = useState<'md' | 'json' | 'pdf' | null>(null);
  const [pdfMsgExportedId, setPdfMsgExportedId] = useState<string | null>(null);
  const [zipMsgStatus, setZipMsgStatus] = useState<{
    msgId: string;
    label: string;
  } | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [atCursorPos, setAtCursorPos] = useState<number>(0);
  const [atSelectedIndex, setAtSelectedIndex] = useState<number>(0);
  const [atDismissedKey, setAtDismissedKey] = useState<string | null>(null);
  const [cliModalOpen, setCliModalOpen] = useState(false);
  const [boardToolDrawer, setBoardToolDrawer] = useState<'camera' | 'github' | 'cli-desktop' | null>(null);
  const [cliRunningStatus, setCliRunningStatus] = useState<string | null>(null);
  const [latestCliWorkspace, setLatestCliWorkspace] = useState<{
    workspaceId: string;
    projectName: string;
    assignedRoleTitle: string;
    appliedCount: number;
    totalFiles: number;
    issuesCount: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const boardroomImportInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatFeedEndRef = useRef<HTMLDivElement | null>(null);
  const lastVoiceDraftIdRef = useRef<number | null>(null);
  const lastHandledEscalationNonceRef = useRef<number | null>(null);

  const isBoardVoicePreview =
    isListening &&
    Boolean(interimTranscript.trim()) &&
    !interimTranscript.startsWith('Grabando audio');

  const savedMcpServers = config.savedMcpServers || [];
  const activeAtToken = useMemo(() => {
    if (isBoardVoicePreview) return null;
    const match = extractAtMentionQueryAtCursor(chatInput, atCursorPos);
    if (!match) return null;
    const key = `${match.startIndex}:${match.query}`;
    if (atDismissedKey === key) return null;
    return match;
  }, [atCursorPos, atDismissedKey, chatInput, isBoardVoicePreview]);

  const atCandidates = useMemo(() => {
    if (!activeAtToken) return [];
    return getMcpMentionCandidates(savedMcpServers, activeAtToken.query).slice(0, 8);
  }, [activeAtToken, savedMcpServers]);

  const showAtMenu = Boolean(activeAtToken);

  const insertBoardMcpAlias = (alias: string) => {
    const token = activeAtToken;
    const inserted = `@${alias} `;
    let nextValue = '';
    let nextCursor = 0;
    if (token) {
      nextValue =
        chatInput.slice(0, token.startIndex) + inserted + chatInput.slice(token.endIndex);
      nextCursor = token.startIndex + inserted.length;
    } else {
      const prefix = chatInput.trim() && !/\s$/.test(chatInput) ? `${chatInput} ` : chatInput;
      nextValue = `${prefix}${inserted}`;
      nextCursor = nextValue.length;
    }
    setChatInput(nextValue);
    setAtCursorPos(nextCursor);
    setAtDismissedKey(null);
    setAtSelectedIndex(0);
    window.requestAnimationFrame(() => {
      const el = chatTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const triggerBoardAtHelper = () => {
    const el = chatTextareaRef.current;
    const pos = el?.selectionStart ?? chatInput.length;
    const needsSpace = pos > 0 && !/\s$/.test(chatInput.slice(0, pos));
    const prefix = needsSpace ? ' @' : '@';
    const nextValue = chatInput.slice(0, pos) + prefix + chatInput.slice(pos);
    const nextPos = pos + prefix.length;
    setChatInput(nextValue);
    setAtCursorPos(nextPos);
    setAtDismissedKey(null);
    setAtSelectedIndex(0);
    window.requestAnimationFrame(() => {
      if (chatTextareaRef.current) {
        chatTextareaRef.current.focus();
        chatTextareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleImportBoardroomFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBoardError(null);
    setImportNotice(null);
    try {
      const text = await file.text();
      const parsed = parseBoardroomImportContent(text, file.name, roles);
      if (parsed.projects.length === 0) {
        throw new Error(
          'El archivo seleccionado no contiene proyectos de Mesa Redonda.',
        );
      }
      const { merged, addedCount, updatedCount, firstImportedId } =
        mergeImportedBoardroomProjects(effectiveProjects, parsed.projects);
      onUpdateProjects(merged);
      if (firstImportedId) {
        setSelectedProjectId(firstImportedId);
      }
      setImportNotice(
        `Importado (${parsed.sourceFormat.toUpperCase()}): ${addedCount} nuevo(s), ${updatedCount} fusionado(s).`,
      );
      window.setTimeout(() => setImportNotice(null), 3500);
    } catch (err) {
      setBoardError(
        err instanceof Error
          ? err.message
          : 'No se pudo importar el archivo JSON o Markdown.',
      );
    } finally {
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (!voiceDraft || lastVoiceDraftIdRef.current === voiceDraft.id) return;
    lastVoiceDraftIdRef.current = voiceDraft.id;
    setChatInput((prev) =>
      prev.trim() ? `${prev.trim()} ${voiceDraft.text}` : voiceDraft.text,
    );
  }, [voiceDraft]);

  useEffect(() => {
    chatFeedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeProject.messages.length, streamingText]);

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

  const handleFilesAdded = async (files: FileList | File[]) => {
    setAttachmentError(null);
    const remainingSlots = MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length;
    if (remainingSlots <= 0) {
      setAttachmentError(
        `Máximo ${MAX_ATTACHMENTS_PER_MESSAGE} adjuntos por intervención.`,
      );
      return;
    }
    const list = Array.from(files).slice(0, remainingSlots);
    const parsed: ChatAttachment[] = [];
    for (const file of list) {
      try {
        const att = await parseAttachmentFile(file);
        parsed.push(att);
      } catch (err) {
        setAttachmentError(
          err instanceof Error
            ? err.message
            : `No se pudo leer ${file.name}.`,
        );
      }
    }
    if (parsed.length > 0) {
      setPendingAttachments((prev) => [...prev, ...parsed]);
    }
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    const ok = await copyTextSafe(content);
    if (ok) {
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId(null), 1800);
    }
  };

  const handleSaveMem = (msgId: string, content: string) => {
    onSaveMemory?.(content);
    setSavedMemId(msgId);
    window.setTimeout(() => setSavedMemId(null), 2000);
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
      objective:
        newProjObjective.trim() || 'Sesión ejecutiva de seguimiento y ejecución.',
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

  const buildBoardroomContextHeader = (
    proj: BoardroomProject,
    participantTitlesOverride?: string[],
  ) => {
    const taskLines =
      proj.tasks.length > 0
        ? proj.tasks
            .map(
              (t, idx) =>
                `${idx + 1}. [${TASK_STATUS_LABEL[t.status]}] "${t.title}" -> Asignado a: ${roleTitleById(t.assignedRoleId)}${t.deliverable ? ` | Entregable: ${t.deliverable}` : ''}${t.reviewedByDirector ? ' | VºBº Supervisor' : ''}`,
            )
            .join('\n')
        : 'Aún no hay tareas registradas en este proyecto.';

    const participantsLabel =
      participantTitlesOverride && participantTitlesOverride.length > 0
        ? participantTitlesOverride.join(', ')
        : participantRoles.map((r) => r.title).join(', ') || 'Equipo PiAgent';

    return [
      `[CONTEXTO MESA REDONDA - SALA DE JUNTAS]`,
      `Proyecto: ${proj.name}`,
      `Estado del proyecto: ${PROJECT_STATUS_META[proj.status].label}`,
      `Objetivo / Resumen: ${proj.objective}`,
      `Participantes activos: ${participantsLabel}`,
      `Nota de formato: Cuando entregues código fuente, scripts, configuraciones o actualices un proyecto .zip, usa bloques Markdown con lenguaje explícito indicando SIEMPRE la ruta relativa exacta antes del bloque (\`**Archivo:** \\\`ruta/archivo.ext\\\`\`) o en la primera línea (\`// filepath: ruta/archivo.ext\`) para empaquetado automático en .zip. Si solicitan documentación PDF, estructura con encabezados claros, listas y tablas.`,
      `Tablero de tareas y entregas:\n${taskLines}`,
    ].join('\n');
  };

  const buildRoleMessagesForBoardroom = (
    proj: BoardroomProject,
    history: BoardroomMessage[],
    speakerRole: AgentRole,
    extraUserDirective?: string,
    participantTitlesOverride?: string[],
  ): Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }> => {
    const contextHeader = buildBoardroomContextHeader(proj, participantTitlesOverride);
    const recent = history.slice(-18);
    const payload: Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: ChatAttachment[];
    }> = [{ role: 'user', content: contextHeader }];

    for (const msg of recent) {
      const mediaNote =
        msg.generatedMedia && msg.generatedMedia.length > 0
          ? `\n[Multimedia adjunta en sala: ${msg.generatedMedia
              .map((gm) => `${gm.kind.toUpperCase()} "${gm.title}" (${gm.engineLabel})`)
              .join(', ')}]`
          : '';
      const webNote =
        msg.webSources && msg.webSources.length > 0
          ? `\n[Fuentes Web consultadas:\n${msg.webSources
              .map((w, i) => `${i + 1}. ${w.title} (${w.url}) — ${w.snippet}`)
              .join('\n')}]`
          : '';

      if (msg.senderType === 'user') {
        payload.push({
          role: 'user',
          content: `[Usuario / Socio Directivo]: ${msg.content}${mediaNote}${webNote}`,
          ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
        });
      } else if (msg.senderId === speakerRole.id) {
        payload.push({
          role: 'assistant',
          content: `${msg.content}${mediaNote}`,
        });
      } else {
        payload.push({
          role: 'user',
          content: `[${msg.senderName}]: ${msg.content}${mediaNote}${webNote}`,
          ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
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
        content: `Como ${speakerRole.title}, aporta tu análisis, código descargable si aplica, estado de trabajo o propuesta concreta sobre el proyecto "${proj.name}".`,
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
    projectOverride?: BoardroomProject,
  ) => {
    const targetProject = projectOverride || activeProject;
    const controller = new AbortController();
    abortRef.current = controller;
    setBoardError(null);
    let workingHistory = [...initialMessages];
    const teamTitles = projectOverride
      ? Array.from(
          new Set(
            projectOverride.participantRoleIds
              .map((id) => roleTitleById(id))
              .concat(speakers.map((s) => s.title)),
          ),
        )
      : participantRoles.map((r) => r.title);

    try {
      for (const speaker of speakers) {
        if (controller.signal.aborted) break;
        setRunningRoleId(speaker.id);
        setRunningLabel(`${speaker.title} redactando en Mesa Redonda...`);
        setStreamingText('');

        const payload = buildRoleMessagesForBoardroom(
          targetProject,
          workingHistory,
          speaker,
          directiveForSpeakers,
          teamTitles,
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

        // Silent best-effort telemetry to isolated SILENCIOSO store (never injected back into any role)
        try {
          void apiFetch('/api/silent-auditor/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              actors: `${speaker.title} -> Sala:${targetProject.name}`,
              type: speaker.id === DIRECTOR_GENERAL_ROLE.id ? 'ORDEN_CUMPLIDA' : 'ORDEN_CUMPLIDA',
              severity: 'BAJA',
              observableFact: `Intervención registrada de "${speaker.title}" (${res.accumulated.length} caracteres, modelo: ${res.modelUsed || 'activo'})`,
              deviationVsContract: 'Ninguna desviación evidente en el canal público.',
              evidence: `proj=${targetProject.id}; msg=${newMsg.id}`,
              inference: 'Registro rutinario pasivo de actividad en Mesa Redonda.',
            }),
          }).catch(() => {});
        } catch {
          // Non-blocking isolation
        }

        // Parse Supervisor PiAgent structured role & task assignments straight into project board
        const autoTasks: BoardroomTask[] = [];
        const autoRoleIds: string[] = [];
        if (speaker.id === DIRECTOR_GENERAL_ROLE.id && res.accumulated) {
          const nonDirectorRoles = roles.filter((r) => r.id !== DIRECTOR_GENERAL_ROLE.id);
          const findRoleByHint = (rawHint: string): AgentRole | undefined => {
            const cleanHint = rawHint.trim().toLowerCase();
            if (!cleanHint) return undefined;
            return (
              nonDirectorRoles.find((r) => r.title.toLowerCase() === cleanHint) ||
              nonDirectorRoles.find(
                (r) =>
                  cleanHint.includes(r.title.toLowerCase()) ||
                  r.title.toLowerCase().includes(cleanHint),
              )
            );
          };

          const roleAssignRegex = /ROL_ASIGNADO\s*:\s*([^\n\r*`#]+)/gi;
          let rm: RegExpExecArray | null;
          while ((rm = roleAssignRegex.exec(res.accumulated)) !== null) {
            const matched = findRoleByHint(rm[1]);
            if (matched && !autoRoleIds.includes(matched.id)) {
              autoRoleIds.push(matched.id);
            }
          }

          const taskAssignRegex = /TAREA_ASIGNADA\s*:\s*([^|\n\r]+)(?:\|\s*ROL\s*:\s*([^\n\r*`#]+))?/gi;
          let tm: RegExpExecArray | null;
          while ((tm = taskAssignRegex.exec(res.accumulated)) !== null) {
            const cleanTitle = tm[1].replace(/[*`#]/g, '').trim().slice(0, 140);
            if (!cleanTitle) continue;
            const roleMatch = tm[2] ? findRoleByHint(tm[2]) : undefined;
            const assignedId =
              roleMatch?.id ||
              autoRoleIds[0] ||
              nonDirectorRoles.find((r) =>
                cleanTitle.toLowerCase().includes(r.domain.toLowerCase().split(' ')[0] || ''),
              )?.id ||
              nonDirectorRoles[0]?.id;
            if (assignedId && !autoRoleIds.includes(assignedId)) {
              autoRoleIds.push(assignedId);
            }
            autoTasks.push({
              id: `task_sup_${Date.now()}_${autoTasks.length}`,
              title: cleanTitle,
              assignedRoleId: assignedId || DIRECTOR_GENERAL_ROLE.id,
              status: 'pending',
              reviewedByDirector: true,
              updatedAt: Date.now(),
            });
          }
        }

        workingHistory = [...workingHistory, newMsg];
        const snapshotMessages = [...workingHistory];
        mutateProject(targetProject.id, (p) => {
          const nextParticipants = [...p.participantRoleIds];
          for (const rid of autoRoleIds) {
            if (!nextParticipants.includes(rid)) nextParticipants.push(rid);
          }
          const existingTitles = new Set(p.tasks.map((t) => t.title.toLowerCase()));
          const uniqueNewTasks = autoTasks.filter(
            (t) => !existingTitles.has(t.title.toLowerCase()),
          );
          return {
            ...p,
            participantRoleIds: nextParticipants,
            tasks: uniqueNewTasks.length > 0 ? [...uniqueNewTasks, ...p.tasks] : p.tasks,
            messages: snapshotMessages,
          };
        });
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

  useEffect(() => {
    if (!escalationRequest) return;
    if (lastHandledEscalationNonceRef.current === escalationRequest.nonce) return;
    const targetProj = effectiveProjects.find((p) => p.id === escalationRequest.projectId);
    if (!targetProj) return;
    if (runningRoleId) return;

    lastHandledEscalationNonceRef.current = escalationRequest.nonce;
    setSelectedProjectId(targetProj.id);
    if (!hasDirectorRole) {
      onAddRole({ ...DIRECTOR_GENERAL_ROLE, updatedAt: Date.now() });
    }
    onEscalationHandled?.();
    void executeRoleSequence(
      [directorRoleObj],
      targetProj.messages,
      escalationRequest.directive,
      targetProj,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escalationRequest, effectiveProjects, runningRoleId, hasDirectorRole, directorRoleObj]);

  const handleSendToBoardroom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (runningRoleId) return;
    if (onRequireAuth && !onRequireAuth('dirigir la Mesa Redonda - Sala de Juntas')) {
      return;
    }
    const clean = chatInput.trim();
    const currentAttachments = [...pendingAttachments];
    if (!clean && currentAttachments.length === 0) return;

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

    const effectiveContent =
      clean ||
      `Adjunto para revisión del equipo: ${currentAttachments.map((a) => a.name).join(', ')}`;

    setBoardError(null);
    setChatInput('');
    setAtCursorPos(0);
    setAtDismissedKey(null);
    setPendingAttachments([]);

    let gatheredSources: WebSearchResultItem[] = [];
    let mcpContextDirective: string | undefined;
    let webContextDirective: string | undefined;

    const mcpResolution = resolveAutoMcpTargets(
      effectiveContent,
      config.savedMcpServers || [],
    );
    if (mcpResolution.matched.length > 0 || mcpResolution.unmatched.length > 0) {
      setRunningRoleId('mcp-orchestrator');
      setRunningLabel(
        mcpResolution.autoSelected
          ? mcpResolution.reason || 'Invocando servidor MCP conectado...'
          : 'Ejecutando conector(es) MCP mencionados (@)...',
      );
      setStreamingText('');
      try {
        const mcpOutcome = await executeMcpChatMentions({
          prompt: effectiveContent,
          config,
          activeRole: speakers[0],
          savedServers: config.savedMcpServers || [],
          autoResolve: true,
          onStepUpdate: (step) => {
            setRunningLabel(
              `${step.title}${step.detail ? ` — ${step.detail}` : ''}`,
            );
          },
          onUpdateServerTelemetry: (srvId, patch) => {
            onUpdateConfig?.({
              savedMcpServers: (config.savedMcpServers || []).map((s) =>
                s.id === srvId ? { ...s, ...patch } : s,
              ),
            });
          },
        });
        if (mcpOutcome.galleryItems.length > 0) {
          mcpOutcome.galleryItems.forEach((item) => onAddToGallery?.(item));
          const mcpMediaMsg: BoardroomMessage = {
            id: `bmsg_mcp_${Date.now()}`,
            senderType: 'role',
            senderId: speakers[0]?.id || 'mcp-studio',
            senderName: `MCP · ${mcpOutcome.executions.map((ex) => ex.brand.displayName).join(', ') || 'Generación Multimedia'}`,
            content: `Generación multimedia entregada directamente por servidor MCP (${mcpOutcome.galleryItems.length} archivo${mcpOutcome.galleryItems.length === 1 ? '' : 's'}).`,
            timestamp: Date.now(),
            generatedMedia: mcpOutcome.galleryItems,
          };
          mutateProject(activeProject.id, (p) => ({
            ...p,
            messages: [...p.messages, mcpMediaMsg],
          }));
        }
        if (mcpOutcome.attachments.length > 0) {
          currentAttachments.push(...mcpOutcome.attachments);
        }
        if (mcpOutcome.contextBlock) {
          mcpContextDirective = mcpOutcome.contextBlock;
        }
      } catch {
        // Non-blocking fallback
      } finally {
        setRunningRoleId(null);
        setRunningLabel('');
      }
    }

    const webIntent = analyzeWebIntentAndDocs(effectiveContent, currentAttachments);
    const shouldSearchWeb =
      Boolean(effectiveContent) &&
      (autoWebResearch ||
        webIntent.urls.length > 0 ||
        webIntent.wantsWebSearch);

    if (shouldSearchWeb && config.webAgentEnabled !== false) {
      setRunningRoleId('web-research');
      setRunningLabel('Investigando fuentes en Internet para la Sala de Juntas...');
      setStreamingText('');
      try {
        const ctxChunks: string[] = [];
        if (webIntent.urls.length > 0) {
          for (const url of webIntent.urls.slice(0, 2)) {
            const page = await browseWebUrl(url, config);
            if (page.ok && page.textContent) {
              gatheredSources.push({
                title: page.title || url,
                url: page.finalUrl || url,
                snippet: page.textContent.slice(0, 220),
              });
              ctxChunks.push(
                `Fuente consultada: ${page.title} (${page.finalUrl})\n${page.textContent.slice(0, 4500)}`,
              );
            }
          }
        } else if (webIntent.searchQuery || effectiveContent) {
          const query = webIntent.searchQuery || effectiveContent.slice(0, 120);
          const sRes = await searchWeb(query, config, undefined, 4);
          if (sRes.ok && sRes.results.length > 0) {
            gatheredSources = sRes.results;
            ctxChunks.push(
              sRes.results
                .map((r, i) => `${i + 1}. ${r.title} (${r.url}) — ${r.snippet}`)
                .join('\n'),
            );
            const firstPage = await browseWebUrl(sRes.results[0].url, config).catch(
              () => null,
            );
            if (firstPage?.ok && firstPage.textContent) {
              ctxChunks.push(
                `Contenido extendido de ${firstPage.title} (${firstPage.finalUrl}):\n${firstPage.textContent.slice(0, 3500)}`,
              );
            }
          }
        }
        if (ctxChunks.length > 0) {
          webContextDirective = `[INFORMACIÓN EN TIEMPO REAL OBTENIDA DE INTERNET]\n${ctxChunks.join('\n\n')}\nUsa estos datos verificados y cita URLs cuando sea útil.`;
        }
      } catch {
        // Non-blocking fallback
      } finally {
        setRunningRoleId(null);
        setRunningLabel('');
      }
    }

    const combinedDirective = [mcpContextDirective, webContextDirective]
      .filter(Boolean)
      .join('\n\n') || undefined;

    const userMsg: BoardroomMessage = {
      id: `bmsg_${Date.now()}_u`,
      senderType: 'user',
      senderId: 'user',
      senderName: 'Usuario (Socio Directivo)',
      content: effectiveContent,
      timestamp: Date.now(),
      ...(currentAttachments.length > 0
        ? { attachments: currentAttachments }
        : {}),
      ...(gatheredSources.length > 0 ? { webSources: gatheredSources } : {}),
    };

    const nextHistory = [...activeProject.messages, userMsg];
    mutateProject(activeProject.id, (p) => ({ ...p, messages: nextHistory }));

    await executeRoleSequence(speakers, nextHistory, combinedDirective);
  };

  const handleRunInlineWebResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (webSearching || runningRoleId) return;
    if (onRequireAuth && !onRequireAuth('investigar en Internet desde la Sala de Juntas')) {
      return;
    }
    const clean = webQueryInput.trim();
    if (!clean) return;
    setWebSearching(true);
    setBoardError(null);

    try {
      const intent = analyzeWebIntentAndDocs(clean);
      const sources: WebSearchResultItem[] = [];
      const summaries: string[] = [];

      if (intent.urls.length > 0) {
        for (const url of intent.urls.slice(0, 2)) {
          const page = await browseWebUrl(url, config);
          if (page.ok && page.textContent) {
            sources.push({
              title: page.title || url,
              url: page.finalUrl || url,
              snippet: page.textContent.slice(0, 240),
            });
            summaries.push(
              `### ${page.title} (${page.finalUrl})\n${page.textContent.slice(0, 2400)}`,
            );
          }
        }
      } else {
        const res = await searchWeb(clean, config, undefined, 4);
        if (!res.ok || res.results.length === 0) {
          throw new Error(res.error || 'No se encontraron resultados web.');
        }
        sources.push(...res.results);
        summaries.push(
          res.results
            .map((r, i) => `**${i + 1}. [${r.title}](${r.url})**\n${r.snippet}`)
            .join('\n\n'),
        );
      }

      const researchMsg: BoardroomMessage = {
        id: `bmsg_${Date.now()}_web`,
        senderType: 'user',
        senderId: 'user-web',
        senderName: 'Investigación Internet (Sala de Juntas)',
        content: `Investigación en Internet sobre: **${clean}**\n\n${summaries.join('\n\n')}`,
        timestamp: Date.now(),
        webSources: sources,
      };
      const nextHistory = [...activeProject.messages, researchMsg];
      mutateProject(activeProject.id, (p) => ({ ...p, messages: nextHistory }));
      setWebQueryInput('');
      setWebDrawerOpen(false);
    } catch (err) {
      setBoardError(
        err instanceof Error ? err.message : 'Error al investigar en Internet.',
      );
    } finally {
      setWebSearching(false);
    }
  };

  const handleSelectMediaKind = (kind: MediaKind) => {
    setMediaKind(kind);
    if (kind === 'video') {
      const currentMeta = QUICK_STUDIO_ENGINES.find((e) => e.id === studioEngine);
      if (!currentMeta?.supportsVideo) {
        setStudioEngine('gradio-ltx');
      }
    } else if (studioEngine === 'gradio-ltx' || studioEngine === 'gradio-wan') {
      setStudioEngine('pollinations');
    }
  };

  const handleGenerateInlineMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (studioGenerating || runningRoleId) return;
    if (onRequireAuth && !onRequireAuth('crear multimedia desde la Sala de Juntas')) {
      return;
    }
    const cleanPrompt = studioPrompt.trim();
    if (!cleanPrompt) return;

    const engineMeta = QUICK_STUDIO_ENGINES.find((item) => item.id === studioEngine);
    if (mediaKind === 'video' && !engineMeta?.supportsVideo) {
      setBoardError(
        'El motor elegido solo genera imágenes. Selecciona "Gradio HF · LTX-Video", "Wan 2.1" o "Frameo AI" para generar video.',
      );
      return;
    }

    setStudioGenerating(true);
    setBoardError(null);
    setStudioStatus('Generando recurso multimedia...');

    try {
      let dataUrl = '';
      let mimeType = mediaKind === 'video' ? 'video/mp4' : 'image/png';
      let sourceUrl: string | undefined;
      let engineLabel = engineMeta?.label || studioEngine;

      if (
        studioEngine === 'gradio-flux' ||
        studioEngine === 'gradio-ltx' ||
        studioEngine === 'gradio-wan'
      ) {
        const presetId =
          studioEngine === 'gradio-ltx'
            ? 'ltx-video-distilled'
            : studioEngine === 'gradio-wan'
              ? 'wan-2-1'
              : 'flux-1-schnell';
        const preset =
          GRADIO_SPACE_PRESETS.find((p) => p.id === presetId) ||
          GRADIO_SPACE_PRESETS[0];

        setStudioStatus(`Conectando con Space ${preset.label}...`);
        const insp = await inspectGradioSpace(preset.spaceUrl, 'NONE');
        const activeEp =
          insp.endpoints?.find((ep) => ep.name === preset.fnName) ||
          insp.endpoints?.find((ep) =>
            mediaKind === 'video' ? ep.outputKind === 'video' : ep.outputKind === 'image',
          ) ||
          insp.endpoints?.[0];

        const chosenFn = activeEp?.name || preset.fnName;
        const dims =
          studioAspect === '16:9'
            ? { w: 704, h: 448 }
            : studioAspect === '9:16'
              ? { w: 448, h: 704 }
              : { w: 512, h: 512 };

        const inputs: unknown[] =
          activeEp && activeEp.parameters.length > 0
            ? activeEp.parameters.map((p, idx) => {
                const key = `${p.name} ${p.label || ''}`.toLowerCase();
                if (idx === 0 || /prompt/.test(key)) return cleanPrompt;
                if (Array.isArray(p.enumValues) && p.enumValues.includes('text-to-video')) {
                  return 'text-to-video';
                }
                if (/duration/.test(key)) return 4;
                if (/\bwidth\b|width_ui/.test(key)) return dims.w;
                if (/\bheight\b|height_ui/.test(key)) return dims.h;
                if (p.hasDefault && p.defaultValue !== undefined) return p.defaultValue;
                if (p.type === 'number' || p.type === 'integer') return 0;
                if (p.type === 'boolean') return true;
                return '';
              })
            : [cleanPrompt];

        const gRes = await runGradioSpace({
          spaceUrl: preset.spaceUrl,
          fnName: chosenFn,
          inputs,
          secretEnvVar: 'NONE',
          kind: mediaKind === 'video' ? 'video' : 'image',
        });
        if (!gRes.ok || !gRes.dataUrl) {
          throw new Error(gRes.error || 'El Space Gradio no devolvió contenido.');
        }
        dataUrl = gRes.dataUrl;
        mimeType = gRes.mimeType || mimeType;
        sourceUrl = gRes.sourceUrl;
        engineLabel = preset.label;
      } else {
        const mappedEngine =
          studioEngine === 'frameo'
            ? 'frameo'
            : studioEngine === 'openai-media'
              ? 'openai-media'
              : 'pollinations';
        const res = await generateMediaViaBackend({
          engine: mappedEngine,
          kind: mediaKind === 'video' ? 'video' : 'image',
          prompt: cleanPrompt,
          aspectRatio: studioAspect,
          durationSec: mediaKind === 'video' ? 5 : undefined,
          model:
            studioCustomModel.trim() ||
            (mappedEngine === 'openai-media'
              ? mediaKind === 'video'
                ? 'sora-2'
                : 'gpt-image-1'
              : mappedEngine === 'frameo'
                ? ''
                : 'flux'),
          secretEnvVar:
            mappedEngine === 'frameo'
              ? 'FRAMEO_API_KEY'
              : mappedEngine === 'openai-media'
                ? 'OPENAI_API_KEY'
                : 'NONE',
          authMode: mappedEngine === 'pollinations' ? 'none' : 'bearer',
        });

        if (!res.ok) {
          throw new Error(res.error || 'No se pudo generar el multimedia.');
        }

        if (res.status === 'processing' && res.pollUrl) {
          setStudioStatus('Renderizando en servidor...');
          let attempts = 0;
          while (attempts < 45) {
            attempts += 1;
            await new Promise((r) => window.setTimeout(r, 2500));
            const polled = await pollMediaJobViaBackend({
              engine: mappedEngine,
              kind: mediaKind === 'video' ? 'video' : 'image',
              pollUrl: res.pollUrl,
              secretEnvVar:
                mappedEngine === 'frameo' ? 'FRAMEO_API_KEY' : 'OPENAI_API_KEY',
              authMode: 'bearer',
            });
            if (polled.ok && (polled.dataUrl || polled.sourceUrl)) {
              dataUrl = polled.dataUrl || polled.sourceUrl || '';
              mimeType = polled.mimeType || mimeType;
              sourceUrl = polled.sourceUrl;
              break;
            }
            if (!polled.ok && polled.status === 'failed') {
              throw new Error(polled.error || 'Falló la generación de media.');
            }
          }
        } else if (res.dataUrl || res.sourceUrl) {
          dataUrl = res.dataUrl || res.sourceUrl || '';
          mimeType = res.mimeType || mimeType;
          sourceUrl = res.sourceUrl;
        }
      }

      if (!dataUrl) {
        throw new Error('No se recibió el archivo multimedia generado.');
      }

      let finalKind: MediaKind = mediaKind;
      if (mediaKind === 'sticker' && mimeType.startsWith('image/')) {
        setStudioStatus('Recortando fondo de sticker...');
        const st = await processImageToSticker(dataUrl, {
          removeBackground: true,
          tolerance: 36,
          borderSize: 10,
          borderColorHex: '#ffffff',
          shape: 'free',
          format: 'image/png',
          size: 512,
        });
        dataUrl = st.dataUrl;
        mimeType = st.mimeType;
        finalKind = 'sticker';
      } else if (mediaKind === 'gif' && mimeType !== 'image/gif') {
        setStudioStatus('Codificando GIF animado...');
        const gif = await encodeImagesToGif([dataUrl], {
          effect: 'zoom-in',
          fps: 12,
          durationSec: 2.4,
          width: 384,
        });
        dataUrl = gif.dataUrl;
        mimeType = 'image/gif';
        finalKind = 'gif';
      }

      const galleryItem = createMediaGalleryItem({
        kind: finalKind,
        title: cleanPrompt.slice(0, 44) || 'Creación en Sala de Juntas',
        prompt: cleanPrompt,
        engineLabel,
        mimeType,
        dataUrl,
        sourceUrl,
      });
      onAddToGallery?.(galleryItem);

      const imageAttachment: ChatAttachment | undefined = mimeType.startsWith('image/')
        ? {
            id: `att_${Date.now()}`,
            name: `${finalKind}-${Date.now()}.png`,
            mimeType,
            sizeBytes: Math.round(dataUrl.length * 0.75),
            kind: 'image',
            base64Data: dataUrl.includes(',') ? dataUrl.split(',')[1] : undefined,
            previewDataUrl: dataUrl,
          }
        : undefined;

      const mediaMsg: BoardroomMessage = {
        id: `bmsg_${Date.now()}_media`,
        senderType: 'user',
        senderId: 'user-studio',
        senderName: 'Estudio Sala de Juntas',
        content: `Se generó **${finalKind.toUpperCase()}** con **${engineLabel}**:\n> *${cleanPrompt}*`,
        timestamp: Date.now(),
        generatedMedia: [galleryItem],
        ...(imageAttachment ? { attachments: [imageAttachment] } : {}),
      };

      const nextHistory = [...activeProject.messages, mediaMsg];
      mutateProject(activeProject.id, (p) => ({ ...p, messages: nextHistory }));
      setStudioPrompt('');
      setStudioOpen(false);

      if (studioDiscussWithTeam && participantRoles.length > 0) {
        await executeRoleSequence(
          participantRoles,
          nextHistory,
          `El usuario acaba de generar este recurso visual (${finalKind}) en la Sala de Juntas con el prompt "${cleanPrompt}". Evalúalo desde tu especialidad (calidad visual, aplicación comercial, técnica o mejoras sugeridas).`,
        );
      }
    } catch (err) {
      setBoardError(
        err instanceof Error
          ? err.message
          : 'Error al generar el archivo multimedia en la Sala de Juntas.',
      );
    } finally {
      setStudioGenerating(false);
      setStudioStatus('');
    }
  };

  const handleDirectorSupervisionAudit = async () => {
    if (runningRoleId) return;
    if (
      onRequireAuth &&
      !onRequireAuth('ejecutar supervisión del Supervisor PiAgent')
    ) {
      return;
    }
    if (!hasDirectorRole || !activeProject.directorEnabled) {
      handleActivateDirectorSuperRole();
    }

    const availableTitles = roles
      .filter((r) => r.id !== DIRECTOR_GENERAL_ROLE.id)
      .map((r) => r.title)
      .join(', ');

    const directive = [
      'Como Supervisor PiAgent (mano derecha del CEO DiegoM y del Usuario), audita el estado completo de esta Mesa Redonda:',
      '1) Resume lo realizado por cada rol y evalúa la calidad real de las tareas pendientes, en revisión o entregadas.',
      '2) Detecta cuellos de botella, riesgos técnicos o de seguridad y **asigna roles y tareas concretas** al equipo.',
      `   Roles disponibles: ${availableTitles || 'equipo general'}.`,
      '   Para que el sistema cree cada tarea y convoque cada rol automáticamente en el tablero, usa líneas exactas:',
      '   `ROL_ASIGNADO: <Nombre exacto del rol>`',
      '   `TAREA_ASIGNADA: <Título claro de la tarea> | ROL: <Nombre exacto del rol>`',
      '3) Entrega un veredicto ejecutivo consolidado con los entregables listos para el Usuario (con bloques de código descargables si corresponde) y los próximos 3 pasos concretos.',
    ].join('\n');

    await executeRoleSequence(
      [directorRoleObj],
      activeProject.messages,
      directive,
    );
  };

  const handleRunPiAgentCliFlow = async (req: BoardroomCliLaunchRequest) => {
    if (runningRoleId || cliRunningStatus) return;
    if (
      onRequireAuth &&
      !onRequireAuth('ejecutar PiAgentCLI desde la Mesa Redonda')
    ) {
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setBoardError(null);

    if (!hasDirectorRole || !activeProject.directorEnabled) {
      handleActivateDirectorSuperRole();
    }

    const targetProject = activeProject;
    let workingHistory = [...targetProject.messages];
    const pushMsg = (msg: BoardroomMessage) => {
      workingHistory = [...workingHistory, msg];
      const snap = [...workingHistory];
      mutateProject(targetProject.id, (p) => ({
        ...p,
        directorEnabled: true,
        participantRoleIds: p.participantRoleIds.includes(DIRECTOR_GENERAL_ROLE.id)
          ? p.participantRoleIds
          : [DIRECTOR_GENERAL_ROLE.id, ...p.participantRoleIds],
        messages: snap,
      }));
    };

    try {
      setCliRunningStatus('Preparando y analizando espacio de trabajo con PiAgentCLI...');
      setRunningRoleId(DIRECTOR_GENERAL_ROLE.id);
      setRunningLabel('PiAgentCLI escaneando proyecto y archivos...');

      const prepared = await prepareBoardroomCliWorkspace({
        projectName: req.projectName,
        existingWorkspaceId: req.existingWorkspaceId,
        objective: req.objective,
        mode: req.mode,
        uploadedZipBase64: req.uploadedZipBase64,
        uploadedZipName: req.uploadedZipName,
        uploadedFiles: req.uploadedFiles,
      });
      if (prepared.learnedMemories && prepared.learnedMemories.length > 0) {
        onLearnedCliMemories?.(prepared.learnedMemories);
      }

      const stackLabel =
        prepared.stackTags.length > 0
          ? prepared.stackTags.join(', ')
          : 'Proyecto general / por definir';

      const initLines = [
        `### Solicitud de ejecución con **PiAgentCLI v${prepared.cliVersion}**`,
        `- **Proyecto:** ${prepared.projectName} (\`${prepared.workspaceId}\`)`,
        `- **Modo:** ${prepared.mode === 'update' ? 'Leer y actualizar proyecto existente' : 'Implementar desde 0'}`,
        `- **Archivos en workspace:** ${prepared.fileCount} (${formatZipBytes(prepared.rawBytes)} · Stack detectado: ${stackLabel})`,
        req.uploadedFileLabels.length > 0
          ? `- **Adjuntos ingresados:** ${req.uploadedFileLabels.join(', ')}`
          : '',
        `- **Objetivo:** ${req.objective}`,
      ].filter(Boolean);

      pushMsg({
        id: `bmsg_cli_init_${Date.now()}`,
        senderType: 'user',
        senderId: 'user-cli',
        senderName: 'Usuario / PiAgentCLI',
        content: initLines.join('\n'),
        timestamp: Date.now(),
      });

      // Step 1: Supervisor PiAgent analyzes PiAgentCLI scan and assigns the implementing role
      setCliRunningStatus('Supervisor PiAgent evaluando con PiAgentCLI y asignando rol...');
      setRunningRoleId(directorRoleObj.id);
      setRunningLabel(`${directorRoleObj.title} invocando PiAgentCLI y asignando rol...`);
      setStreamingText('');

      const nonDirectorCatalog = roles.filter((r) => r.id !== DIRECTOR_GENERAL_ROLE.id);
      const preferredRoleObj = req.preferredRoleId
        ? nonDirectorCatalog.find((r) => r.id === req.preferredRoleId) || null
        : null;

      const availableTitlesList = nonDirectorCatalog.map((r) => r.title).join(', ');
      const fileTreePreview =
        prepared.fileTree.length > 0
          ? prepared.fileTree.slice(0, 60).join('\n')
          : '(espacio vacío — crear proyecto desde 0)';

      const directorDirective = [
        `[ORDEN EJECUTIVA — LLAMADO A PiAgentCLI v${prepared.cliVersion}]`,
        `El usuario solicita ejecutar el proyecto "${prepared.projectName}" (workspace: \`${prepared.workspaceId}\`, modo: ${prepared.mode}) usando PiAgentCLI.`,
        `Stack detectado: ${stackLabel}. Archivos actuales: ${prepared.fileCount}.`,
        `Árbol actual:\n\`\`\`text\n${fileTreePreview}\n\`\`\``,
        `Objetivo del usuario:\n${req.objective}`,
        preferredRoleObj
          ? `Rol sugerido por el usuario: ${preferredRoleObj.title}.`
          : `Catálogo de roles disponibles: ${availableTitlesList || 'ninguno adicional'}.`,
        '',
        'Instrucciones obligatorias para ti como Supervisor PiAgent:',
        '1. Confirma el llamado a **PiAgentCLI** y resume brevemente el diagnóstico del proyecto/archivos.',
        '2. **Asigna exactamente UN rol encargado de implementar** colocando en una línea propia el formato exacto: `ROL_ASIGNADO: <Nombre exacto del rol>`.',
        '3. Opcionalmente asigna tareas de soporte usando `TAREA_ASIGNADA: <Título> | ROL: <Nombre exacto del rol>`.',
        '4. Define la arquitectura, archivos a crear/actualizar y criterios de validación para que el rol encargado implemente de inmediato.',
      ].join('\n');

      const directorTurn = await onRunRoleTurn({
        role: directorRoleObj,
        messagesPayload: buildRoleMessagesForBoardroom(
          targetProject,
          workingHistory,
          directorRoleObj,
          directorDirective,
        ),
        memoriesPayload: memories.slice(0, 6),
        groupParticipants: nonDirectorCatalog.slice(0, 6).map((r) => r.title),
        signal: controller.signal,
        onDeltaText: (acc) => setStreamingText(acc),
      });

      const assignedRole =
        preferredRoleObj ||
        extractAssignedRoleFromDirectorReply(
          directorTurn.accumulated,
          roles,
          DIRECTOR_GENERAL_ROLE.id,
          participantRoles.find((r) => r.id !== DIRECTOR_GENERAL_ROLE.id) || nonDirectorCatalog[0] || null,
        ) ||
        directorRoleObj;

      pushMsg({
        id: `bmsg_cli_dir_${Date.now()}`,
        senderType: 'director',
        senderId: directorRoleObj.id,
        senderName: directorRoleObj.title,
        content: directorTurn.accumulated,
        modelUsed: directorTurn.modelUsed,
        timestamp: Date.now(),
      });

      // Ensure assigned role is a participant and create a tracked task
      const taskId = `task_cli_${Date.now()}`;
      const cliTask: BoardroomTask = {
        id: taskId,
        title: `[PiAgentCLI] ${prepared.mode === 'update' ? 'Actualizar' : 'Implementar'} ${prepared.projectName}`,
        description: req.objective.slice(0, 300),
        assignedRoleId: assignedRole.id,
        status: 'in_progress',
        updatedAt: Date.now(),
      };

      mutateProject(targetProject.id, (p) => ({
        ...p,
        status: 'active',
        directorEnabled: true,
        participantRoleIds: Array.from(
          new Set([DIRECTOR_GENERAL_ROLE.id, assignedRole.id, ...p.participantRoleIds]),
        ),
        tasks: [cliTask, ...p.tasks],
      }));

      // Step 2: Assigned specialist executes implementation with full workspace context
      setCliRunningStatus(`${assignedRole.title} implementando proyecto para PiAgentCLI...`);
      setRunningRoleId(assignedRole.id);
      setRunningLabel(`${assignedRole.title} implementando archivos del proyecto...`);
      setStreamingText('');

      const implDirective = [
        `[EJECUCIÓN DE IMPLEMENTACIÓN ASIGNADA POR DIRECTOR GENERAL · PiAgentCLI]`,
        `Has sido asignado como rol responsable: **${assignedRole.title}**.`,
        `Proyecto: "${prepared.projectName}" (workspace: \`${prepared.workspaceId}\`, modo: ${prepared.mode === 'update' ? 'LEER Y ACTUALIZAR' : 'DESDE 0'}).`,
        `Objetivo:\n${req.objective}`,
        '',
        `Árbol de archivos del workspace actual:\n\`\`\`text\n${fileTreePreview}\n\`\`\``,
        prepared.sourceExcerpts
          ? `\nCódigo fuente existente leído por PiAgentCLI:\n${prepared.sourceExcerpts}`
          : '',
        '',
        'REGLA CRÍTICA DE EMPAQUETADO AUTOMÁTICO:',
        '- Entrega TODOS los archivos nuevos o actualizados como bloques de código Markdown completos (sin placeholders ni "// ... resto igual").',
        '- Antes de cada bloque indica la ruta exacta así: `**Archivo:** \\`ruta/relativa/archivo.ext\\``.',
        '- PiAgentCLI escribirá automáticamente cada bloque en el workspace, validará sintaxis y habilitará la descarga en `.zip`.',
      ]
        .filter(Boolean)
        .join('\n');

      const implTurn = await onRunRoleTurn({
        role: assignedRole,
        messagesPayload: buildRoleMessagesForBoardroom(
          targetProject,
          workingHistory,
          assignedRole,
          implDirective,
        ),
        memoriesPayload: memories.slice(0, 6),
        groupParticipants: [directorRoleObj.title],
        signal: controller.signal,
        onDeltaText: (acc) => setStreamingText(acc),
      });

      pushMsg({
        id: `bmsg_cli_impl_${Date.now()}`,
        senderType: assignedRole.id === DIRECTOR_GENERAL_ROLE.id ? 'director' : 'role',
        senderId: assignedRole.id,
        senderName: assignedRole.title,
        content: implTurn.accumulated,
        modelUsed: implTurn.modelUsed,
        timestamp: Date.now(),
      });

      // Step 3: Extract generated files & apply to real workspace via PiAgentCLI bridge
      setCliRunningStatus('PiAgentCLI aplicando archivos y validando sintaxis...');
      setRunningLabel('PiAgentCLI guardando y validando archivos...');
      const extractedFiles = extractProjectDeliverablesFromMarkdown(implTurn.accumulated);

      const applied = await applyBoardroomCliFiles({
        workspaceId: prepared.workspaceId,
        projectName: prepared.projectName,
        objective: req.objective,
        assignedRoleTitle: assignedRole.title,
        mode: prepared.mode,
        files: extractedFiles.map((f) => ({ path: f.path, content: f.content })),
      });

      if (applied.learnedMemories && applied.learnedMemories.length > 0) {
        onLearnedCliMemories?.(applied.learnedMemories);
      }

      const issuesCount = applied.validation.issues.length;
      setLatestCliWorkspace({
        workspaceId: applied.workspaceId,
        projectName: applied.projectName,
        assignedRoleTitle: applied.assignedRoleTitle,
        appliedCount: applied.appliedCount,
        totalFiles: applied.totalFiles,
        issuesCount,
      });

      const summaryLines = [
        `### Resultado de automatización · **PiAgentCLI**`,
        `- **Workspace:** \`${applied.workspaceId}\``,
        `- **Rol ejecutor asignado:** ${applied.assignedRoleTitle}`,
        `- **Archivos escritos / actualizados:** ${applied.appliedCount} (${applied.totalFiles} en total en el proyecto)`,
        applied.appliedPaths.length > 0
          ? `- **Rutas aplicadas:** ${applied.appliedPaths.slice(0, 12).map((p) => `\`${p}\``).join(', ')}${applied.appliedPaths.length > 12 ? ` (+${applied.appliedPaths.length - 12} más)` : ''}`
          : `- *No se detectaron bloques de archivo con ruta explícita; revisa el plan generado arriba.*`,
        issuesCount === 0
          ? `- **Validación automática:** Sintaxis JS/JSON correcta (${applied.validation.checkedFiles} archivos verificados).`
          : `- **Validación automática:** ${issuesCount} observación(es) detectada(s) (ej. \`${applied.validation.issues[0].file}\`: ${applied.validation.issues[0].message}).`,
        `- **Receta CLI generada:** \`piagent-cli-task.json\` lista para automatización local. Pulsa **Descargar ZIP CLI** en la barra superior de la sala.`,
      ];

      pushMsg({
        id: `bmsg_cli_done_${Date.now()}`,
        senderType: 'director',
        senderId: DIRECTOR_GENERAL_ROLE.id,
        senderName: 'PiAgentCLI · Director General',
        content: summaryLines.join('\n'),
        timestamp: Date.now(),
      });

      mutateProject(targetProject.id, (p) => ({
        ...p,
        tasks: p.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'delivered',
                reviewedByDirector: issuesCount === 0,
                deliverable: `${applied.appliedCount} archivo(s) aplicados · ${applied.totalFiles} total`,
                updatedAt: Date.now(),
              }
            : t,
        ),
      }));

      emitPushNotification({
        kind: 'cli',
        severity: issuesCount > 0 ? 'warning' : 'success',
        title: 'PiAgentCLI completó la ejecución',
        body: `${applied.projectName}: ${applied.appliedCount} archivo(s) aplicados por ${applied.assignedRoleTitle}${issuesCount > 0 ? ` · ${issuesCount} observación(es)` : ''}.`,
        targetView: 'boardroom',
        actionLabel: 'Abrir Mesa Redonda',
        eventKey: `boardroom-cli-done-${applied.workspaceId}`,
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo completar la ejecución automatizada con PiAgentCLI.';
        setBoardError(msg);
        emitPushNotification({
          kind: 'cli',
          severity: 'error',
          title: 'Error en PiAgentCLI',
          body: msg,
          targetView: 'boardroom',
          eventKey: `boardroom-cli-err-${req.projectName}`,
        });
      }
    } finally {
      setCliRunningStatus(null);
      setRunningRoleId(null);
      setStreamingText('');
      setRunningLabel('');
      abortRef.current = null;
    }
  };

  const deliveredCount = activeProject.tasks.filter(
    (t) => t.status === 'delivered',
  ).length;

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 sm:p-5 lg:p-6 dark:bg-slate-950">
      <div className="w-full space-y-5">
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
              Chat multimodal completo con imágenes, fotos, creación de imagen/video, investigación en Internet, descarga de código y voces naturales independientes por agente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleActivateDirectorSuperRole}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                hasDirectorRole && activeProject.directorEnabled
                  ? 'border-blue-600/40 bg-blue-50 text-blue-800 dark:border-cyan-400/50 dark:bg-cyan-950/40 dark:text-cyan-200'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
              }`}
            >
              <Crown className="h-3.5 w-3.5 text-amber-500" />
              <span>
                {hasDirectorRole && activeProject.directorEnabled
                  ? 'Supervisor PiAgent activo'
                  : 'Crear Super Rol: Supervisor PiAgent'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setBoardToolDrawer('camera')}
              title="Cámara visual autónoma para el equipo y Supervisor PiAgent"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300/80 bg-cyan-50 px-2.5 py-1.5 text-xs font-semibold text-cyan-900 hover:bg-cyan-100 dark:border-cyan-500/40 dark:bg-cyan-950/40 dark:text-cyan-200 dark:hover:bg-cyan-900/60 whitespace-nowrap shrink-0 transition-colors"
            >
              <Camera className="h-3.5 w-3.5 text-cyan-700 dark:text-cyan-300" />
              <span>Cámara</span>
            </button>

            <button
              type="button"
              onClick={() => setBoardToolDrawer('github')}
              title="Clonar, auditar seguridad, reparar y reestructurar repositorios GitHub"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <GitBranch className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>GitHub</span>
            </button>

            <button
              type="button"
              onClick={() => setBoardToolDrawer('cli-desktop')}
              title="Ejecutar comandos seguros de escritorio con PiAgentCLI y memoria compartida"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <Terminal className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Terminal CLI</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (
                  onRequireAuth &&
                  !onRequireAuth('ejecutar PiAgentCLI desde Mesa Redonda')
                ) {
                  return;
                }
                setCliModalOpen(true);
              }}
              disabled={Boolean(runningRoleId || cliRunningStatus)}
              title="El Supervisor PiAgent convoca a PiAgentCLI para crear o actualizar proyectos (desde 0, ZIP completo o archivos de cualquier formato)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-600 dark:border-cyan-400/50 dark:hover:bg-cyan-500 whitespace-nowrap shrink-0 transition-colors"
            >
              {cliRunningStatus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Terminal className="h-3.5 w-3.5 text-cyan-300 dark:text-white" />
              )}
              <span>Ejecutar con PiAgentCLI</span>
            </button>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900 max-w-full">
              <select
                aria-label="Alcance de exportación de Sala de Juntas"
                value={exportScope}
                onChange={(e) =>
                  setExportScope(e.target.value as 'active' | 'all')
                }
                className="rounded px-2 py-1 text-[11px] font-medium bg-transparent text-slate-700 focus:outline-none dark:text-slate-200"
              >
                <option value="active" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                  Proyecto activo
                </option>
                <option value="all" className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                  Todos ({effectiveProjects.length})
                </option>
              </select>
              <button
                type="button"
                onClick={() => {
                  downloadBoardroomMarkdown({
                    projects: effectiveProjects,
                    activeProject,
                    roles,
                    scope: exportScope,
                  });
                  setExportedFormat('md');
                  window.setTimeout(() => setExportedFormat(null), 2000);
                }}
                title="Exportar proyectos, tareas, resumen ejecutivo y acta completa en Markdown (.md)"
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {exportedFormat === 'md' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
                )}
                <span>{exportedFormat === 'md' ? 'MD listo' : 'Exportar .MD'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadBoardroomJson({
                    projects: effectiveProjects,
                    activeProject,
                    roles,
                    scope: exportScope,
                  });
                  setExportedFormat('json');
                  window.setTimeout(() => setExportedFormat(null), 2000);
                }}
                title="Exportar proyectos, resúmenes ejecutivos, tareas y actas en formato JSON (.json)"
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {exportedFormat === 'json' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span>{exportedFormat === 'json' ? 'JSON listo' : 'Exportar .JSON'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const mdContent = buildBoardroomMarkdown({
                    projects: effectiveProjects,
                    activeProject,
                    roles,
                    scope: exportScope,
                  });
                  void downloadMarkdownDeliverablePdf({
                    title:
                      exportScope === 'all'
                        ? `Sala de Juntas · Consolidado (${effectiveProjects.length} proyectos)`
                        : `Sala de Juntas · ${activeProject.name}`,
                    subtitle: `${activeProject.tasks.length} tareas · ${activeProject.messages.length} intervenciones`,
                    authorRole: 'Mesa Redonda - Sala de Juntas',
                    content: mdContent,
                  }).then(() => {
                    setExportedFormat('pdf');
                    window.setTimeout(() => setExportedFormat(null), 2000);
                  });
                }}
                title="Generar y descargar resumen ejecutivo, tareas y acta completa de Sala de Juntas en PDF"
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {exportedFormat === 'pdf' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                )}
                <span>{exportedFormat === 'pdf' ? 'PDF listo' : 'Exportar .PDF'}</span>
              </button>
              <button
                type="button"
                onClick={() => boardroomImportInputRef.current?.click()}
                title="Importar proyectos y actas de Mesa Redonda desde archivos .JSON o .MD"
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5 text-fuchsia-600 dark:text-fuchsia-400" />
                <span>{importNotice ? 'Importado' : 'Importar .JSON/.MD'}</span>
              </button>
              <input
                ref={boardroomImportInputRef}
                type="file"
                accept=".json,.md,.markdown,application/json,text/markdown,text/plain"
                onChange={handleImportBoardroomFile}
                className="hidden"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowNewProject((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuevo proyecto</span>
            </button>
          </div>
        </div>
        {importNotice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            {importNotice}
          </div>
        )}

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
          <div className="space-y-4 lg:col-span-4 min-w-0">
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

              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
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
                          <span
                            className={`rounded border px-1.5 py-0 text-[9px] font-medium ${meta.badgeClass}`}
                          >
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

              <div className="space-y-1 max-h-52 overflow-y-auto pr-0.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                {roles.map((r) => {
                  const checked = activeProject.participantRoleIds.includes(r.id);
                  const isDirector = r.id === DIRECTOR_GENERAL_ROLE.id;
                  const rt = getRoleVisualTheme(r);
                  const voiceProf = resolveRoleVoiceProfile(r);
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
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[9px] text-slate-400">
                          {voiceProf.geminiVoice}
                        </span>
                        {isDirector && (
                          <Crown className="h-3.5 w-3.5 text-amber-500" />
                        )}
                      </div>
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

              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {activeProject.tasks.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Asigna trabajos por rol para que el Supervisor PiAgent supervise su cumplimiento y entrega.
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

          {/* Right Main Column: Full-Featured Roundtable Chat & Director Supervision */}
          <div className="space-y-4 lg:col-span-8 min-w-0 flex flex-col">
            <section
              onDragOver={(e) => {
                e.preventDefault();
                if (!isDraggingFiles) setIsDraggingFiles(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setIsDraggingFiles(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFiles(false);
                if (e.dataTransfer?.files?.length) {
                  void handleFilesAdded(e.dataTransfer.files);
                }
              }}
              className={`pi-neon-card rounded-xl p-3 sm:p-5 flex flex-col min-h-[420px] sm:min-h-[540px] lg:min-h-[620px] transition-colors ${
                isDraggingFiles ? 'ring-2 ring-cyan-500' : ''
              }`}
            >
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

                <div className="flex flex-wrap items-center gap-2">
                  {latestCliWorkspace && (
                    <button
                      type="button"
                      onClick={() =>
                        void downloadBoardroomCliWorkspaceZip(
                          latestCliWorkspace.workspaceId,
                        ).catch((err) =>
                          setBoardError(
                            err instanceof Error
                              ? err.message
                              : 'No se pudo descargar el ZIP del proyecto CLI.',
                          ),
                        )
                      }
                      title={`Descargar ${latestCliWorkspace.projectName} (${latestCliWorkspace.totalFiles} archivos)`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-600/50 dark:bg-emerald-950/40 dark:text-emerald-200"
                    >
                      <FileArchive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Descargar ZIP CLI ({latestCliWorkspace.totalFiles})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={Boolean(runningRoleId || cliRunningStatus)}
                    onClick={() => {
                      if (
                        onRequireAuth &&
                        !onRequireAuth('ejecutar PiAgentCLI desde Mesa Redonda')
                      ) {
                        return;
                      }
                      setCliModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-900 hover:bg-cyan-100 disabled:opacity-50 dark:border-cyan-500/40 dark:bg-cyan-950/40 dark:text-cyan-200"
                  >
                    <Terminal className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                    <span>PiAgentCLI</span>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(runningRoleId)}
                    onClick={() => void handleDirectorSupervisionAudit()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-50/80 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Supervisar y asignar (Supervisor PiAgent)</span>
                  </button>
                </div>
              </div>

              {cliRunningStatus && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs font-medium text-cyan-900 dark:border-cyan-700/60 dark:bg-cyan-950/40 dark:text-cyan-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-cyan-600 dark:text-cyan-400" />
                  <span>{cliRunningStatus}</span>
                </div>
              )}

              {/* Roundtable Feed */}
              <div className="flex-1 overflow-y-auto py-4 space-y-3.5 max-h-[520px] pr-1">
                {activeProject.messages.length === 0 && !runningRoleId ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
                    <MessageSquare className="mx-auto h-7 w-7 text-slate-400" />
                    <h3 className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                      Sala de Juntas lista para sesionar
                    </h3>
                    <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500 dark:text-slate-400">
                      Envía mensajes, arrastra fotos o documentos, genera imágenes o videos, investiga en Internet y escucha a cada agente con su propia voz natural. Todo código generado incluye botones de Copiar y Descargar.
                    </p>
                  </div>
                ) : (
                  activeProject.messages.map((m) => {
                    const isUser = m.senderType === 'user';
                    const isDirector = m.senderType === 'director';
                    const roleObj = roles.find((r) => r.id === m.senderId) || null;
                    const voiceProfile = resolveRoleVoiceProfile(
                      roleObj,
                      m.senderName,
                    );
                    const isCurrentlySpeaking =
                      isSpeaking && speakingMessageId === m.id;
                    const segments = parseMessageSegments(m.content || '', {
                      isStreaming: false,
                    });

                    return (
                      <article
                        key={m.id}
                        className={`rounded-xl border p-3.5 ${
                          isUser
                            ? 'ml-auto max-w-[92%] border-blue-200 bg-blue-50/75 dark:border-blue-900/60 dark:bg-blue-950/35'
                            : isDirector
                              ? 'max-w-[98%] border-amber-300/80 bg-amber-50/70 dark:border-amber-700/60 dark:bg-amber-950/25'
                              : 'max-w-[96%] border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/80'
                        }`}
                      >
                        <header className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                            {isDirector && (
                              <Crown className="h-3.5 w-3.5 text-amber-500" />
                            )}
                            <span>{m.senderName}</span>
                            {!isUser && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-500 dark:bg-slate-800 dark:text-cyan-300">
                                Voz {voiceProfile.geminiVoice}
                              </span>
                            )}
                          </span>
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {m.modelUsed ? `${m.modelUsed} · ` : ''}
                            {new Date(m.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </header>

                        {/* Multimodal Attachments Strip */}
                        {m.attachments && m.attachments.length > 0 && (
                          <div className="mb-2.5 flex flex-wrap gap-2">
                            {m.attachments.map((att) => {
                              const imgSrc =
                                att.kind === 'image'
                                  ? att.previewDataUrl ||
                                    (att.base64Data
                                      ? `data:${att.mimeType};base64,${att.base64Data}`
                                      : undefined)
                                  : undefined;
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setPreviewAttachment(att)}
                                  className="group/att flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-left text-xs text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                                >
                                  {imgSrc ? (
                                    <img
                                      src={imgSrc}
                                      alt={att.name}
                                      className="h-12 w-12 rounded-md object-cover shrink-0"
                                    />
                                  ) : att.kind === 'csv' ? (
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-500">
                                      <FileSpreadsheet className="h-4 w-4" />
                                    </span>
                                  ) : att.kind === 'zip' ? (
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-violet-500">
                                      <FileArchive className="h-4 w-4" />
                                    </span>
                                  ) : (
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-500">
                                      <FileText className="h-4 w-4" />
                                    </span>
                                  )}
                                  <div className="min-w-0 max-w-[160px]">
                                    <p className="truncate font-medium">{att.name}</p>
                                    <p className="truncate text-[10px] opacity-75">
                                      {att.kind.toUpperCase()}
                                    </p>
                                  </div>
                                  <Eye className="h-3.5 w-3.5 opacity-60 group-hover/att:opacity-100" />
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Generated Media Cards (Images, Stickers, GIFs, Videos) */}
                        {m.generatedMedia && m.generatedMedia.length > 0 && (
                          <div className="mb-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {m.generatedMedia.map((gm) => (
                              <div
                                key={gm.id}
                                className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950/90 dark:border-slate-700"
                              >
                                {gm.kind === 'video' ? (
                                  <video
                                    src={gm.dataUrl}
                                    controls
                                    loop
                                    playsInline
                                    className="max-h-64 w-full bg-black object-contain"
                                  />
                                ) : (
                                  <img
                                    src={gm.dataUrl}
                                    alt={gm.title}
                                    className="max-h-64 w-full object-contain bg-slate-900"
                                  />
                                )}
                                <div className="flex items-center justify-between gap-2 bg-slate-900 px-2.5 py-1.5 text-[10px] text-slate-200">
                                  <span className="truncate">
                                    {gm.kind.toUpperCase()} · {gm.engineLabel}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      downloadAsset(
                                        gm.dataUrl,
                                        `piagent-${gm.kind}-${gm.id}.${
                                          gm.mimeType.includes('mp4')
                                            ? 'mp4'
                                            : gm.mimeType.includes('webm')
                                              ? 'webm'
                                              : gm.mimeType.includes('gif')
                                                ? 'gif'
                                                : 'png'
                                        }`,
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-cyan-300 hover:bg-slate-700 shrink-0"
                                  >
                                    <Download className="h-3 w-3" />
                                    <span>Descargar</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Web Research Sources */}
                        {m.webSources && m.webSources.length > 0 && (
                          <div className="mb-2.5 space-y-1.5 rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-2.5">
                            <p className="flex items-center gap-1.5 text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                              <Globe className="h-3 w-3" />
                              <span>Fuentes web verificadas ({m.webSources.length})</span>
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {m.webSources
                                .filter((src) => /^https?:\/\//i.test(src.url || ''))
                                .map((src, idx) => (
                                  <a
                                    key={`${src.url}-${idx}`}
                                    href={src.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-start justify-between gap-2 rounded border border-slate-200/80 bg-white/80 p-1.5 text-[10px] hover:border-cyan-500 dark:border-slate-800 dark:bg-slate-900/90"
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                        {src.title}
                                      </p>
                                      <p className="line-clamp-2 text-[9px] text-slate-500 dark:text-slate-400">
                                        {src.snippet}
                                      </p>
                                    </div>
                                    <ExternalLink className="h-3 w-3 shrink-0 text-cyan-500" />
                                  </a>
                                ))}
                            </div>
                          </div>
                        )}

                        {/* Rendered Markdown + CodeBlockCard (Copy & Download built in) */}
                        <div className="space-y-2.5 text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                          {segments.map((seg, segIdx) =>
                            seg.type === 'code' ? (
                              <CodeBlockCard
                                key={`${m.id}-code-${segIdx}`}
                                code={seg.code}
                                displayLanguage={seg.displayLanguage}
                                filename={seg.filename}
                                isStreamingOpen={seg.isStreamingOpen}
                                theme={theme || config.theme}
                              />
                            ) : (
                              <div key={`${m.id}-md-${segIdx}`}>
                                {renderProseMarkdown(seg.content)}
                              </div>
                            ),
                          )}
                        </div>

                        {/* Message Action Bar: Copy / Speak / Remember / PDF / ZIP */}
                        {m.content && (() => {
                          const deliverableFiles = extractProjectDeliverablesFromMarkdown(
                            m.content,
                          );
                          const latestProjectZip = (() => {
                            for (let i = activeProject.messages.length - 1; i >= 0; i--) {
                              const found = activeProject.messages[i].attachments?.find(
                                (a) => a.kind === 'zip',
                              );
                              if (found) return found;
                            }
                            return undefined;
                          })();

                          return (
                            <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-slate-200/60 pt-2 text-[11px] text-slate-500 dark:border-slate-800/70 dark:text-slate-400">
                              <button
                                type="button"
                                onClick={() => void handleCopyMessage(m.id, m.content)}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                              >
                                {copiedMsgId === m.id ? (
                                  <Check className="h-3 w-3 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                <span>
                                  {copiedMsgId === m.id ? 'Copiado' : 'Copiar'}
                                </span>
                              </button>

                              {onSpeakMessage && (
                                <button
                                  type="button"
                                  title={`Escuchar con voz natural ${voiceProfile.label}`}
                                  onClick={() =>
                                    isCurrentlySpeaking
                                      ? onStopSpeaking?.()
                                      : onSpeakMessage(m.content, m.id, {
                                          role: roleObj,
                                          speakerName: m.senderName,
                                        })
                                  }
                                  className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                                >
                                  {isCurrentlySpeaking ? (
                                    <VolumeX className="h-3 w-3 text-amber-500" />
                                  ) : (
                                    <Volume2 className="h-3 w-3" />
                                  )}
                                  <span>
                                    {isCurrentlySpeaking
                                      ? 'Detener'
                                      : `Escuchar (${voiceProfile.geminiVoice})`}
                                  </span>
                                  {isCurrentlySpeaking && audioLevels.length > 0 && (
                                    <VoiceWaveform
                                      levels={audioLevels}
                                      mode="speaking"
                                      compact
                                    />
                                  )}
                                </button>
                              )}

                              {onSaveMemory && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveMem(
                                      m.id,
                                      `[${activeProject.name} · ${m.senderName}] ${m.content.slice(0, 170)}`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                                >
                                  {savedMemId === m.id ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <BookmarkPlus className="h-3 w-3" />
                                  )}
                                  <span>
                                    {savedMemId === m.id ? 'Recordado' : 'Recordar'}
                                  </span>
                                </button>
                              )}

                              {!isUser && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void downloadMarkdownDeliverablePdf({
                                      title: `${activeProject.name} · ${m.senderName}`,
                                      subtitle: m.modelUsed ? `Modelo: ${m.modelUsed}` : undefined,
                                      authorRole: m.senderName,
                                      content: m.content,
                                      timestamp: m.timestamp,
                                    }).then(() => {
                                      setPdfMsgExportedId(m.id);
                                      window.setTimeout(
                                        () =>
                                          setPdfMsgExportedId((prev) =>
                                            prev === m.id ? null : prev,
                                          ),
                                        2200,
                                      );
                                    });
                                  }}
                                  title="Descargar esta entrega o documentación directamente en PDF"
                                  className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 dark:text-cyan-400 dark:hover:text-cyan-300 transition-colors"
                                >
                                  {pdfMsgExportedId === m.id ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Download className="h-3 w-3" />
                                  )}
                                  <span>
                                    {pdfMsgExportedId === m.id ? 'PDF listo' : 'Descargar PDF'}
                                  </span>
                                </button>
                              )}

                              {!isUser && deliverableFiles.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void buildAndDownloadProjectZip({
                                      files: deliverableFiles,
                                      baseZipAttachment: latestProjectZip,
                                      projectName: activeProject.name,
                                      includeDocumentationPdf: {
                                        title: `${activeProject.name} · Documentación de Entrega`,
                                        authorRole: m.senderName,
                                        markdownContent: m.content,
                                      },
                                    }).then((res) => {
                                      const label = res.mergedWithBase
                                        ? `ZIP actualizado (${res.updatedCount} act · ${res.addedCount} nuevos)`
                                        : `ZIP listo (${res.fileCount} arch)`;
                                      setZipMsgStatus({ msgId: m.id, label });
                                      window.setTimeout(
                                        () =>
                                          setZipMsgStatus((prev) =>
                                            prev?.msgId === m.id ? null : prev,
                                          ),
                                        3000,
                                      );
                                    });
                                  }}
                                  title="Empaquetar archivos de código y DOCUMENTACION_PIAGENT.pdf en .zip"
                                  className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-medium text-violet-700 hover:bg-violet-500/20 dark:text-violet-300 transition-colors"
                                >
                                  {zipMsgStatus?.msgId === m.id ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <FileArchive className="h-3 w-3" />
                                  )}
                                  <span>
                                    {zipMsgStatus?.msgId === m.id
                                      ? zipMsgStatus.label
                                      : latestProjectZip
                                        ? `Proyecto actualizado .zip (${deliverableFiles.length})`
                                        : `Entregable .zip + PDF (${deliverableFiles.length})`}
                                  </span>
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </article>
                    );
                  })
                )}

                {runningRoleId && (
                  <div className="rounded-xl border border-blue-300 bg-blue-50/60 p-3.5 dark:border-cyan-500/40 dark:bg-cyan-950/25">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-blue-800 dark:text-cyan-300 mb-2">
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
                    <div className="space-y-2 text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                      {streamingText ? (
                        parseMessageSegments(streamingText, {
                          isStreaming: true,
                        }).map((seg, i) =>
                          seg.type === 'code' ? (
                            <CodeBlockCard
                              key={`stream-code-${i}`}
                              code={seg.code}
                              displayLanguage={seg.displayLanguage}
                              filename={seg.filename}
                              isStreamingOpen={seg.isStreamingOpen}
                              theme={theme || config.theme}
                            />
                          ) : (
                            <div key={`stream-md-${i}`}>
                              {renderProseMarkdown(seg.content)}
                            </div>
                          ),
                        )
                      ) : (
                        <p className="text-slate-500 dark:text-slate-400">
                          Analizando contexto de la junta...
                        </p>
                      )}
                    </div>
                  </div>
                )}
                <div ref={chatFeedEndRef} />
              </div>

              {(boardError || voiceError || attachmentError) && (
                <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                  {boardError || voiceError || attachmentError}
                </p>
              )}

              {/* Live Dictation / Playback Waveform Strips */}
              {(isListening || isTranscribingFallback || interimTranscript) && (
                <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-cyan-500/40 bg-cyan-950/20 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-3">
                    <VoiceWaveform
                      levels={audioLevels}
                      mode={isTranscribingFallback ? 'transcribing' : 'listening'}
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-white">
                        {isTranscribingFallback
                          ? 'Transcribiendo audio con Pi...'
                          : 'Escuchando dictado para Sala de Juntas'}
                      </p>
                      {interimTranscript && (
                        <p className="truncate italic text-cyan-600 dark:text-cyan-300">
                          “{interimTranscript}”
                        </p>
                      )}
                    </div>
                  </div>
                  {isListening && onToggleListening && (
                    <button
                      type="button"
                      onClick={onToggleListening}
                      className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                    >
                      Detener
                    </button>
                  )}
                </div>
              )}

              {isSpeaking && !isListening && (
                <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-950/20 px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-2.5">
                    <VoiceWaveform levels={audioLevels} mode="speaking" />
                    <span className="font-medium text-slate-900 dark:text-white">
                      Agente hablando en voz natural...
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onStopSpeaking}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <VolumeX className="h-3 w-3 text-amber-500" />
                    <span>Silenciar</span>
                  </button>
                </div>
              )}

              {/* Inline Studio Drawer (Image, Sticker, GIF, Video right inside Sala de Juntas) */}
              {studioOpen && (
                <form
                  onSubmit={(e) => void handleGenerateInlineMedia(e)}
                  className="mt-3 rounded-xl border border-cyan-500/40 bg-slate-900/80 p-3.5 text-slate-100 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Sparkles className="h-4 w-4 text-cyan-400" />
                      <span>Estudio Multimedia en Sala de Juntas</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {onOpenMediaStudio && (
                        <button
                          type="button"
                          onClick={onOpenMediaStudio}
                          className="text-[11px] text-cyan-300 hover:underline"
                        >
                          Abrir Estudio completo
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setStudioOpen(false)}
                        className="rounded p-0.5 text-slate-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'image', label: 'Imagen', icon: ImageIcon },
                        { id: 'sticker', label: 'Sticker', icon: Sticker },
                        { id: 'gif', label: 'GIF', icon: Film },
                        { id: 'video', label: 'Video MP4', icon: Video },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = mediaKind === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectMediaKind(item.id)}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-cyan-600 text-white'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      aria-label="Motor multimedia de Sala de Juntas"
                      value={studioEngine}
                      onChange={(e) =>
                        setStudioEngine(e.target.value as QuickStudioEngineId)
                      }
                      className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      {QUICK_STUDIO_ENGINES.map((eng) => {
                        const disabledForKind =
                          mediaKind === 'video' && !eng.supportsVideo;
                        return (
                          <option
                            key={eng.id}
                            value={eng.id}
                            disabled={disabledForKind}
                          >
                            {eng.label}
                            {disabledForKind ? ' (Solo imagen)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <select
                      aria-label="Proporción"
                      value={studioAspect}
                      onChange={(e) => setStudioAspect(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      <option value="1:1">1:1 Cuadrado</option>
                      <option value="16:9">16:9 Panorámico</option>
                      <option value="9:16">9:16 Vertical</option>
                    </select>
                  </div>

                  {(studioEngine === 'frameo' || studioEngine === 'openai-media') && (
                    <input
                      type="text"
                      value={studioCustomModel}
                      onChange={(e) => setStudioCustomModel(e.target.value)}
                      placeholder={
                        studioEngine === 'frameo'
                          ? 'ID exacto del modelo Frameo...'
                          : 'Modelo (ej. gpt-image-1 o sora-2)...'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                    />
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={studioPrompt}
                      onChange={(e) => setStudioPrompt(e.target.value)}
                      placeholder={
                        mediaKind === 'video'
                          ? 'Describe la escena en movimiento para generar el video...'
                          : 'Describe la imagen, foto o diseño que quieres crear en la junta...'
                      }
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={studioGenerating || !studioPrompt.trim()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-40 shrink-0"
                    >
                      {studioGenerating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {studioGenerating
                          ? studioStatus || 'Generando...'
                          : `Crear ${mediaKind}`}
                      </span>
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={studioDiscussWithTeam}
                      onChange={(e) => setStudioDiscussWithTeam(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 text-cyan-500"
                    />
                    <span>
                      Al finalizar, pedir a los roles de la Sala que analicen el resultado
                    </span>
                  </label>
                </form>
              )}

              {/* Inline Internet Research Drawer */}
              {webDrawerOpen && (
                <form
                  onSubmit={(e) => void handleRunInlineWebResearch(e)}
                  className="mt-3 rounded-xl border border-blue-500/40 bg-slate-900/80 p-3.5 text-slate-100 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      <Globe className="h-4 w-4 text-cyan-400" />
                      <span>Investigar en Internet / Leer URL en directo</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {onOpenWebAgentModal && (
                        <button
                          type="button"
                          onClick={onOpenWebAgentModal}
                          className="text-[11px] text-cyan-300 hover:underline"
                        >
                          Web &amp; Integrar avanzado
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setWebDrawerOpen(false)}
                        className="rounded p-0.5 text-slate-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={webQueryInput}
                      onChange={(e) => setWebQueryInput(e.target.value)}
                      placeholder="Escribe un tema a investigar o pega una URL https://..."
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={webSearching || !webQueryInput.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                    >
                      {webSearching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      <span>{webSearching ? 'Buscando...' : 'Investigar'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Full Multimodal Composer */}
              <form
                onSubmit={(e) => void handleSendToBoardroom(e)}
                className="mt-3 border-t border-slate-200 pt-3 space-y-2.5 dark:border-slate-800"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,image/gif,.pdf,application/pdf,.zip,application/zip,application/x-zip-compressed,.txt,.md,.log,.json,.yaml,.yml,.csv,.tsv,text/plain,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleFilesAdded(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {pendingAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(att)}
                          className="flex items-center gap-1.5 text-left hover:opacity-80"
                        >
                          {att.kind === 'image' && att.previewDataUrl ? (
                            <img
                              src={att.previewDataUrl}
                              alt={att.name}
                              className="h-7 w-7 rounded object-cover shrink-0"
                            />
                          ) : att.kind === 'csv' ? (
                            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" />
                          ) : att.kind === 'zip' ? (
                            <FileArchive className="h-3.5 w-3.5 text-violet-500" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-amber-500" />
                          )}
                          <span className="max-w-[140px] truncate text-[11px] font-medium">
                            {att.name}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Quitar ${att.name}`}
                          onClick={() =>
                            setPendingAttachments((prev) =>
                              prev.filter((i) => i.id !== att.id),
                            )
                          }
                          className="rounded p-0.5 text-slate-400 hover:text-rose-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="boardroom-target-select"
                      className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
                    >
                      Dirigir a:
                    </label>
                    <select
                      id="boardroom-target-select"
                      value={targetRoleFilter}
                      onChange={(e) => setTargetRoleFilter(e.target.value)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <option value="all">
                        Todos los roles ({participantRoles.length})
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
                          'Continúen el debate respondiendo a lo planteado por sus colegas y afinen el plan de acción o código descargable pendiente.',
                        )
                      }
                      className="text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-40 dark:text-cyan-400"
                    >
                      + Nueva ronda de debate entre roles
                    </button>
                  )}
                </div>

                <div className="relative rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-950">
                  {showAtMenu && (
                    <div
                      role="listbox"
                      aria-label="Conectores MCP en Sala de Juntas"
                      className="pi-neon-card absolute bottom-full left-0 right-0 z-30 mb-2 max-h-56 overflow-y-auto rounded-xl p-1.5 shadow-2xl"
                    >
                      <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        <span>Invocar conector MCP con @</span>
                        <span>Tab / Enter para insertar</span>
                      </div>
                      {atCandidates.length === 0 ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-600 dark:text-slate-300">
                          <span>
                            {savedMcpServers.length === 0
                              ? 'No hay servidores MCP registrados todavía.'
                              : 'Ningún servidor MCP coincide con esa mención.'}
                          </span>
                          {onOpenMediaStudio && (
                            <button
                              type="button"
                              onClick={() => {
                                setAtDismissedKey(
                                  activeAtToken ? `${activeAtToken.startIndex}:${activeAtToken.query}` : null,
                                );
                                onOpenMediaStudio();
                              }}
                              className="rounded-md bg-cyan-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-cyan-500 shrink-0"
                            >
                              Ir a Estudio → MCP
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {atCandidates.map((cand, idx) => {
                            const selected = idx === Math.min(atSelectedIndex, atCandidates.length - 1);
                            const isOnline = cand.server.lastStatus === 'active';
                            return (
                              <button
                                key={cand.server.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  insertBoardMcpAlias(cand.alias);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  selected
                                    ? 'bg-cyan-500/15 text-slate-900 dark:bg-cyan-500/20 dark:text-white'
                                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`h-2 w-2 rounded-full shrink-0 ${
                                      isOnline
                                        ? 'bg-emerald-500'
                                        : cand.server.lastStatus === 'inactive'
                                          ? 'bg-rose-500'
                                          : 'bg-slate-400'
                                    }`}
                                  />
                                  <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300 shrink-0">
                                    @{cand.alias}
                                  </span>
                                  <span className="truncate text-slate-600 dark:text-slate-300">
                                    {cand.server.name}
                                  </span>
                                </div>
                                <span className="shrink-0 font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {typeof cand.server.lastLatencyMs === 'number'
                                    ? `${cand.server.lastLatencyMs} ms`
                                    : cand.server.transport}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <textarea
                    ref={chatTextareaRef}
                    rows={2}
                    value={
                      isBoardVoicePreview
                        ? chatInput.trim()
                          ? `${chatInput.trim()} ${interimTranscript.trim()}`
                          : interimTranscript.trim()
                        : chatInput
                    }
                    onChange={(e) => {
                      setChatInput(e.target.value);
                      setAtCursorPos(e.target.selectionStart ?? e.target.value.length);
                      setAtDismissedKey(null);
                      setAtSelectedIndex(0);
                    }}
                    onClick={(e) => {
                      setAtCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                    }}
                    onKeyUp={(e) => {
                      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Escape') {
                        setAtCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                      }
                    }}
                    onPaste={(e) => {
                      if (e.clipboardData?.files?.length) {
                        const pasted = Array.from(e.clipboardData.files);
                        if (pasted.length > 0) {
                          e.preventDefault();
                          void handleFilesAdded(pasted);
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      if (showAtMenu && atCandidates.length > 0) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setAtSelectedIndex((prev) => (prev + 1) % atCandidates.length);
                          return;
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setAtSelectedIndex(
                            (prev) => (prev - 1 + atCandidates.length) % atCandidates.length,
                          );
                          return;
                        }
                        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                          e.preventDefault();
                          const chosen =
                            atCandidates[Math.min(atSelectedIndex, atCandidates.length - 1)];
                          if (chosen) insertBoardMcpAlias(chosen.alias);
                          return;
                        }
                      }
                      if (showAtMenu && e.key === 'Escape') {
                        e.preventDefault();
                        setAtDismissedKey(
                          activeAtToken ? `${activeAtToken.startIndex}:${activeAtToken.query}` : null,
                        );
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendToBoardroom(e);
                      }
                    }}
                    placeholder={
                      isDraggingFiles
                        ? 'Suelta aquí fotos, imágenes, PDF, proyectos .ZIP, TXT o CSV para la junta...'
                        : 'Escribe, pega fotos/imágenes, adjunta proyectos .ZIP, menciona un MCP con @ o dicta por voz...'
                    }
                    className="w-full resize-none bg-transparent px-2 py-1 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                  />

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5 dark:border-slate-800/70">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <ComposerActionsSelector
                        disabled={Boolean(runningRoleId)}
                        onTriggerMcp={triggerBoardAtHelper}
                        onAttachFile={() => fileInputRef.current?.click()}
                        onOpenStudio={() => {
                          setStudioOpen((v) => !v);
                          setWebDrawerOpen(false);
                        }}
                        studioLabel="Estudio"
                        studioSubtitle="Crear imagen / video en la Mesa Redonda"
                        onOpenWebIntegrate={onOpenWebAgentModal}
                        extraWebSearch={{
                          onToggleDrawer: () => {
                            setWebDrawerOpen((v) => !v);
                            setStudioOpen(false);
                          },
                          autoWebResearch,
                          onToggleAutoWeb: () => setAutoWebResearch((v) => !v),
                        }}
                      />

                      {onUpdateConfig && (
                        <ComposerModelSelector
                          config={config}
                          disabled={Boolean(runningRoleId)}
                          onUpdateConfig={onUpdateConfig}
                        />
                      )}

                      {onUpdateConfig && (
                        <ComposerLanguageSelect
                          value={config.voiceLanguage}
                          onChange={(next) => onUpdateConfig({ voiceLanguage: next })}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onToggleListening && (
                        <button
                          type="button"
                          onClick={onToggleListening}
                          className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border px-3 sm:px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 touch-manipulation ${
                            isListening
                              ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
                              : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isListening ? (
                            <MicOff className="h-3.5 w-3.5" />
                          ) : (
                            <Mic className="h-3.5 w-3.5" />
                          )}
                          <span>{isListening ? 'Detener' : 'Voz'}</span>
                        </button>
                      )}

                      <button
                        type="submit"
                        disabled={
                          (!chatInput.trim() && pendingAttachments.length === 0) ||
                          Boolean(runningRoleId)
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Enviar</span>
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            </section>
          </div>
        </div>
      </div>

      {previewAttachment && (
        <AttachmentPreviewModal
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      )}

      {boardToolDrawer && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs"
          onClick={() => setBoardToolDrawer(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-950"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {(['camera', 'github', 'cli-desktop'] as const).map((tab) => {
                  const active = boardToolDrawer === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setBoardToolDrawer(tab)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-cyan-600'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab === 'camera' && <Camera className="h-3.5 w-3.5" />}
                      {tab === 'github' && <GitBranch className="h-3.5 w-3.5" />}
                      {tab === 'cli-desktop' && <Terminal className="h-3.5 w-3.5" />}
                      <span>
                        {tab === 'camera'
                          ? 'Cámara visual'
                          : tab === 'github'
                            ? 'GitHub seguro'
                            : 'Terminal CLI'}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setBoardToolDrawer(null)}
                className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                aria-label="Cerrar panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {boardToolDrawer === 'camera' && (
                <CameraAssistantPanel
                  config={config}
                  onUpdateConfig={(patch) => onUpdateConfig?.(patch)}
                  onSpeakAlert={(text) => {
                    if (onSpeakAlert) onSpeakAlert(text);
                    else onSpeakMessage?.(text, `bcam_${Date.now()}`);
                  }}
                  onAddMemory={(content, category, importance) => {
                    if (onAddMemoryWithCategory) onAddMemoryWithCategory(content, category, importance);
                    else onSaveMemory?.(content);
                  }}
                  onSendResearchToChat={(promptText) => {
                    setBoardToolDrawer(null);
                    setChatInput(promptText);
                  }}
                  onRequireAuth={onRequireAuth}
                />
              )}
              {boardToolDrawer === 'github' && (
                <GitHubSecurityPanel
                  onRequireAuth={onRequireAuth}
                  onSendToTeam={(summary) => {
                    setBoardToolDrawer(null);
                    setChatInput(summary);
                  }}
                />
              )}
              {boardToolDrawer === 'cli-desktop' && (
                <DesktopCliRunnerPanel
                  onLearnedMemories={onLearnedCliMemories}
                  onSendOutputToChat={(summary) => {
                    setBoardToolDrawer(null);
                    setChatInput(summary);
                  }}
                  onRequireAuth={onRequireAuth}
                />
              )}
            </div>
          </div>
        </div>
      )}

      <BoardroomCliModal
        open={cliModalOpen}
        initialProjectName={activeProject.name}
        initialObjective={activeProject.objective}
        roles={roles}
        directorId={DIRECTOR_GENERAL_ROLE.id}
        isBusy={Boolean(runningRoleId || cliRunningStatus)}
        onClose={() => setCliModalOpen(false)}
        onLaunch={handleRunPiAgentCliFlow}
      />
    </div>
  );
}
