import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Crown,
  Download,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Terminal,
  Globe,
  HeartHandshake,
  Image as ImageIcon,
  Loader2,
  MessagesSquare,
  Mic,
  MicOff,
  Minus,
  Send,
  Smile,
  Square,
  Users,
  Video as VideoIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  extractAtMentionQueryAtCursor,
  getMcpMentionCandidates,
} from '../lib/mcpChatOrchestrator';
import { McpBrandBadge } from './McpBrandBadge';
import {
  AssetBridgeVideoPlayer,
  extractAssetBridgeVideos,
} from './AssetBridgeVideoPlayer';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  parseAttachmentFile,
} from '../lib/fileAttachments';
import { copyTextSafe } from '../lib/clipboard';
import { getActiveUserScope } from '../lib/activeUserSession';
import {
  getEffectiveChatConnector,
  patchIsolatedConnector,
  resolveConnectorNetworkConfig,
} from '../lib/connectorIsolation';
import { probeWebserviceHost } from '../lib/ollamaClient';
import { PI_ASSETS } from '../lib/pdfManualGenerator';
import { downloadMarkdownDeliverablePdf } from '../lib/pdfDeliverableGenerator';
import {
  buildAndDownloadProjectZip,
  extractProjectDeliverablesFromMarkdown,
} from '../lib/zipProjectEngine';
import {
  downloadCurrentProjectZip,
  formatZipBytes,
  type ProjectZipExportResult,
} from '../lib/projectZipClient';
import { AttachmentPreviewModal } from './AttachmentPreviewModal';
import { CameraAssistantPanel } from './CameraAssistantPanel';
import { CodeBlockCard } from './CodeBlockCard';
import { DesktopCliRunnerPanel } from './DesktopCliRunnerPanel';
import { GitHubSecurityPanel } from './GitHubSecurityPanel';
import type { SharedCliLearnedMemory } from '../lib/boardroomCliClient';
import {
  ComposerActionsSelector,
  ComposerLanguageSelect,
  ComposerModelSelector,
} from './ComposerToolbarSelectors';
import { VoiceWaveform } from './VoiceWaveform';
import type { SpeakVoiceOptions } from '../hooks/useVoiceEngine';
import { parseMessageSegments } from '../lib/codeBlocks';
import { getRoleVisualTheme } from '../lib/roleTheme';
import {
  detectMessageSentiment,
  SENTIMENT_META,
  type MessageSentiment,
} from '../lib/sentimentEngine';
import type {
  AgentRole,
  ChatAttachment,
  ChatMessage,
  MemoryCategory,
  PiControlConfig,
  WebAgentLogStep,
} from '../types/pi';

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  activeRole: AgentRole;
  sessionRoleIds: string[];
  allRoles: AgentRole[];
  config: PiControlConfig;
  isStreaming: boolean;
  streamError: string | null;
  roleLimitNotice: string | null;
  learnedNotice: string | null;
  isListening: boolean;
  isTranscribingFallback: boolean;
  interimTranscript: string;
  isSpeaking: boolean;
  speakingMessageId: string | null;
  voiceError: string | null;
  audioLevels: number[];
  voiceDraft: { id: number; text: string } | null;
  onSendMessage: (
    text: string,
    mode?: 'text' | 'voice',
    attachments?: ChatAttachment[],
  ) => void;
  onRetryLastMessage?: () => void;
  onStopStreaming: () => void;
  onAssignQuickRole: (roleTitle: string) => void;
  onSelectRoleId: (roleId: string) => void;
  onRemoveSessionRole: (roleId: string) => void;
  onReplaceEmptySessionRole: (roleId: string) => void;
  onStartNewSessionWithRole: (roleId: string) => void;
  onSaveMessageToMemory: (content: string) => void;
  onToggleListening: () => void;
  onSpeakMessage: (text: string, messageId: string, voiceOptions?: SpeakVoiceOptions) => void;
  onStopSpeaking: () => void;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onToggleControlPanel: () => void;
  onOpenMobileSessions: () => void;
  sessionsSidebarOpen?: boolean;
  onOpenSessionsSidebar?: () => void;
  injectedAttachment?: {
    attachment: ChatAttachment;
    suggestedPrompt?: string;
    nonce: number;
  } | null;
  onOpenMediaStudio?: () => void;
  logoSrc?: string;
  webSteps?: WebAgentLogStep[];
  onOpenWebAgentModal?: () => void;
  groupChatEnabled?: boolean;
  onToggleGroupChat?: (enabled: boolean) => void;
  onContinueGroupRound?: () => void;
  onEscalateToBoardroom?: (focusMessage?: ChatMessage) => void;
  onRequireAuth?: (actionLabel: string) => boolean;
  onProjectZipExported?: (result: ProjectZipExportResult) => void;
  onAddMemory?: (content: string, category: MemoryCategory, importance: number) => void;
  onLearnedCliMemories?: (items: SharedCliLearnedMemory[]) => void;
  onSpeakAlert?: (text: string) => void;
}

const SENTIMENT_STYLES: Record<
  MessageSentiment,
  {
    iconColor: string;
    labelColor: string;
    assistantContainer: string;
    userContainer: string;
  }
> = {
  positivo: {
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    labelColor: 'text-emerald-700 dark:text-emerald-400',
    assistantContainer:
      'border border-emerald-200/90 bg-emerald-50/45 text-slate-900 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-slate-100',
    userContainer:
      'border border-emerald-300/80 bg-emerald-950 text-white dark:border-emerald-500/40 dark:bg-emerald-900/70',
  },
  analitico: {
    iconColor: 'text-sky-600 dark:text-sky-400',
    labelColor: 'text-sky-700 dark:text-sky-400',
    assistantContainer:
      'border border-sky-200/90 bg-sky-50/45 text-slate-900 dark:border-sky-900/60 dark:bg-sky-950/25 dark:text-slate-100',
    userContainer:
      'border border-sky-300/70 bg-slate-900 text-white dark:border-sky-500/40 dark:bg-sky-950',
  },
  empatico: {
    iconColor: 'text-teal-600 dark:text-teal-400',
    labelColor: 'text-teal-700 dark:text-teal-400',
    assistantContainer:
      'border border-teal-200/90 bg-teal-50/45 text-slate-900 dark:border-teal-900/60 dark:bg-teal-950/25 dark:text-slate-100',
    userContainer:
      'border border-teal-300/70 bg-teal-950 text-white dark:border-teal-500/40 dark:bg-teal-900/70',
  },
  urgente: {
    iconColor: 'text-amber-600 dark:text-amber-400',
    labelColor: 'text-amber-700 dark:text-amber-400',
    assistantContainer:
      'border border-amber-300/90 bg-amber-50/50 text-slate-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-slate-100',
    userContainer:
      'border border-amber-400/80 bg-amber-950 text-white dark:border-amber-500/50 dark:bg-amber-900/70',
  },
  critico: {
    iconColor: 'text-rose-600 dark:text-rose-400',
    labelColor: 'text-rose-700 dark:text-rose-400',
    assistantContainer:
      'border border-rose-200/90 bg-rose-50/45 text-slate-900 dark:border-rose-900/60 dark:bg-rose-950/25 dark:text-slate-100',
    userContainer:
      'border border-rose-300/80 bg-rose-950 text-white dark:border-rose-500/45 dark:bg-rose-900/70',
  },
  neutral: {
    iconColor: 'text-slate-400 dark:text-slate-500',
    labelColor: 'text-slate-500 dark:text-slate-400',
    assistantContainer:
      'border border-slate-200 bg-white/90 text-slate-900 dark:border-slate-800 dark:bg-slate-950/75 dark:text-slate-100',
    userContainer:
      'border border-slate-800 bg-slate-900 text-white dark:border-blue-500/50 dark:bg-blue-600',
  },
};

function SentimentIcon({
  sentiment,
  className,
}: {
  sentiment: MessageSentiment;
  className?: string;
}) {
  if (sentiment === 'positivo') return <Smile className={className} aria-hidden="true" />;
  if (sentiment === 'analitico') return <Compass className={className} aria-hidden="true" />;
  if (sentiment === 'empatico') return <HeartHandshake className={className} aria-hidden="true" />;
  if (sentiment === 'urgente') return <AlertTriangle className={className} aria-hidden="true" />;
  if (sentiment === 'critico') return <AlertCircle className={className} aria-hidden="true" />;
  return <Minus className={className} aria-hidden="true" />;
}

export function ChatWorkspace({
  messages,
  activeRole,
  sessionRoleIds,
  allRoles,
  config,
  isStreaming,
  streamError,
  roleLimitNotice,
  learnedNotice,
  isListening,
  isTranscribingFallback,
  interimTranscript,
  isSpeaking,
  speakingMessageId,
  voiceError,
  audioLevels,
  voiceDraft,
  onSendMessage,
  onRetryLastMessage,
  onStopStreaming,
  onAssignQuickRole: _onAssignQuickRole,
  onSelectRoleId,
  onRemoveSessionRole,
  onReplaceEmptySessionRole,
  onStartNewSessionWithRole: _onStartNewSessionWithRole,
  onSaveMessageToMemory,
  onToggleListening,
  onSpeakMessage,
  onStopSpeaking,
  onUpdateConfig,
  onToggleControlPanel: _onToggleControlPanel,
  onOpenMobileSessions,
  sessionsSidebarOpen = true,
  onOpenSessionsSidebar,
  injectedAttachment,
  onOpenMediaStudio,
  logoSrc,
  webSteps,
  onOpenWebAgentModal,
  groupChatEnabled = false,
  onToggleGroupChat,
  onContinueGroupRound,
  onEscalateToBoardroom,
  onRequireAuth,
  onProjectZipExported,
  onAddMemory,
  onLearnedCliMemories,
  onSpeakAlert,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachment | null>(null);
  const [chatToolDrawer, setChatToolDrawer] = useState<'camera' | 'github' | 'cli' | null>(null);
  const [rolesBarOpen, setRolesBarOpen] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedMemId, setSavedMemId] = useState<string | null>(null);
  const [pdfExportedId, setPdfExportedId] = useState<string | null>(null);
  const [zipExportedStatus, setZipExportedStatus] = useState<{
    msgId: string;
    label: string;
  } | null>(null);
  const [isExportingProjectZip, setIsExportingProjectZip] = useState(false);
  const [projectZipNotice, setProjectZipNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [laneFilter, setLaneFilter] = useState<'active-role' | 'all'>('active-role');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [isAttachingFiles, setIsAttachingFiles] = useState(false);
  const [atCursorPos, setAtCursorPos] = useState<number>(0);
  const [atSelectedIndex, setAtSelectedIndex] = useState<number>(0);
  const [atDismissedKey, setAtDismissedKey] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoProbedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setHeroImgFailed(false);
  }, [logoSrc]);

  useEffect(() => {
    const onVaultUpdated = () => {
      autoProbedKeysRef.current.clear();
    };
    window.addEventListener('pi:vault-updated', onVaultUpdated);
    window.addEventListener('pi:auth-changed', onVaultUpdated);
    return () => {
      window.removeEventListener('pi:vault-updated', onVaultUpdated);
      window.removeEventListener('pi:auth-changed', onVaultUpdated);
    };
  }, []);

  useEffect(() => {
    if (!getActiveUserScope()) return;
    if (config.aiProvider !== 'webservice' && config.aiProvider !== 'oneai') return;
    const effective = getEffectiveChatConnector(config);
    const cleanUrl = effective.profile.baseUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
    if ((effective.profile.discoveredModels || []).length > 0) return;

    const probeSignature = `${getActiveUserScope()}|${effective.key}|${effective.savedConnector?.id || ''}|${cleanUrl}|${effective.profile.secretEnvVar || ''}`;
    if (autoProbedKeysRef.current.has(probeSignature)) return;
    autoProbedKeysRef.current.add(probeSignature);

    const net = resolveConnectorNetworkConfig(config, effective.profile);
    void probeWebserviceHost({
      baseUrl: cleanUrl,
      platform: effective.profile.platform,
      proxyEnabled: net.proxyEnabled,
      proxyUrl: net.proxyUrl,
      secretEnvVar: effective.profile.secretEnvVar,
      customPath: effective.profile.customPath,
      customHeaderName: net.customHeaderName,
      customHeaderValue: net.customHeaderValue,
      customHeaders: net.customHeaders,
    }).then((result) => {
      if (!result.ok || !result.models?.length) return;
      const discoveredNames = Array.from(
        new Set(result.models.map((m) => m.name.trim()).filter(Boolean)),
      ).slice(0, 60);
      if (discoveredNames.length === 0) return;
      onUpdateConfig(
        patchIsolatedConnector(
          config,
          effective.key,
          { discoveredModels: discoveredNames },
          {
            savedConnectorId: effective.savedConnector?.id,
            syncLegacyMirrors:
              !effective.savedConnector && effective.key !== 'oneai',
          },
        ),
      );
    });
  }, [config, onUpdateConfig]);

  const roleTheme = useMemo(() => getRoleVisualTheme(activeRole), [activeRole]);

  const sessionRoles = useMemo(
    () =>
      sessionRoleIds
        .map((id) => allRoles.find((r) => r.id === id))
        .filter((r): r is AgentRole => Boolean(r)),
    [allRoles, sessionRoleIds],
  );

  const isGroupChatActive = Boolean(groupChatEnabled) && sessionRoles.length >= 2;
  const effectiveLaneFilter = isGroupChatActive ? 'all' : laneFilter;

  const availableRolesToAdd = useMemo(
    () => allRoles.filter((r) => !sessionRoleIds.includes(r.id)),
    [allRoles, sessionRoleIds],
  );

  const visibleMessages = useMemo(() => {
    if (effectiveLaneFilter === 'all') return messages;
    return messages.filter((m) => (m.roleId || activeRole.id) === activeRole.id);
  }, [activeRole.id, effectiveLaneFilter, messages]);

  const latestSessionZipAttachment = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const zipAtt = messages[i].attachments?.find((a) => a.kind === 'zip');
      if (zipAtt) return zipAtt;
    }
    return undefined;
  }, [messages]);

  const isSessionAtMaxRoles = sessionRoleIds.length >= 5;

  const lastVoiceDraftIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!voiceDraft?.text || lastVoiceDraftIdRef.current === voiceDraft.id) return;
    lastVoiceDraftIdRef.current = voiceDraft.id;
    setDraft((prev) => (prev.trim() ? `${prev.trim()} ${voiceDraft.text}` : voiceDraft.text));
    textareaRef.current?.focus();
  }, [voiceDraft]);

  useEffect(() => {
    if (!injectedAttachment) return;
    setAttachmentError(null);
    setPendingAttachments((prev) => {
      if (prev.some((a) => a.id === injectedAttachment.attachment.id)) {
        return prev;
      }
      if (prev.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
        setAttachmentError(
          `Máximo ${MAX_ATTACHMENTS_PER_MESSAGE} archivos adjuntos por mensaje.`,
        );
        return prev;
      }
      return [...prev, injectedAttachment.attachment];
    });
    if (injectedAttachment.suggestedPrompt) {
      setDraft((prev) =>
        prev.trim() ? prev : injectedAttachment.suggestedPrompt || '',
      );
    }
    textareaRef.current?.focus();
  }, [injectedAttachment]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length, isStreaming]);

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setAttachmentError(null);

    const remainingSlots = MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length;
    if (remainingSlots <= 0) {
      setAttachmentError(
        `Máximo ${MAX_ATTACHMENTS_PER_MESSAGE} archivos adjuntos por mensaje.`,
      );
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const parsedList: ChatAttachment[] = [];
    const errors: string[] = [];

    setIsAttachingFiles(true);
    try {
      for (const file of toProcess) {
        try {
          const parsed = await parseAttachmentFile(file);
          parsedList.push(parsed);
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : `No se pudo leer ${file.name}.`,
          );
        }
      }
    } finally {
      setIsAttachingFiles(false);
    }

    if (files.length > remainingSlots) {
      errors.push(
        `Solo se añadieron ${remainingSlots} archivo(s) (límite ${MAX_ATTACHMENTS_PER_MESSAGE} por mensaje).`,
      );
    }

    if (parsedList.length > 0) {
      setPendingAttachments((prev) => [...prev, ...parsedList]);
    }
    if (errors.length > 0) {
      setAttachmentError(errors.join(' '));
    }
  };

  const isLiveVoicePreview =
    isListening &&
    Boolean(interimTranscript.trim()) &&
    !interimTranscript.startsWith('Grabando audio');
  const displayedDraft = isLiveVoicePreview
    ? draft.trim()
      ? `${draft.trim()} ${interimTranscript.trim()}`
      : interimTranscript.trim()
    : draft;

  const savedMcpServers = config.savedMcpServers || [];
  const activeAtToken = useMemo(() => {
    if (isLiveVoicePreview) return null;
    const match = extractAtMentionQueryAtCursor(displayedDraft, atCursorPos);
    if (!match) return null;
    const key = `${match.startIndex}:${match.query}`;
    if (atDismissedKey === key) return null;
    return match;
  }, [atCursorPos, atDismissedKey, displayedDraft, isLiveVoicePreview]);

  const atCandidates = useMemo(() => {
    if (!activeAtToken) return [];
    return getMcpMentionCandidates(savedMcpServers, activeAtToken.query).slice(0, 8);
  }, [activeAtToken, savedMcpServers]);

  const showAtMenu = Boolean(activeAtToken);

  const insertMcpMentionAlias = (alias: string) => {
    const token = activeAtToken;
    const inserted = `@${alias} `;
    let nextValue = '';
    let nextCursor = 0;
    if (token) {
      nextValue =
        draft.slice(0, token.startIndex) + inserted + draft.slice(token.endIndex);
      nextCursor = token.startIndex + inserted.length;
    } else {
      const prefix = draft.trim() && !/\s$/.test(draft) ? `${draft} ` : draft;
      nextValue = `${prefix}${inserted}`;
      nextCursor = nextValue.length;
    }
    setDraft(nextValue);
    setAtCursorPos(nextCursor);
    setAtDismissedKey(null);
    setAtSelectedIndex(0);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const triggerAtMcpHelper = () => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? draft.length;
    const needsSpace = pos > 0 && !/\s$/.test(draft.slice(0, pos));
    const prefix = needsSpace ? ' @' : '@';
    const nextValue = draft.slice(0, pos) + prefix + draft.slice(pos);
    const nextPos = pos + prefix.length;
    setDraft(nextValue);
    setAtCursorPos(nextPos);
    setAtDismissedKey(null);
    setAtSelectedIndex(0);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = displayedDraft.trim();
    if ((!text && pendingAttachments.length === 0) || isStreaming) return;
    const attachmentsToSend =
      pendingAttachments.length > 0 ? [...pendingAttachments] : undefined;
    setDraft('');
    setAtCursorPos(0);
    setAtDismissedKey(null);
    setPendingAttachments([]);
    setAttachmentError(null);
    onSendMessage(text, isLiveVoicePreview ? 'voice' : 'text', attachmentsToSend);
  };

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const handleSaveMemory = (id: string, text: string) => {
    onSaveMessageToMemory(text);
    setSavedMemId(id);
    setTimeout(() => setSavedMemId(null), 1800);
  };

  const handleDownloadMessagePdf = async (msg: ChatMessage) => {
    const firstHeading = msg.content
      .split('\n')
      .map((l) => l.trim())
      .find((l) => /^#{1,3}\s+/.test(l))
      ?.replace(/^#{1,3}\s+/, '')
      .slice(0, 72);
    await downloadMarkdownDeliverablePdf({
      title: firstHeading || `Entrega PiAgent · ${msg.roleTitle || activeRole.title}`,
      subtitle: msg.modelUsed ? `Modelo: ${msg.modelUsed}` : undefined,
      authorRole: msg.roleTitle || activeRole.title,
      content: msg.content,
      timestamp: msg.timestamp,
      logoSrc,
    });
    setPdfExportedId(msg.id);
    window.setTimeout(() => setPdfExportedId((prev) => (prev === msg.id ? null : prev)), 2200);
  };

  const handleDownloadMessageZip = async (
    msg: ChatMessage,
    includePdfDoc = false,
  ) => {
    const deliverables = extractProjectDeliverablesFromMarkdown(msg.content);
    if (deliverables.length === 0) return;

    // Prefer the closest preceding .zip uploaded before this message
    let baseZip = latestSessionZipAttachment;
    const msgIdx = messages.findIndex((item) => item.id === msg.id);
    if (msgIdx > 0) {
      for (let i = msgIdx - 1; i >= 0; i--) {
        const foundZip = messages[i].attachments?.find((a) => a.kind === 'zip');
        if (foundZip) {
          baseZip = foundZip;
          break;
        }
      }
    }

    const res = await buildAndDownloadProjectZip({
      files: deliverables,
      baseZipAttachment: baseZip,
      projectName: baseZip
        ? baseZip.name.replace(/\.zip$/i, '')
        : msg.roleTitle || activeRole.title,
      ...(includePdfDoc
        ? {
            includeDocumentationPdf: {
              title: `Documentación de Proyecto · ${baseZip?.name || activeRole.title}`,
              authorRole: msg.roleTitle || activeRole.title,
              markdownContent: msg.content,
              logoSrc,
            },
          }
        : {}),
    });

    const actionText = res.mergedWithBase
      ? `ZIP actualizado (${res.updatedCount} act · ${res.addedCount} nuevos)`
      : `ZIP listo (${res.fileCount} arch)`;
    setZipExportedStatus({ msgId: msg.id, label: actionText });
    window.setTimeout(
      () =>
        setZipExportedStatus((prev) => (prev?.msgId === msg.id ? null : prev)),
      3000,
    );
  };

  const handleDownloadCurrentProjectZip = async () => {
    if (isExportingProjectZip) return;
    if (onRequireAuth && !onRequireAuth('empaquetar y descargar el proyecto actual en .zip')) {
      return;
    }
    setIsExportingProjectZip(true);
    setProjectZipNotice(null);
    try {
      const result = await downloadCurrentProjectZip({ includeAttachments: false });
      const sizeLabel = formatZipBytes(result.compressedBytes);
      setProjectZipNotice({
        kind: 'ok',
        text: `ZIP listo: ${result.fileCount} archivos · ${sizeLabel} (-${result.savedPct}% optimizado)`,
      });
      onProjectZipExported?.(result);
      window.setTimeout(() => setProjectZipNotice(null), 5000);
    } catch (err) {
      setProjectZipNotice({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo empaquetar el proyecto actual.',
      });
      window.setTimeout(() => setProjectZipNotice(null), 6000);
    } finally {
      setIsExportingProjectZip(false);
    }
  };

  return (
    <div className={`flex h-full min-w-0 flex-1 flex-col transition-colors ${roleTheme.canvasBg}`}>
      {/* Collapsible Workspace Multi-Role Assignment Bar (Max 5 Independent Roles per Session) */}
      <div className={`border-b border-slate-200 px-3 sm:px-5 dark:border-slate-800 transition-colors ${roleTheme.headerTint} ${rolesBarOpen ? 'py-2 space-y-2' : 'py-1.5'}`}>
        {rolesBarOpen ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums mr-1">
                  Roles en sesión ({sessionRoles.length}/5):
                </span>

                {sessionRoles.map((role) => {
                  const isActive = role.id === activeRole.id;
                  return (
                    <div
                      key={role.id}
                      className={`inline-flex items-center rounded-md border text-xs transition-colors ${
                        isActive
                          ? roleTheme.activeTab
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectRoleId(role.id)}
                        className="px-2.5 py-1 font-medium whitespace-nowrap max-w-[160px] truncate"
                        title={`Cambiar a rol independiente: ${role.title}`}
                      >
                        {role.title}
                      </button>
                      {sessionRoles.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Quitar rol ${role.title} de la sesión`}
                          onClick={() => onRemoveSessionRole(role.id)}
                          className="pr-1.5 pl-0.5 py-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {!isSessionAtMaxRoles && availableRolesToAdd.length > 0 && (
                  <select
                    aria-label="Añadir rol existente a la sesión"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) onSelectRoleId(e.target.value);
                    }}
                    className="rounded-md border border-dashed border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:border-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                  >
                    <option value="">+ Añadir rol ({sessionRoles.length}/5)</option>
                    {availableRolesToAdd.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
                {sessionRoles.length > 1 && (
                  <div className="flex flex-wrap items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-950 max-w-full">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleGroupChat?.(false);
                        setLaneFilter('active-role');
                      }}
                      className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        !isGroupChatActive && laneFilter === 'active-role'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                      }`}
                    >
                      Solo rol activo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleGroupChat?.(false);
                        setLaneFilter('all');
                      }}
                      className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        !isGroupChatActive && laneFilter === 'all'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                      }`}
                    >
                      Toda la sesión
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleGroupChat?.(true);
                        setLaneFilter('all');
                      }}
                      title="Conversación interactiva entre los roles de la sesión y contigo"
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        isGroupChatActive
                          ? 'bg-blue-600 text-white shadow-xs dark:bg-cyan-600'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <Users className="h-3 w-3" />
                      <span>Mesa grupal ({sessionRoles.length} IAs + tú)</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setChatToolDrawer('camera')}
                  title="Cámara visual autónoma: reconoce al CEO, observa el entorno, aprende y pregunta por voz"
                  className="inline-flex items-center gap-1 rounded-md border border-cyan-300/80 bg-cyan-50 px-2.5 py-1.5 text-xs font-semibold text-cyan-900 hover:bg-cyan-100 dark:border-cyan-500/40 dark:bg-cyan-950/40 dark:text-cyan-200 dark:hover:bg-cyan-900/60 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Camera className="h-3.5 w-3.5 text-cyan-700 dark:text-cyan-300" />
                  <span>Cámara</span>
                </button>

                <button
                  type="button"
                  onClick={() => setChatToolDrawer('github')}
                  title="Clonar, auditar seguridad, reparar y reestructurar repositorios GitHub"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                >
                  <GitBranch className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>GitHub</span>
                </button>

                <button
                  type="button"
                  onClick={() => setChatToolDrawer('cli')}
                  title="Ejecutar procesos de escritorio y PiAgentCLI compartiendo memoria con el sistema"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:border-cyan-400/40 dark:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Terminal className="h-3.5 w-3.5 text-cyan-300" />
                  <span>CLI</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleDownloadCurrentProjectZip()}
                  disabled={isExportingProjectZip}
                  title="Empaquetar y descargar el proyecto actual en un archivo .zip optimizado (sin node_modules, cachés ni secretos)"
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60 disabled:cursor-not-allowed dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/60 whitespace-nowrap shrink-0 transition-colors"
                >
                  {isExportingProjectZip ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700 dark:text-emerald-300" />
                  ) : (
                    <FileArchive className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" />
                  )}
                  <span>{isExportingProjectZip ? 'Empaquetando...' : 'Proyecto .zip'}</span>
                </button>

                {onEscalateToBoardroom && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onEscalateToBoardroom()}
                    title="Escalar esta conversación a Mesa Redonda para que el Supervisor PiAgent convoque al equipo e inicie la ejecución"
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/60 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Crown className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Escalar a Mesa Redonda</span>
                  </button>
                )}

                {isSpeaking && (
                  <button
                    type="button"
                    onClick={onStopSpeaking}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <VolumeX className="h-3.5 w-3.5 text-amber-600" />
                    <span>Silenciar</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setRolesBarOpen(false)}
                  title="Cerrar barra de roles para aprovechar todo el espacio del chat"
                  aria-label="Cerrar barra de roles"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Ocultar</span>
                </button>
              </div>
            </div>

            {roleLimitNotice && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {roleLimitNotice}
              </p>
            )}

            {isGroupChatActive && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/80 bg-blue-50/70 px-3 py-1.5 text-[11px] text-slate-700 dark:border-cyan-900/60 dark:bg-cyan-950/30 dark:text-cyan-100">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400 shrink-0" />
                  <span className="font-semibold">Mesa grupal activa:</span>
                  <span>{sessionRoles.map((r) => r.title).join(' ↔ ')} ↔ Tú</span>
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-300">
                  Las IAs debaten sobre el tema contigo y entre ellas.
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="font-semibold truncate">
                {isGroupChatActive
                  ? `Mesa grupal (${sessionRoles.length}/5): ${sessionRoles.map((r) => r.title).join(', ')}`
                  : `Rol activo: ${activeRole.title}`}
              </span>
              {sessionRoles.length > 1 && (
                <span className="hidden sm:inline text-slate-400 tabular-nums shrink-0">
                  · {sessionRoles.length}/5 roles
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setChatToolDrawer('camera')}
                title="Abrir Cámara visual autónoma"
                className="inline-flex items-center gap-1 rounded-md border border-cyan-300/80 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-900 hover:bg-cyan-100 dark:border-cyan-500/40 dark:bg-cyan-950/40 dark:text-cyan-200 whitespace-nowrap transition-colors"
              >
                <Camera className="h-3 w-3" />
                <span className="hidden md:inline">Cámara</span>
              </button>
              <button
                type="button"
                onClick={() => setChatToolDrawer('github')}
                title="Abrir auditoría y clonación GitHub"
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 whitespace-nowrap transition-colors"
              >
                <GitBranch className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                <span className="hidden md:inline">GitHub</span>
              </button>
              <button
                type="button"
                onClick={() => setChatToolDrawer('cli')}
                title="Ejecutar procesos con PiAgentCLI"
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:border-cyan-400/40 dark:bg-slate-800 whitespace-nowrap transition-colors"
              >
                <Terminal className="h-3 w-3 text-cyan-300" />
                <span className="hidden md:inline">CLI</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadCurrentProjectZip()}
                disabled={isExportingProjectZip}
                title="Empaquetar y descargar el proyecto actual en un .zip optimizado"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60 disabled:cursor-not-allowed dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/60 whitespace-nowrap transition-colors"
              >
                {isExportingProjectZip ? (
                  <Loader2 className="h-3 w-3 animate-spin text-emerald-700 dark:text-emerald-300" />
                ) : (
                  <FileArchive className="h-3 w-3 text-emerald-700 dark:text-emerald-300" />
                )}
                <span>{isExportingProjectZip ? 'ZIP...' : 'Proyecto .zip'}</span>
              </button>
              {onEscalateToBoardroom && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => onEscalateToBoardroom()}
                  title="Escalar esta conversación a Mesa Redonda con el Director General"
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/60 whitespace-nowrap transition-colors"
                >
                  <Crown className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                  <span className="hidden sm:inline">Escalar a Mesa Redonda</span>
                  <span className="sm:hidden">Mesa Redonda</span>
                </button>
              )}
              {isSpeaking && (
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <VolumeX className="h-3 w-3 text-amber-600" />
                  <span>Silenciar</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setRolesBarOpen(true)}
                title="Abrir barra de roles de la sesión"
                aria-label="Abrir barra de roles"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                <span>Roles ({sessionRoles.length}/5)</span>
              </button>
            </div>
          </div>
        )}
        {projectZipNotice && (
          <div
            className={`mt-1.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-medium ${
              projectZipNotice.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {projectZipNotice.kind === 'ok' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span>{projectZipNotice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setProjectZipNotice(null)}
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Cerrar aviso"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Messages Viewport */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 sm:px-5 lg:px-7 sm:py-6">
        {visibleMessages.length === 0 ? (
          <div className="mx-auto flex h-full w-full max-w-4xl flex-col justify-center py-6">
            <div className="pi-neon-card rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                {heroImgFailed ? (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-3xl font-semibold text-white">
                    π
                  </div>
                ) : (
                  <img
                    src={logoSrc?.trim() || PI_ASSETS.wordmarkLogo}
                    alt="Logo de PiAgent"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-20 w-20 shrink-0 object-contain drop-shadow-sm"
                  />
                )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>Agent</span>
                  <span aria-hidden="true">·</span>
                  <span className={`font-medium ${roleTheme.accentText}`}>
                    {activeRole.title}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{roleTheme.label}</span>
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
                  {isGroupChatActive
                    ? `Mesa grupal: ${sessionRoles.map((r) => r.title).join(' ↔ ')}`
                    : messages.length === 0
                      ? 'Inicia esta sesión o elige el rol de Pi'
                      : `Espacio independiente para ${activeRole.title}`}
                </h1>
              </div>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300 max-w-xl">
              {isGroupChatActive
                ? 'Modo conversación grupal: cada mensaje inicia una ronda donde estos roles conversan entre sí sobre el tema y responden directamente a tus intervenciones.'
                : activeRole.instructions}
            </p>

            {messages.length === 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Cambiar rol inicial:
                </label>
                <select
                  aria-label="Cambiar rol inicial de la nueva sesión"
                  value={activeRole.id}
                  onChange={(e) => onReplaceEmptySessionRole(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                >
                  {allRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeRole.starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => onSendMessage(prompt, 'text')}
                  className={`pi-neon-subtle rounded-lg p-3.5 text-left text-xs leading-relaxed text-slate-700 transition-transform hover:-translate-y-0.5 dark:text-slate-200 ${roleTheme.starterCardHover}`}
                >
                  {prompt}
                </button>
              ))}
            </div>

            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>Comandos rápidos:</span>
              <span className="font-mono">/rol Arquitecto de datos</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">/memoria Prefiero respuestas breves</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">/limpiar</span>
            </div>
          </div>
        ) : (
          <div className="w-full space-y-6">
            {visibleMessages.map((msg) => {
              const isUser = msg.role === 'user';
              const isCurrentlySpeaking = speakingMessageId === msg.id && isSpeaking;
              const sentiment: MessageSentiment =
                msg.sentiment ||
                (msg.content ? detectMessageSentiment(msg.content) : 'neutral');
              const sentimentStyle = SENTIMENT_STYLES[sentiment];
              const sentimentInfo = SENTIMENT_META[sentiment];
              const msgRoleObj = msg.roleId
                ? allRoles.find((r) => r.id === msg.roleId)
                : activeRole;
              const msgRoleTheme = msgRoleObj
                ? getRoleVisualTheme(msgRoleObj)
                : roleTheme;

              return (
                <article
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span
                      className={`font-medium ${
                        isUser
                          ? 'text-slate-700 dark:text-slate-300'
                          : isGroupChatActive
                            ? msgRoleTheme.accentText
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isUser
                        ? 'Tú'
                        : `Pi · ${msg.roleTitle || activeRole.title}`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      title={sentimentInfo.description}
                      className={`inline-flex items-center gap-1 font-medium ${sentimentStyle.labelColor}`}
                    >
                      <SentimentIcon
                        sentiment={sentiment}
                        className={`h-3 w-3 ${sentimentStyle.iconColor}`}
                      />
                      <span>{sentimentInfo.label}</span>
                    </span>
                    {isUser && msg.roleTitle && effectiveLaneFilter === 'all' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Para: {msg.roleTitle}</span>
                      </>
                    )}
                    {msg.inputMode === 'voice' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Voz</span>
                      </>
                    )}
                    {!isUser && typeof msg.latencyMs === 'number' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{msg.latencyMs} ms</span>
                      </>
                    )}
                    {!isUser && typeof msg.memoriesUsed === 'number' && msg.memoriesUsed > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.memoriesUsed} recuerdos</span>
                      </>
                    )}
                  </div>

                  {(() => {
                    const isStreamingThisMsg =
                      isStreaming &&
                      !isUser &&
                      visibleMessages[visibleMessages.length - 1]?.id === msg.id;

                    const attachmentStrip =
                      msg.attachments && msg.attachments.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachments.map((att) => {
                            if (att.kind === 'video') {
                              const vidSrc =
                                att.previewDataUrl ||
                                att.previewObjectUrl ||
                                (att.base64Data
                                  ? `data:${att.mimeType || 'video/mp4'};base64,${att.base64Data}`
                                  : undefined);
                              return (
                                <div
                                  key={att.id}
                                  className="w-full max-w-md overflow-hidden rounded-xl border border-slate-300 bg-slate-950 dark:border-slate-600"
                                >
                                  {vidSrc ? (
                                    <video
                                      src={vidSrc}
                                      controls
                                      playsInline
                                      preload="metadata"
                                      className="max-h-80 w-full bg-black"
                                    />
                                  ) : (
                                    <div className="flex h-36 items-center justify-center text-xs text-slate-300">
                                      Video no disponible en caché local
                                    </div>
                                  )}
                                  <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-xs text-slate-100">
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold">{att.name}</p>
                                      <p className="truncate text-[10px] text-slate-300">
                                        VIDEO{att.previewMeta ? ` · ${att.previewMeta}` : ''}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setPreviewAttachment(att)}
                                      className="shrink-0 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
                                    >
                                      Ampliar
                                    </button>
                                  </div>
                                </div>
                              );
                            }
                            const isAudioAtt =
                              (att.mimeType || '').startsWith('audio/') ||
                              (att.previewMeta || '').startsWith('AUDIO ·');
                            if (isAudioAtt) {
                              const audSrc = att.previewDataUrl || att.previewObjectUrl;
                              return (
                                <div
                                  key={att.id}
                                  className="w-full max-w-md rounded-xl border border-slate-300 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900 space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{att.name}</p>
                                      <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                        {att.previewMeta || 'AUDIO'}
                                      </p>
                                    </div>
                                    {audSrc && (
                                      <a
                                        href={audSrc}
                                        download={att.name}
                                        className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                                      >
                                        Descargar
                                      </a>
                                    )}
                                  </div>
                                  {audSrc && (
                                    <audio controls src={audSrc} className="w-full h-9" />
                                  )}
                                </div>
                              );
                            }
                            const imgSrc =
                              att.kind === 'image'
                                ? att.previewDataUrl ||
                                  (att.base64Data
                                    ? `data:${att.mimeType};base64,${att.base64Data}`
                                    : undefined)
                                : undefined;
                            // Render MCP-generated / assistant images inline at full preview quality
                            if (imgSrc && (!isUser || (att.previewMeta || '').includes('MCP'))) {
                              return (
                                <div
                                  key={att.id}
                                  className="w-full max-w-md overflow-hidden rounded-xl border border-slate-300 bg-slate-950 dark:border-slate-700"
                                >
                                  <button
                                    type="button"
                                    onClick={() => setPreviewAttachment(att)}
                                    className="block w-full bg-slate-950"
                                    title={`Ampliar ${att.name}`}
                                  >
                                    <img
                                      src={imgSrc}
                                      alt={att.name}
                                      className="max-h-96 w-full object-contain bg-slate-950"
                                    />
                                  </button>
                                  <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-xs text-slate-100">
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold">{att.name}</p>
                                      <p className="truncate text-[10px] text-slate-300">
                                        IMAGEN{att.previewMeta ? ` · ${att.previewMeta}` : ''}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <a
                                        href={imgSrc}
                                        download={att.name}
                                        className="rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
                                      >
                                        Descargar
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() => setPreviewAttachment(att)}
                                        className="rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
                                      >
                                        Ampliar
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => setPreviewAttachment(att)}
                                title={`Ver ${att.name}`}
                                className={`group/att flex items-center gap-2 rounded-lg border p-1.5 text-left text-xs transition-colors ${
                                  isUser
                                    ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                                    : 'border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {imgSrc ? (
                                  <img
                                    src={imgSrc}
                                    alt={att.name}
                                    className="h-12 w-12 rounded-md object-cover shrink-0"
                                  />
                                ) : att.kind === 'csv' ? (
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                                    <FileSpreadsheet className="h-4 w-4" />
                                  </span>
                                ) : att.kind === 'zip' ? (
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                                    <FileArchive className="h-4 w-4" />
                                  </span>
                                ) : (
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                                    <FileText className="h-4 w-4" />
                                  </span>
                                )}
                                <div className="min-w-0 max-w-[180px] pr-1">
                                  <p className="truncate font-medium">{att.name}</p>
                                  <p className="truncate text-[10px] opacity-80">
                                    {att.kind.toUpperCase()}
                                    {att.previewMeta ? ` · ${att.previewMeta}` : ''}
                                  </p>
                                </div>
                                <Eye className="h-3.5 w-3.5 shrink-0 opacity-70 group-hover/att:opacity-100" />
                              </button>
                            );
                          })}
                        </div>
                      ) : null;

                    if (isUser) {
                      return (
                        <div
                          className={`max-w-[96%] sm:max-w-[92%] lg:max-w-[88%] xl:max-w-[84%] min-w-0 rounded-xl px-4 py-3 text-sm leading-relaxed transition-colors ${sentimentStyle.userContainer}`}
                        >
                          {attachmentStrip && <div className="mb-2.5">{attachmentStrip}</div>}
                          {msg.content ? (
                            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                          ) : null}
                        </div>
                      );
                    }

                    if (!msg.content) {
                      return (
                        <div
                          className={`max-w-[96%] sm:max-w-[92%] lg:max-w-[88%] xl:max-w-[84%] min-w-0 rounded-xl px-4 py-3 text-sm leading-relaxed transition-colors ${sentimentStyle.assistantContainer}`}
                        >
                          {attachmentStrip && <div className="mb-2.5">{attachmentStrip}</div>}
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {isStreamingThisMsg
                              ? 'Procesando respuesta...'
                              : 'Sin respuesta recibida.'}
                          </span>
                        </div>
                      );
                    }

                    const segments = parseMessageSegments(msg.content, {
                      isStreaming: isStreamingThisMsg,
                    });
                    const hasCodeSegment = segments.some((s) => s.type === 'code');

                    const renderProseMarkdown = (text: string) => (
                      <Markdown
                        components={{
                          p: ({ children }) => (
                            <p className="mb-2.5 last:mb-0 leading-relaxed break-words">
                              {children}
                            </p>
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
                            <ul className="mb-2.5 list-disc space-y-1 pl-5 last:mb-0">
                              {children}
                            </ul>
                          ),
                          ol: ({ children }) => (
                            <ol className="mb-2.5 list-decimal space-y-1 pl-5 last:mb-0">
                              {children}
                            </ol>
                          ),
                          li: ({ children }) => (
                            <li className="leading-relaxed break-words">{children}</li>
                          ),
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
                          hr: () => (
                            <hr className="my-3 border-slate-200 dark:border-slate-800" />
                          ),
                        }}
                      >
                        {text}
                      </Markdown>
                    );

                    const firstSegmentIsMarkdown = segments[0]?.type === 'markdown';

                    return (
                      <div
                        className={`flex ${hasCodeSegment ? 'w-full max-w-[98%]' : 'w-fit max-w-[96%] sm:max-w-[92%] lg:max-w-[88%] xl:max-w-[84%]'} min-w-0 flex-col gap-2.5`}
                      >
                        {attachmentStrip && !firstSegmentIsMarkdown && (
                          <div
                            className={`min-w-0 rounded-xl px-4 py-3 text-sm leading-relaxed transition-colors ${sentimentStyle.assistantContainer}`}
                          >
                            {attachmentStrip}
                          </div>
                        )}

                        {segments.map((seg, segIdx) => {
                          if (seg.type === 'code') {
                            return (
                              <CodeBlockCard
                                key={`${msg.id}-code-${segIdx}`}
                                code={seg.code}
                                displayLanguage={seg.displayLanguage}
                                filename={seg.filename}
                                isStreamingOpen={seg.isStreamingOpen}
                                theme={config.theme}
                              />
                            );
                          }
                          return (
                            <div
                              key={`${msg.id}-md-${segIdx}`}
                              className={`min-w-0 max-w-full rounded-xl px-4 py-3 text-sm leading-relaxed transition-colors ${sentimentStyle.assistantContainer}`}
                            >
                              {segIdx === 0 && attachmentStrip && (
                                <div className="mb-2.5">{attachmentStrip}</div>
                              )}
                              {renderProseMarkdown(seg.content)}
                            </div>
                          );
                        })}

                        {!isUser && (() => {
                          const bridgeVideos = extractAssetBridgeVideos(msg.content);
                          if (bridgeVideos.length === 0) return null;
                          return (
                            <div className="flex w-full min-w-[260px] max-w-2xl flex-col gap-2">
                              {bridgeVideos.map((vid) => (
                                <AssetBridgeVideoPlayer
                                  key={`${msg.id}-bridge-${vid.filename}`}
                                  video={vid}
                                />
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })()}

                  {!isUser && msg.content && (() => {
                    const deliverableFiles = extractProjectDeliverablesFromMarkdown(
                      msg.content,
                    );
                    const hasZipDeliverable = deliverableFiles.length > 0;
                    const zipJustDone = zipExportedStatus?.msgId === msg.id;

                    return (
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedId === msg.id ? 'Copiado' : 'Copiar'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            isCurrentlySpeaking
                              ? onStopSpeaking()
                              : onSpeakMessage(msg.content, msg.id, {
                                  role: msgRoleObj,
                                  speakerName: msg.roleTitle || msgRoleObj?.title,
                                })
                          }
                          className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                        >
                          {isCurrentlySpeaking ? (
                            <VolumeX className="h-3 w-3 text-amber-600" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                          <span>{isCurrentlySpeaking ? 'Detener' : 'Escuchar'}</span>
                          {isCurrentlySpeaking && (
                            <VoiceWaveform levels={audioLevels} mode="speaking" compact />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSaveMemory(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                        >
                          {savedMemId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <BookmarkPlus className="h-3 w-3" />
                          )}
                          <span>
                            {savedMemId === msg.id ? 'Guardado en memoria' : 'Recordar'}
                          </span>
                        </button>

                        {onEscalateToBoardroom && (
                          <button
                            type="button"
                            onClick={() => onEscalateToBoardroom(msg)}
                            title="Escalar este tema a Mesa Redonda para que el Director General convoque al equipo necesario"
                            className="inline-flex items-center gap-1 font-medium text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 transition-colors"
                          >
                            <Crown className="h-3 w-3" />
                            <span>Escalar a Mesa Redonda</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleDownloadMessagePdf(msg)}
                          title="Generar y descargar esta documentación o respuesta directamente en PDF"
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 dark:text-cyan-400 dark:hover:text-cyan-300 transition-colors"
                        >
                          {pdfExportedId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          <span>
                            {pdfExportedId === msg.id ? 'PDF descargado' : 'Descargar PDF'}
                          </span>
                        </button>

                        {hasZipDeliverable && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDownloadMessageZip(msg, false)}
                              title={
                                latestSessionZipAttachment
                                  ? `Aplicar ${deliverableFiles.length} archivo(s) sobre ${latestSessionZipAttachment.name} y descargar proyecto actualizado (.zip)`
                                  : `Empaquetar ${deliverableFiles.length} archivo(s) de código en un proyecto .zip`
                              }
                              className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-medium text-violet-700 hover:bg-violet-500/20 dark:text-violet-300 transition-colors"
                            >
                              {zipJustDone ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <FileArchive className="h-3 w-3" />
                              )}
                              <span>
                                {zipJustDone
                                  ? zipExportedStatus.label
                                  : latestSessionZipAttachment
                                    ? `Proyecto actualizado .zip (${deliverableFiles.length})`
                                    : `Entregable .zip (${deliverableFiles.length})`}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDownloadMessageZip(msg, true)}
                              title="Descargar proyecto .zip incluyendo DOCUMENTACION_PIAGENT.pdf en su interior"
                              className="inline-flex items-center gap-1 text-violet-600 hover:underline dark:text-violet-300 transition-colors"
                            >
                              <span>ZIP + Docs PDF</span>
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </article>
              );
            })}
            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Autonomous Web Research & Branded MCP Executor Step Strip */}
      {webSteps && webSteps.length > 0 && (
        <div className="border-t border-cyan-200/80 bg-cyan-50/75 px-3 sm:px-5 lg:px-7 py-2 text-xs text-slate-800 dark:border-cyan-900/50 dark:bg-cyan-950/30 dark:text-cyan-100">
          <div className="flex w-full flex-wrap items-center gap-2">
            {!webSteps.some((s) => s.brandId) && (
              <Globe className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {webSteps.map((step) =>
                step.brandId ? (
                  <span
                    key={step.id}
                    className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                      step.status === 'error'
                        ? 'border-rose-300 bg-rose-50/90 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                        : step.status === 'done'
                          ? 'border-emerald-300 bg-emerald-50/90 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                          : 'border-slate-200 bg-white/90 text-slate-800 dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-100'
                    }`}
                  >
                    <McpBrandBadge
                      brandId={step.brandId}
                      label={step.brandLabel}
                      size="xs"
                    />
                    <span>{step.title}</span>
                    {step.detail && (
                      <span className="font-mono text-[10px] opacity-75 truncate max-w-[180px]">
                        ({step.detail})
                      </span>
                    )}
                  </span>
                ) : (
                  <span
                    key={step.id}
                    className={`inline-flex items-center gap-1.5 text-[11px] ${
                      step.status === 'error'
                        ? 'font-medium text-rose-600 dark:text-rose-400'
                        : step.status === 'done'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'font-medium text-blue-700 dark:text-cyan-300'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        step.status === 'error'
                          ? 'bg-rose-500'
                          : step.status === 'done'
                            ? 'bg-emerald-500'
                            : 'bg-cyan-500 animate-pulse'
                      }`}
                    />
                    <span>{step.title}</span>
                    {step.detail && (
                      <span className="font-mono text-[10px] opacity-80 truncate max-w-[180px]">
                        ({step.detail})
                      </span>
                    )}
                  </span>
                ),
              )}
            </div>
          </div>
        </div>
      )}

      {/* Self-Learning Memory Notice */}
      {learnedNotice && (
        <div className="border-t border-emerald-200 bg-emerald-50/80 px-4 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          {learnedNotice}
        </div>
      )}

      {/* Error Banners */}
      {(streamError || voiceError) && (
        <div className="border-t border-red-200 bg-red-50 px-3 sm:px-5 lg:px-7 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
          <div className="flex w-full items-center justify-between gap-3">
            <span>{streamError || voiceError}</span>
            {streamError && onRetryLastMessage && !isStreaming && (
              <button
                type="button"
                onClick={onRetryLastMessage}
                className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
              >
                Reintentar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Voice Live Transcript Waveform Banner */}
      {(isListening || isTranscribingFallback || interimTranscript) && (
        <div className="px-3 py-2 sm:px-5 lg:px-7">
          <div className="pi-neon-card flex w-full items-center justify-between gap-4 rounded-xl px-4 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-3">
              <VoiceWaveform
                levels={audioLevels}
                mode={isTranscribingFallback ? 'transcribing' : 'listening'}
              />
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-white">
                  {isTranscribingFallback
                    ? 'Transcribiendo audio con Pi...'
                    : 'Escuchando comandos de voz en tiempo real'}
                </p>
                {interimTranscript && (
                  <p className="truncate italic text-slate-600 dark:text-cyan-300">
                    “{interimTranscript}”
                  </p>
                )}
              </div>
            </div>
            {isListening && (
              <button
                type="button"
                onClick={onToggleListening}
                className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700 whitespace-nowrap shrink-0"
              >
                Detener
              </button>
            )}
          </div>
        </div>
      )}

      {/* Voice Audio Playback Waveform Banner */}
      {isSpeaking && !isListening && (
        <div className="px-3 py-2 sm:px-5 lg:px-7">
          <div className="pi-neon-card flex w-full items-center justify-between gap-4 rounded-xl px-4 py-2 text-xs">
            <div className="flex items-center gap-3">
              <VoiceWaveform levels={audioLevels} mode="speaking" />
              <span className="font-medium text-slate-900 dark:text-white">
                Reproduciendo respuesta de Pi en voz alta...
              </span>
            </div>
            <button
              type="button"
              onClick={onStopSpeaking}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <VolumeX className="h-3.5 w-3.5 text-amber-600" />
              <span>Silenciar</span>
            </button>
          </div>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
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
        className="border-t border-slate-200 bg-white/95 p-3 sm:px-5 lg:px-7 sm:py-3.5 dark:border-slate-800 dark:bg-slate-900"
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

        <div
          className={`pi-neon-card relative w-full rounded-xl p-2 transition-colors ${roleTheme.focusRing} ${
            isDraggingFiles ? 'ring-2 ring-blue-500 bg-blue-50/40 dark:bg-blue-950/30' : ''
          }`}
        >
          {showAtMenu && (
            <div
              role="listbox"
              aria-label="Conectores MCP disponibles"
              className="pi-neon-card absolute bottom-full left-0 right-0 z-30 mb-2 max-h-60 overflow-y-auto rounded-xl p-1.5 shadow-2xl"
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
                          insertMcpMentionAlias(cand.alias);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          selected
                            ? 'bg-cyan-500/15 text-slate-900 dark:bg-cyan-500/20 dark:text-white'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <McpBrandBadge server={cand.server} size="sm" />
                          <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300 shrink-0">
                            @{cand.alias}
                          </span>
                          <span className="truncate text-slate-600 dark:text-slate-300">
                            {cand.server.name}
                          </span>
                          <span
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                              isOnline
                                ? 'bg-emerald-500'
                                : cand.server.lastStatus === 'inactive'
                                  ? 'bg-rose-500'
                                  : 'bg-slate-400'
                            }`}
                          />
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

          {attachmentError && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
              <span>{attachmentError}</span>
              <button
                type="button"
                aria-label="Cerrar aviso de archivo"
                onClick={() => setAttachmentError(null)}
                className="p-0.5 hover:opacity-75"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1">
              {pendingAttachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewAttachment(att)}
                    className="flex items-center gap-1.5 text-left hover:opacity-80"
                    title={`Vista previa de ${att.name}`}
                  >
                    {att.kind === 'image' && att.previewDataUrl ? (
                      <img
                        src={att.previewDataUrl}
                        alt={att.name}
                        className="h-7 w-7 rounded object-cover shrink-0"
                      />
                    ) : att.kind === 'image' ? (
                      <ImageIcon className="h-3.5 w-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                    ) : att.kind === 'video' ? (
                      <VideoIcon className="h-3.5 w-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                    ) : att.kind === 'csv' ? (
                      <FileSpreadsheet className="h-3.5 w-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                    ) : att.kind === 'zip' ? (
                      <FileArchive className="h-3.5 w-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                    )}
                    <div className="min-w-0 max-w-[150px]">
                      <p className="truncate text-[11px] font-medium">{att.name}</p>
                      <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                        {att.kind.toUpperCase()}
                        {att.previewMeta ? ` · ${att.previewMeta}` : ''}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Quitar ${att.name}`}
                    onClick={() =>
                      setPendingAttachments((prev) =>
                        prev.filter((item) => item.id !== att.id),
                      )
                    }
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-rose-600 dark:hover:bg-slate-700 dark:hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={2}
            value={displayedDraft}
            onChange={(e) => {
              setDraft(e.target.value);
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
                  if (chosen) insertMcpMentionAlias(chosen.alias);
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
                handleSubmit();
              }
            }}
            placeholder={
              isDraggingFiles
                ? 'Suelta aquí imágenes, PDF, proyectos .ZIP, TXT o CSV...'
                : isGroupChatActive
                  ? `Escribe a la mesa grupal (${sessionRoles.map((r) => r.title).join(', ')}) o menciona un MCP con @...`
                  : `Escribe, dicta, menciona un MCP con @ o adjunta archivos / proyectos .ZIP para ${activeRole.title}...`
            }
            className="w-full resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />

          {isAttachingFiles && (
            <div className="mb-1.5 px-2 text-[11px] font-medium text-blue-700 dark:text-cyan-300">
              Procesando / subiendo archivo adjunto (los PDF grandes se transfieren por streaming sin límite de tamaño)...
            </div>
          )}

          {isGroupChatActive && !isStreaming && visibleMessages.length > 0 && onContinueGroupRound && (
            <div className="mb-1 flex justify-end px-1">
              <button
                type="button"
                onClick={onContinueGroupRound}
                title="Haz que los roles participantes dialoguen una ronda adicional entre ellos sobre el tema actual"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-900 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <MessagesSquare className="h-3 w-3" />
                <span>Continuar diálogo</span>
              </button>
            </div>
          )}

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <ComposerActionsSelector
                disabled={isStreaming || isAttachingFiles}
                onTriggerMcp={triggerAtMcpHelper}
                onAttachFile={() => fileInputRef.current?.click()}
                onOpenStudio={onOpenMediaStudio}
                onOpenWebIntegrate={onOpenWebAgentModal}
              />

              <ComposerModelSelector
                config={config}
                disabled={isStreaming}
                onUpdateConfig={onUpdateConfig}
              />

              <ComposerLanguageSelect
                value={config.voiceLanguage}
                onChange={(next) => onUpdateConfig({ voiceLanguage: next })}
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleListening}
                aria-label={isListening ? 'Detener dictado por voz' : 'Activar dictado por voz'}
                className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border px-3 sm:px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 touch-manipulation ${
                  isListening
                    ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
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

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 whitespace-nowrap shrink-0 touch-manipulation"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Detener</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    isAttachingFiles ||
                    (!displayedDraft.trim() && pendingAttachments.length === 0)
                  }
                  className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 touch-manipulation ${roleTheme.primaryButton}`}
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Enviar</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </form>

      {chatToolDrawer && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs"
          onClick={() => setChatToolDrawer(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-950"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {(['camera', 'github', 'cli'] as const).map((tab) => {
                  const active = chatToolDrawer === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setChatToolDrawer(tab)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-cyan-600'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab === 'camera' && <Camera className="h-3.5 w-3.5" />}
                      {tab === 'github' && <GitBranch className="h-3.5 w-3.5" />}
                      {tab === 'cli' && <Terminal className="h-3.5 w-3.5" />}
                      <span>
                        {tab === 'camera' ? 'Cámara visual' : tab === 'github' ? 'GitHub seguro' : 'PiAgentCLI'}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setChatToolDrawer(null)}
                className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                aria-label="Cerrar panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {chatToolDrawer === 'camera' && (
                <CameraAssistantPanel
                  config={config}
                  onUpdateConfig={onUpdateConfig}
                  onSpeakAlert={(text) => {
                    if (onSpeakAlert) onSpeakAlert(text);
                    else onSpeakMessage(text, `cam_${Date.now()}`);
                  }}
                  onAddMemory={(content, category, importance) => {
                    if (onAddMemory) onAddMemory(content, category, importance);
                    else onSaveMessageToMemory(content);
                  }}
                  onSendResearchToChat={(promptText) => {
                    setChatToolDrawer(null);
                    onSendMessage(promptText, 'text');
                  }}
                  onRequireAuth={onRequireAuth}
                />
              )}
              {chatToolDrawer === 'github' && (
                <GitHubSecurityPanel
                  onRequireAuth={onRequireAuth}
                  onSendToTeam={(summary) => {
                    setChatToolDrawer(null);
                    onSendMessage(summary, 'text');
                  }}
                />
              )}
              {chatToolDrawer === 'cli' && (
                <DesktopCliRunnerPanel
                  onLearnedMemories={onLearnedCliMemories}
                  onSendOutputToChat={(summary) => {
                    setChatToolDrawer(null);
                    onSendMessage(summary, 'text');
                  }}
                  onRequireAuth={onRequireAuth}
                />
              )}
            </div>
          </div>
        </div>
      )}

      <AttachmentPreviewModal
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
}
