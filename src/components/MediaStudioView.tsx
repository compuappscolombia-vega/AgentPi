import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  PauseCircle,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  MCP_SERVER_CATALOG,
  buildDefaultArgsFromToolSchema,
  buildMcpArgsFromPromptStudio,
  callMcpTool,
  classifyMcpToolEndpoint,
  connectMcpServer,
  createMcpServerProfile,
  extractMcpDiscoveredModels,
  formatMcpResponseOutputs,
  getCachedSpanishText,
  isGoogleFlowMcpTarget,
  logoutMcpOAuth,
  parseMcpCliCommand,
  readMcpResource,
  sortMcpToolsForStudio,
  startMcpOAuth,
  translateMcpTextsToSpanish,
  validateMcpInputClient,
  type McpCallResult,
  type McpConnectResult,
  type McpDiscoveredModelInfo,
  type McpEndpointMediaKind,
  type McpGraphicalEndpointMeta,
  type McpResourceDefinition,
  type McpResourceReadResult,
  type McpToolDefinition,
} from '../lib/mcpClient';
import {
  buildMcpMentionAlias,
  executeMcpChatMentions,
} from '../lib/mcpChatOrchestrator';
import {
  MCP_CREATIVE_WORKFLOWS,
  resolveMcpBrand,
} from '../lib/mcpBrandRegistry';
import { McpBrandBadge } from './McpBrandBadge';
import { McpServerRegistryView } from './McpServerRegistryView';
import {
  GRADIO_SPACE_PRESETS,
  MEDIA_ENGINE_CATALOG,
  MEDIA_SECRET_SUGGESTIONS,
  WEB_PLATFORM_CATALOG,
  checkEstudioBridgeHealth,
  createMediaConnectorProfile,
  createMediaGalleryItem,
  encodeImagesToGif,
  encodeVideoToGif,
  fetchFrameoModelsViaBackend,
  generateMediaViaBackend,
  importMediaUrlViaBackend,
  inspectExternalWebPlatform,
  inspectGradioSpace,
  pollMediaJobViaBackend,
  processImageToSticker,
  renderStoryboardToVideo,
  runGradioSpace,
  type FrameoModelInfo,
  type GifMotionEffect,
  type GradioEndpointInfo,
  type GradioSpacePreset,
} from '../lib/mediaStudioEngine';
import {
  assessModelMediaCapabilitiesSync,
  queryConfiguredModelMediaCapabilities,
  type ModelMediaCapabilityResult,
} from '../lib/webAgentEngine';
import type {
  AgentRole,
  ChatAttachment,
  GeneratedMediaItem,
  McpServerProfile,
  McpTransportType,
  MediaAuthMode,
  MediaConnectorProfile,
  MediaEngineType,
  MediaKind,
  PiControlConfig,
} from '../types/pi';

interface MediaStudioViewProps {
  config: PiControlConfig;
  gallery: GeneratedMediaItem[];
  isAuthenticated?: boolean;
  onRequireAuth?: (actionLabel: string) => boolean;
  onAddToGallery: (item: GeneratedMediaItem) => void;
  onRemoveFromGallery: (id: string) => void;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onSendAttachmentToChat: (attachment: ChatAttachment, suggestedPrompt?: string) => void;
}

type StudioTab = 'generate' | 'manual' | 'web' | 'mcp';
type ManualToolTab = 'sticker' | 'gif' | 'video';

function isSafeDisplayMediaUrl(url: string): boolean {
  return (
    url.startsWith('data:image/') ||
    url.startsWith('data:video/') ||
    url.startsWith('blob:') ||
    /^https?:\/\//i.test(url)
  );
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export function MediaStudioView({
  config,
  gallery,
  isAuthenticated,
  onRequireAuth,
  onAddToGallery,
  onRemoveFromGallery,
  onUpdateConfig,
  onSendAttachmentToChat,
}: MediaStudioViewProps) {
  const guardAuth = (actionLabel: string) =>
    !onRequireAuth || onRequireAuth(actionLabel);
  const [studioTab, setStudioTab] = useState<StudioTab>('generate');

  // --- Mode A: Universal Generator ---
  const initialEngine = config.activeMediaEngine || 'pollinations';
  const initialPreset =
    MEDIA_ENGINE_CATALOG.find((item) => item.engine === initialEngine) || MEDIA_ENGINE_CATALOG[0];
  const [targetKind, setTargetKind] = useState<MediaKind>('image');
  const [engine, setEngine] = useState<MediaEngineType>(initialPreset.engine);
  const [endpointUrl, setEndpointUrl] = useState(initialPreset.defaultUrl);
  const [model, setModel] = useState(initialPreset.defaultModel);
  const [secretEnvVar, setSecretEnvVar] = useState(initialPreset.defaultSecretEnvVar);
  const [authMode, setAuthMode] = useState<MediaAuthMode>(initialPreset.defaultAuthMode);
  const [bodyTemplate, setBodyTemplate] = useState(
    '{\n  "model": "{{model}}",\n  "prompt": "{{prompt}}",\n  "aspect_ratio": "{{aspectRatio}}"\n}',
  );
  const [outputPathHint, setOutputPathHint] = useState('');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<string>('1:1');
  const [durationSec, setDurationSec] = useState(5);
  const [frameoDurationSec, setFrameoDurationSec] = useState<string>('');
  const [frameoResolution, setFrameoResolution] = useState<string>('');
  const [frameoGenerateAudio, setFrameoGenerateAudio] = useState<boolean>(false);
  const [frameoModels, setFrameoModels] = useState<FrameoModelInfo[]>([]);
  const [frameoSkills, setFrameoSkills] = useState<unknown[]>([]);
  const [frameoTools, setFrameoTools] = useState<unknown[]>([]);
  const [frameoModelSearch, setFrameoModelSearch] = useState('');
  const [frameoNotice, setFrameoNotice] = useState<string | null>(null);
  const [loadingFrameoModels, setLoadingFrameoModels] = useState(false);
  const frameoAutoAttemptedRef = useRef(false);
  const [gifEffectOnGen, setGifEffectOnGen] = useState<GifMotionEffect>('zoom-in');
  const [autoStickerCutout, setAutoStickerCutout] = useState(true);
  const [referenceImageUrl, setReferenceImageUrl] = useState('');

  // Gradio inspection state
  const [gradioEndpoints, setGradioEndpoints] = useState<GradioEndpointInfo[]>([]);
  const [gradioInspectedUrl, setGradioInspectedUrl] = useState('');
  const [gradioFnName, setGradioFnName] = useState('/infer');
  const [gradioRawInputs, setGradioRawInputs] = useState('');
  const [isInspectingGradio, setIsInspectingGradio] = useState(false);

  // Estudio Bridge (Playwright Perchance) state
  const [bridgeResolution, setBridgeResolution] = useState<'512x512' | '512x768' | '768x512' | '768x768'>('512x512');
  const [bridgeFrames, setBridgeFrames] = useState(4);
  const [bridgeChecking, setBridgeChecking] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState<{
    ok: boolean;
    generator?: string;
    error?: string;
  } | null>(null);
  const [copiedBridgeCmd, setCopiedBridgeCmd] = useState(false);

  // Generation / polling status
  const [isGenerating, setIsGenerating] = useState(false);
  const [genStatusText, setGenStatusText] = useState('');
  const [genError, setGenError] = useState<string | null>(null);
  const [profileNameInput, setProfileNameInput] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const pollAbortRef = useRef(false);

  // --- Mode B: Local Manual Studio (Sticker / GIF / Video) ---
  const [manualTool, setManualTool] = useState<ManualToolTab>('sticker');
  const [manualSourceUrl, setManualSourceUrl] = useState('');
  const [manualSourceMime, setManualSourceMime] = useState('image/png');
  const [multiFrameUrls, setMultiFrameUrls] = useState<string[]>([]);
  const [manualProcessing, setManualProcessing] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Sticker controls
  const [stickerRemoveBg, setStickerRemoveBg] = useState(true);
  const [stickerAutoCorner, setStickerAutoCorner] = useState(true);
  const [stickerBgColor, setStickerBgColor] = useState('#ffffff');
  const [stickerTolerance, setStickerTolerance] = useState(38);
  const [stickerBorderSize, setStickerBorderSize] = useState(10);
  const [stickerBorderColor, setStickerBorderColor] = useState('#ffffff');
  const [stickerShape, setStickerShape] = useState<'free' | 'circle' | 'rounded' | 'hex'>('free');
  const [stickerCaption, setStickerCaption] = useState('');
  const [stickerFormat, setStickerFormat] = useState<'image/png' | 'image/webp'>('image/png');

  // GIF controls
  const [gifEffect, setGifEffect] = useState<GifMotionEffect>('zoom-in');
  const [gifFps, setGifFps] = useState(12);
  const [gifDuration, setGifDuration] = useState(2.5);
  const [gifStartSec, setGifStartSec] = useState(0);
  const [gifWidth, setGifWidth] = useState(384);
  const [gifCaption, setGifCaption] = useState('');

  // Video Storyboard controls
  const [videoMotion, setVideoMotion] = useState<'ken-burns' | 'pan' | 'static'>('ken-burns');
  const [videoSlideSec, setVideoSlideSec] = useState(2.5);
  const [videoCaption, setVideoCaption] = useState('');

  // --- Mode C: Embedded Web Platforms (No API) ---
  const [webUrl, setWebUrl] = useState(WEB_PLATFORM_CATALOG[0].url);
  const [activeWebLabel, setActiveWebLabel] = useState(WEB_PLATFORM_CATALOG[0].name);
  const [webInspecting, setWebInspecting] = useState(false);
  const [webSuspended, setWebSuspended] = useState(false);
  const [forceIframe, setForceIframe] = useState(false);
  const [webStatus, setWebStatus] = useState<{
    embeddable: boolean;
    isGradio: boolean;
    gradioEndpoints: number;
    reason: string;
    finalUrl: string;
  } | null>(null);
  const [webCaptureUrl, setWebCaptureUrl] = useState('');
  const [webImporting, setWebImporting] = useState(false);
  const [webPromptHelper, setWebPromptHelper] = useState('');
  const [copiedWebPrompt, setCopiedWebPrompt] = useState(false);

  // --- Mode D: MCP (Model Context Protocol) Multimedia Connectors ---
  const [mcpSubView, setMcpSubView] = useState<'register' | 'explore'>('register');
  const [mcpServerUrl, setMcpServerUrl] = useState(MCP_SERVER_CATALOG[0].serverUrl);
  const [mcpTransport, setMcpTransport] = useState<McpTransportType>(
    MCP_SERVER_CATALOG[0].transport,
  );
  const [mcpAuthMode, setMcpAuthMode] = useState<MediaAuthMode>(
    MCP_SERVER_CATALOG[0].authMode,
  );
  const [mcpSecretEnvVar, setMcpSecretEnvVar] = useState(
    MCP_SERVER_CATALOG[0].secretEnvVar,
  );
  const [mcpUseCorporateProxy, setMcpUseCorporateProxy] = useState(true);
  const [mcpProfileName, setMcpProfileName] = useState('');
  const [mcpSavedNotice, setMcpSavedNotice] = useState<string | null>(null);
  const [mcpConnecting, setMcpConnecting] = useState(false);
  const [mcpConnectResult, setMcpConnectResult] = useState<McpConnectResult | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpOAuthChallenge, setMcpOAuthChallenge] = useState<{
    serverUrl: string;
    resourceMetadataUrl?: string;
  } | null>(null);
  const [mcpStartingOAuth, setMcpStartingOAuth] = useState(false);
  const [mcpToolSearch, setMcpToolSearch] = useState('');
  const [mcpSelectedToolName, setMcpSelectedToolName] = useState('');
  const [mcpToolArgs, setMcpToolArgs] = useState<Record<string, unknown>>({});
  const [mcpRawJsonMode, setMcpRawJsonMode] = useState(false);
  const [mcpRawArgsText, setMcpRawArgsText] = useState('{}');
  const [mcpCalling, setMcpCalling] = useState(false);
  const [mcpCallResult, setMcpCallResult] = useState<McpCallResult | null>(null);
  const [mcpAutoAddToGallery, setMcpAutoAddToGallery] = useState(true);
  const [mcpTranslations, setMcpTranslations] = useState<Record<string, string>>({});
  const [mcpTranslating, setMcpTranslating] = useState(false);
  const [mcpShowOriginalLang, setMcpShowOriginalLang] = useState(false);
  const [mcpCopiedResponse, setMcpCopiedResponse] = useState(false);
  const [mcpDownloadedResponse, setMcpDownloadedResponse] = useState(false);
  const [showExplorerGflowGuide, setShowExplorerGflowGuide] = useState(false);
  const [copiedExplorerCmd, setCopiedExplorerCmd] = useState<string | null>(null);
  const [studioGenerateViaMcp, setStudioGenerateViaMcp] = useState(false);
  const [mcpConfigExpanded, setMcpConfigExpanded] = useState(false);
  const [mcpShowTechPanel, setMcpShowTechPanel] = useState(false);
  const [mcpModel, setMcpModel] = useState('');
  const [mcpResolution, setMcpResolution] = useState('');
  const [mcpGenerateAudio, setMcpGenerateAudio] = useState(false);
  const [mcpDiscoveredModels, setMcpDiscoveredModels] = useState<McpDiscoveredModelInfo[]>([]);
  const [mcpReadingResourceUri, setMcpReadingResourceUri] = useState<string | null>(null);
  const [mcpResourceResult, setMcpResourceResult] = useState<McpResourceReadResult | null>(null);
  const [mcpOrchestratingStatus, setMcpOrchestratingStatus] = useState<string | null>(null);

  const selectedPreset = useMemo(
    () => MEDIA_ENGINE_CATALOG.find((item) => item.engine === engine) || MEDIA_ENGINE_CATALOG[0],
    [engine],
  );

  const activePreview = gallery[0] || null;
  const savedMediaConnectors = config.savedMediaConnectors || [];
  const savedMcpServers = config.savedMcpServers || [];
  const savedMcpServersRef = useRef(savedMcpServers);
  savedMcpServersRef.current = savedMcpServers;

  const mcpUrlCheck = useMemo(
    () => validateMcpInputClient(mcpServerUrl, mcpTransport),
    [mcpServerUrl, mcpTransport],
  );

  const selectedMcpTool = useMemo<McpToolDefinition | null>(() => {
    const list = mcpConnectResult?.tools || [];
    return list.find((t) => t.name === mcpSelectedToolName) || list[0] || null;
  }, [mcpConnectResult, mcpSelectedToolName]);

  const graphicalMcpEndpoints = useMemo<McpGraphicalEndpointMeta[]>(
    () => sortMcpToolsForStudio(mcpConnectResult?.tools || []),
    [mcpConnectResult],
  );

  const selectedMcpEndpointMeta = useMemo<McpGraphicalEndpointMeta | null>(
    () => (selectedMcpTool ? classifyMcpToolEndpoint(selectedMcpTool) : null),
    [selectedMcpTool],
  );

  const filteredGraphicalMcpEndpoints = useMemo(() => {
    const q = mcpToolSearch.trim().toLowerCase();
    if (!q) return graphicalMcpEndpoints;
    return graphicalMcpEndpoints.filter(
      (ep) =>
        ep.displayTitle.toLowerCase().includes(q) ||
        ep.badgeLabel.toLowerCase().includes(q) ||
        ep.tool.name.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q),
    );
  }, [graphicalMcpEndpoints, mcpToolSearch]);

  const mcpModelChoices = useMemo<McpDiscoveredModelInfo[]>(() => {
    const map = new Map<string, McpDiscoveredModelInfo>();
    for (const m of mcpDiscoveredModels) {
      map.set(m.id, m);
    }
    for (const id of selectedMcpEndpointMeta?.modelOptions || []) {
      if (!map.has(id)) {
        const inferredKind: McpDiscoveredModelInfo['kind'] =
          /(?:veo|sora|kling|runway|luma|wan|video|t2v|i2v)/i.test(id)
            ? 'video'
            : /(?:imagen|flux|nano|dall|sdxl|image)/i.test(id)
              ? 'image'
              : 'all';
        map.set(id, { id, name: id, kind: inferredKind });
      }
    }
    const all = Array.from(map.values());
    if (targetKind === 'video') {
      const videoCompatible = all.filter((m) => m.kind === 'video' || m.kind === 'all');
      return videoCompatible.length > 0 ? videoCompatible : all;
    }
    if (targetKind === 'image' || targetKind === 'sticker' || targetKind === 'gif') {
      const imgCompatible = all.filter((m) => m.kind === 'image' || m.kind === 'all');
      return imgCompatible.length > 0 ? imgCompatible : all;
    }
    return all;
  }, [mcpDiscoveredModels, selectedMcpEndpointMeta, targetKind]);

  const selectedMcpModelMeta = useMemo<McpDiscoveredModelInfo | null>(
    () => mcpModelChoices.find((m) => m.id === mcpModel.trim()) || null,
    [mcpModelChoices, mcpModel],
  );

  const selectedFrameoModel = useMemo<FrameoModelInfo | null>(
    () => frameoModels.find((fm) => fm.id === model.trim()) || null,
    [frameoModels, model],
  );

  const [mediaCapability, setMediaCapability] = useState<ModelMediaCapabilityResult>(() =>
    assessModelMediaCapabilitiesSync({
      config,
      studioEngine: initialPreset.engine,
      studioModel: initialPreset.defaultModel,
      studioEndpointUrl: initialPreset.defaultUrl,
      studioSecretEnvVar: initialPreset.defaultSecretEnvVar,
    }),
  );
  const [probingCapability, setProbingCapability] = useState(false);

  useEffect(() => {
    const syncCap = assessModelMediaCapabilitiesSync({
      config,
      studioEngine: engine,
      studioModel: model,
      studioEndpointUrl: endpointUrl,
      studioSecretEnvVar: secretEnvVar,
      gradioFnName,
      gradioEndpoints,
      frameoModel: selectedFrameoModel,
      frameoModels,
    });
    setMediaCapability(syncCap);

    const controller = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setProbingCapability(true);
      void queryConfiguredModelMediaCapabilities({
        config,
        studioEngine: engine,
        studioModel: model,
        studioEndpointUrl: endpointUrl,
        studioSecretEnvVar: secretEnvVar,
        gradioFnName,
        gradioEndpoints,
        frameoModel: selectedFrameoModel,
        frameoModels,
        signal: controller.signal,
      })
        .then((res) => {
          if (!cancelled) setMediaCapability(res);
        })
        .finally(() => {
          if (!cancelled) setProbingCapability(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    config,
    engine,
    model,
    endpointUrl,
    secretEnvVar,
    gradioFnName,
    gradioEndpoints,
    selectedFrameoModel,
    frameoModels,
  ]);

  const filteredFrameoModels = useMemo(() => {
    const q = frameoModelSearch.trim().toLowerCase();
    if (!q) return frameoModels;
    return frameoModels.filter((fm) => {
      const haystack = [
        fm.id,
        fm.name || '',
        fm.description || '',
        fm.type || '',
        ...(fm.skills || []),
        ...(fm.tools || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [frameoModels, frameoModelSearch]);

  useEffect(() => {
    return () => {
      pollAbortRef.current = true;
    };
  }, []);

  const mcpTr = (raw?: string): string => {
    const clean = (raw || '').trim();
    if (!clean) return '';
    if (mcpShowOriginalLang) return clean;
    return mcpTranslations[clean] || getCachedSpanishText(clean) || clean;
  };

  useEffect(() => {
    const candidates: string[] = [];
    if (mcpConnectResult?.ok && mcpConnectResult.tools.length > 0) {
      for (const tool of mcpConnectResult.tools.slice(0, 20)) {
        if (tool.description?.trim()) candidates.push(tool.description.trim());
      }
    }
    if (selectedMcpTool) {
      if (selectedMcpTool.description?.trim()) {
        candidates.push(selectedMcpTool.description.trim());
      }
      for (const prop of Object.values(selectedMcpTool.inputSchema?.properties || {})) {
        if (prop.description?.trim()) {
          candidates.push(prop.description.trim());
        }
      }
    }
    if (mcpCallResult?.textOutputs?.length) {
      const formatted = formatMcpResponseOutputs(mcpCallResult.textOutputs).formattedText;
      if (formatted && formatted.length <= 3800) {
        candidates.push(formatted);
      } else {
        for (const t of mcpCallResult.textOutputs.slice(0, 4)) {
          if (t.trim() && t.trim().length <= 3800) candidates.push(t.trim());
        }
      }
    }

    const unique = Array.from(new Set(candidates)).filter(Boolean);
    if (unique.length === 0) return;

    let cancelled = false;
    setMcpTranslating(true);
    void translateMcpTextsToSpanish(unique)
      .then((map) => {
        if (cancelled || Object.keys(map).length === 0) return;
        setMcpTranslations((prev) => ({ ...prev, ...map }));
      })
      .finally(() => {
        if (!cancelled) setMcpTranslating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mcpCallResult, mcpConnectResult, selectedMcpTool]);

  const applyFrameoModelSelection = (fm: FrameoModelInfo) => {
    setModel(fm.id);
    if (fm.resolutions && fm.resolutions.length > 0) {
      if (!frameoResolution || !fm.resolutions.includes(frameoResolution)) {
        setFrameoResolution(fm.resolutions[0]);
      }
    } else {
      setFrameoResolution('');
    }
    if (fm.aspect_ratios && fm.aspect_ratios.length > 0) {
      if (!aspectRatio || aspectRatio === 'auto' || !fm.aspect_ratios.includes(aspectRatio)) {
        setAspectRatio(fm.aspect_ratios[0]);
      }
    }
    if (fm.durations && fm.durations.length > 0) {
      const currentDur = Number(frameoDurationSec);
      if (!frameoDurationSec || !Number.isFinite(currentDur) || !fm.durations.includes(currentDur)) {
        setFrameoDurationSec(String(fm.durations[0]));
      }
    } else if (fm.type && /image/i.test(fm.type) && !/video/i.test(fm.type)) {
      setFrameoDurationSec('');
    }
    if (typeof fm.supports_audio === 'boolean') {
      setFrameoGenerateAudio(fm.supports_audio);
    }
  };

  const applyGradioSpacePreset = (preset: GradioSpacePreset) => {
    setEndpointUrl(preset.spaceUrl);
    setGradioFnName(preset.fnName);
    setGradioEndpoints([]);
    setGradioInspectedUrl('');
    setGradioRawInputs('');
    setGenError(null);
  };

  const handleSelectTargetKind = (nextKind: MediaKind) => {
    setTargetKind(nextKind);
    setGenError(null);
    if (studioGenerateViaMcp && mcpConnectResult?.ok && graphicalMcpEndpoints.length > 0) {
      const pickEndpointForKind = (): McpGraphicalEndpointMeta | undefined => {
        if (nextKind === 'video') {
          return (
            graphicalMcpEndpoints.find((ep) => ep.kind === 'video') ||
            graphicalMcpEndpoints.find((ep) =>
              /generate_and_wait|generate_media/i.test(ep.tool.name),
            ) ||
            graphicalMcpEndpoints.find((ep) => ep.isMediaGenerator)
          );
        }
        return (
          graphicalMcpEndpoints.find((ep) => ep.kind === nextKind) ||
          graphicalMcpEndpoints.find((ep) => ep.kind === 'image') ||
          graphicalMcpEndpoints.find((ep) =>
            /generate_and_wait|generate_media/i.test(ep.tool.name),
          ) ||
          graphicalMcpEndpoints.find((ep) => ep.isMediaGenerator)
        );
      };
      const matchedEp = pickEndpointForKind();
      if (matchedEp) {
        const meta = matchedEp;
        setMcpSelectedToolName(matchedEp.tool.name);
        // Auto-select compatible MCP model for image vs video
        const candidatePool = [
          ...mcpDiscoveredModels,
          ...meta.modelOptions
            .filter((id) => !mcpDiscoveredModels.some((m) => m.id === id))
            .map((id) => ({
              id,
              name: id,
              kind: (/(?:veo|sora|kling|runway|luma|wan|video)/i.test(id)
                ? 'video'
                : 'image') as McpDiscoveredModelInfo['kind'],
            })),
        ];
        const preferredModel =
          nextKind === 'video'
            ? candidatePool.find((m) => m.kind === 'video') || candidatePool[0]
            : candidatePool.find((m) => m.kind === 'image') || candidatePool[0];
        if (preferredModel) {
          setMcpModel(preferredModel.id);
        }
      }
      return;
    }
    if (engine === 'gradio') {
      const normalizedCur = endpointUrl.trim().replace(/\/+$/, '').toLowerCase();
      const matchedPreset = GRADIO_SPACE_PRESETS.find(
        (p) => p.spaceUrl.toLowerCase() === normalizedCur,
      );
      if (nextKind === 'video' && (!normalizedCur || matchedPreset?.kind === 'image')) {
        const videoPreset = GRADIO_SPACE_PRESETS.find((p) => p.kind === 'video');
        if (videoPreset) applyGradioSpacePreset(videoPreset);
      } else if (nextKind !== 'video' && matchedPreset?.kind === 'video') {
        const imgPreset = GRADIO_SPACE_PRESETS.find((p) => p.kind === 'image');
        if (imgPreset) applyGradioSpacePreset(imgPreset);
      }
    }
  };

  const handleSelectEnginePreset = (nextEngine: MediaEngineType) => {
    const preset = MEDIA_ENGINE_CATALOG.find((p) => p.engine === nextEngine);
    setEngine(nextEngine);
    onUpdateConfig({ activeMediaEngine: nextEngine });
    setGenError(null);
    setFrameoNotice(null);
    if (nextEngine === 'frameo') {
      if (frameoModels.length === 0) {
        frameoAutoAttemptedRef.current = false;
      }
      setAspectRatio('auto');
    } else if (aspectRatio === 'auto') {
      setAspectRatio('1:1');
    }
    if (preset) {
      setEndpointUrl(preset.defaultUrl);
      setModel(preset.defaultModel);
      setSecretEnvVar(preset.defaultSecretEnvVar);
      setAuthMode(preset.defaultAuthMode);
      if (preset.defaultBodyTemplate) {
        setBodyTemplate(preset.defaultBodyTemplate);
      }
      if (nextEngine === 'gradio') {
        if (targetKind === 'video') {
          const videoPreset = GRADIO_SPACE_PRESETS.find((p) => p.kind === 'video');
          if (videoPreset) {
            applyGradioSpacePreset(videoPreset);
          } else {
            setGradioFnName(preset.defaultModel || '/infer');
          }
        } else {
          setGradioFnName(preset.defaultModel || '/infer');
          setGradioEndpoints([]);
          setGradioInspectedUrl('');
          setGradioRawInputs('');
        }
      }
    }
  };

  const handleLoadConnectorProfile = (profile: MediaConnectorProfile) => {
    setEngine(profile.engine);
    setTargetKind(profile.kind);
    setEndpointUrl(profile.endpointUrl);
    setModel(profile.model);
    setSecretEnvVar(profile.secretEnvVar || 'NONE');
    setAuthMode(profile.authMode || 'bearer');
    if (profile.bodyTemplate) setBodyTemplate(profile.bodyTemplate);
    if (profile.outputPathHint) setOutputPathHint(profile.outputPathHint);
    if (profile.gradioFnName) setGradioFnName(profile.gradioFnName);
    onUpdateConfig({ activeMediaEngine: profile.engine });
  };

  const handleSaveConnectorProfile = () => {
    const profile = createMediaConnectorProfile({
      name: profileNameInput || `${selectedPreset.label.split(' ')[0]} · ${model}`,
      engine,
      kind: targetKind,
      endpointUrl,
      model,
      secretEnvVar,
      authMode,
      bodyTemplate,
      outputPathHint,
      gradioFnName: engine === 'gradio' ? gradioFnName : undefined,
    });
    onUpdateConfig({
      savedMediaConnectors: [profile, ...savedMediaConnectors].slice(0, 20),
    });
    setProfileNameInput('');
    setSavedNotice('Plataforma guardada');
    window.setTimeout(() => setSavedNotice(null), 2000);
  };

  const handleDeleteConnectorProfile = (id: string) => {
    onUpdateConfig({
      savedMediaConnectors: savedMediaConnectors.filter((p) => p.id !== id),
    });
  };

  const handleCheckEstudioBridge = async () => {
    if (!guardAuth('comprobar el puente local Estudio Bridge')) return;
    setBridgeChecking(true);
    setGenError(null);
    try {
      const res = await checkEstudioBridgeHealth(endpointUrl.trim() || 'http://127.0.0.1:8787');
      setBridgeStatus({
        ok: Boolean(res.ok),
        generator: res.generator,
        error: res.error,
      });
    } catch (err) {
      setBridgeStatus({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo conectar con http://127.0.0.1:8787',
      });
    } finally {
      setBridgeChecking(false);
    }
  };

  const pickPreferredGradioEndpoint = (
    list: GradioEndpointInfo[],
    kind: MediaKind,
    currentFn?: string,
  ): GradioEndpointInfo | undefined => {
    if (list.length === 0) return undefined;
    if (currentFn && list.some((e) => e.name === currentFn)) {
      const exact = list.find((e) => e.name === currentFn)!;
      if (kind !== 'video' || exact.outputKind === 'video' || !list.some((e) => e.outputKind === 'video')) {
        return exact;
      }
    }
    if (kind === 'video') {
      return (
        list.find(
          (e) =>
            e.outputKind === 'video' &&
            /text_to_video|t2v|video|infer|generate|predict/i.test(e.name),
        ) ||
        list.find((e) => e.outputKind === 'video') ||
        list.find((e) => /text_to_video|t2v|video|infer|generate|predict/i.test(e.name)) ||
        list[0]
      );
    }
    return list.find((e) => /infer|generate|predict|txt2/i.test(e.name)) || list[0];
  };

  const handleInspectGradio = async () => {
    if (!guardAuth('inspeccionar un Space de Gradio')) return;
    if (!endpointUrl.trim()) return;
    setIsInspectingGradio(true);
    setGenError(null);
    try {
      const res = await inspectGradioSpace(endpointUrl.trim(), secretEnvVar);
      if (!res.ok) {
        throw new Error(res.error || 'No se pudo inspeccionar el Space Gradio.');
      }
      const list = res.endpoints || [];
      const resolvedUrl = res.spaceUrl || endpointUrl.trim();
      setGradioEndpoints(list);
      setGradioInspectedUrl(resolvedUrl);
      if (list.length > 0) {
        const preferred = pickPreferredGradioEndpoint(list, targetKind, gradioFnName);
        if (preferred) setGradioFnName(preferred.name);
        setEndpointUrl(resolvedUrl);
      }
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Error al inspeccionar Space Gradio.');
    } finally {
      setIsInspectingGradio(false);
    }
  };

  const handleFetchFrameoModels = async (silent = false) => {
    if (!silent && !guardAuth('consultar los modelos en vivo de Frameo')) return;
    setLoadingFrameoModels(true);
    if (!silent) {
      setGenError(null);
    }
    setFrameoNotice(null);
    try {
      const activeProxyUrl = config.proxyEnabled
        ? (config.corporateProxyUrl || '').trim() || undefined
        : undefined;
      const res = await fetchFrameoModelsViaBackend({
        baseUrl: endpointUrl.trim() || undefined,
        secretEnvVar: secretEnvVar || 'FRAMEO_API_KEY',
        proxyEnabled: Boolean(config.proxyEnabled),
        proxyUrl: activeProxyUrl,
        customHeaderName: config.webserviceHeaderName,
        customHeaderValue: config.webserviceHeaderValue,
        customHeaders: config.proxyAuthHeaders,
      });
      if (!res.ok) {
        throw new Error(res.error || 'No se pudieron obtener los modelos de Frameo.');
      }
      const list = Array.isArray(res.models) ? res.models : [];
      const skills = Array.isArray(res.skills) ? res.skills : [];
      const tools = Array.isArray(res.tools) ? res.tools : [];
      setFrameoModels(list);
      setFrameoSkills(skills);
      setFrameoTools(tools);
      setFrameoNotice(
        list.length > 0
          ? `${list.length} modelo${list.length === 1 ? '' : 's'} cargado${list.length === 1 ? '' : 's'} en vivo desde Frameo (${res.baseUrl || 'https://api.frameo.ai/v1'}). Elige cualquiera para configurar sus opciones.`
          : 'Frameo respondió correctamente sin modelos listados todavía; puedes escribir el ID manualmente.',
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error consultando /v1/models en Frameo.';
      if (silent) {
        setFrameoNotice(msg);
      } else {
        setGenError(msg);
      }
    } finally {
      setLoadingFrameoModels(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated === false) return;
    if (engine === 'frameo' && frameoModels.length === 0 && !frameoAutoAttemptedRef.current) {
      frameoAutoAttemptedRef.current = true;
      void handleFetchFrameoModels(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, isAuthenticated]);

  const finalizeGeneratedAsset = async (raw: {
    dataUrl: string;
    mimeType: string;
    sourceUrl?: string;
    width?: number;
    height?: number;
    engineLabel: string;
    usedPrompt: string;
  }) => {
    let finalDataUrl = raw.dataUrl;
    let finalMime = raw.mimeType;
    let finalKind: MediaKind = raw.mimeType.startsWith('video/')
      ? 'video'
      : raw.mimeType === 'image/gif'
        ? 'gif'
        : targetKind === 'sticker'
          ? 'sticker'
          : 'image';

    // Auto post-processing when user chose Sticker or GIF on an image/video engine
    if (targetKind === 'sticker' && finalMime.startsWith('image/') && autoStickerCutout) {
      setGenStatusText('Recortando fondo y aplicando borde die-cut...');
      const processed = await processImageToSticker(finalDataUrl, {
        removeBackground: true,
        tolerance: 36,
        borderSize: 10,
        borderColorHex: '#ffffff',
        shape: 'free',
        format: 'image/png',
        size: 512,
      });
      finalDataUrl = processed.dataUrl;
      finalMime = processed.mimeType;
      finalKind = 'sticker';
    } else if (targetKind === 'gif' && finalMime !== 'image/gif') {
      setGenStatusText('Codificando GIF animado binario...');
      if (finalMime.startsWith('video/')) {
        const gifRes = await encodeVideoToGif(finalDataUrl, {
          durationSec: 3.5,
          fps: 10,
          width: 360,
        });
        finalDataUrl = gifRes.dataUrl;
      } else {
        const gifRes = await encodeImagesToGif([finalDataUrl], {
          effect: gifEffectOnGen,
          fps: 12,
          durationSec: 2.4,
          width: 384,
        });
        finalDataUrl = gifRes.dataUrl;
      }
      finalMime = 'image/gif';
      finalKind = 'gif';
    }

    const item = createMediaGalleryItem({
      kind: finalKind,
      title: raw.usedPrompt.slice(0, 42) || 'Creación PiAgent',
      prompt: raw.usedPrompt,
      engineLabel: raw.engineLabel,
      mimeType: finalMime,
      dataUrl: finalDataUrl,
      sourceUrl: raw.sourceUrl,
      width: raw.width,
      height: raw.height,
    });
    onAddToGallery(item);
    setManualSourceUrl(finalDataUrl);
    setManualSourceMime(finalMime);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardAuth('generar contenido multimedia en Estudio')) return;

    if (studioGenerateViaMcp) {
      if (!mcpConnectResult?.ok || !selectedMcpTool) {
        setGenError('Conecta primero un servidor MCP o selecciona uno guardado para generar por MCP.');
        return;
      }
      if (selectedMcpEndpointMeta?.supportsPrompt && !prompt.trim()) {
        setGenError('Escribe lo que deseas generar en el cuadro de prompt.');
        return;
      }
      setIsGenerating(true);
      setGenError(null);
      setGenStatusText(
        `Generando ${selectedMcpEndpointMeta?.badgeLabel || 'contenido'} vía MCP (${selectedMcpEndpointMeta?.displayTitle || selectedMcpTool.name})...`,
      );
      try {
        const autoArgs = buildMcpArgsFromPromptStudio({
          tool: selectedMcpTool,
          prompt,
          negativePrompt,
          aspectRatio,
          durationSec,
          referenceImageUrl,
          model: mcpModel,
          resolution: mcpResolution,
          generateAudio: mcpGenerateAudio,
          baseArgs: mcpToolArgs,
        });
        const ok = await handleCallMcpTool(autoArgs);
        if (!ok) {
          setGenError('No se pudo completar la generación en el servidor MCP.');
        }
      } finally {
        setIsGenerating(false);
        setGenStatusText('');
      }
      return;
    }

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || isGenerating) return;
    if (targetKind === 'video' && !mediaCapability.supportsVideo) {
      setGenError(
        mediaCapability.videoReason ||
          'El modelo o motor seleccionado no soporta generación de video.',
      );
      return;
    }

    pollAbortRef.current = false;
    setIsGenerating(true);
    setGenError(null);
    setGenStatusText(`Conectando con ${selectedPreset.label}...`);

    try {
      if (engine === 'gradio') {
        const trimmedSpaceUrl = endpointUrl.trim();
        let activeEndpoints = gradioEndpoints;
        let chosenFn = gradioFnName.trim();

        if (!gradioRawInputs.trim() && (activeEndpoints.length === 0 || gradioInspectedUrl !== trimmedSpaceUrl)) {
          setGenStatusText('Detectando parámetros del Space Gradio...');
          const insp = await inspectGradioSpace(trimmedSpaceUrl, secretEnvVar);
          if (insp.ok && insp.endpoints && insp.endpoints.length > 0) {
            activeEndpoints = insp.endpoints;
            setGradioEndpoints(insp.endpoints);
            setGradioInspectedUrl(insp.spaceUrl || trimmedSpaceUrl);
            const preferred = pickPreferredGradioEndpoint(insp.endpoints, targetKind, chosenFn);
            if (preferred) {
              chosenFn = preferred.name;
              setGradioFnName(preferred.name);
            }
          }
        }

        const activeEp =
          activeEndpoints.find((ep) => ep.name === chosenFn) ||
          pickPreferredGradioEndpoint(activeEndpoints, targetKind);
        if (activeEp && activeEp.name !== chosenFn) {
          chosenFn = activeEp.name;
          setGradioFnName(activeEp.name);
        }

        if (targetKind === 'video' && activeEp?.outputKind === 'image') {
          throw new Error(
            `El Space conectado (${trimmedSpaceUrl} → ${activeEp.name}) solo genera imágenes, no videos. Pulsa "LTX-Video Distilled (Video)" o "Wan 2.1 (Video)" arriba para generar video.`,
          );
        }

        let parsedInputs: unknown[] = [cleanPrompt];
        if (gradioRawInputs.trim()) {
          const parsed = JSON.parse(gradioRawInputs.trim());
          parsedInputs = Array.isArray(parsed) ? parsed : [parsed];
        } else if (activeEp && activeEp.parameters.length > 0) {
          const refImg = referenceImageUrl.trim();
          const videoDims =
            aspectRatio === '16:9'
              ? { w: 704, h: 448 }
              : aspectRatio === '9:16'
                ? { w: 448, h: 704 }
                : targetKind === 'video'
                  ? { w: 512, h: 512 }
                  : { w: 1024, h: 1024 };

          parsedInputs = activeEp.parameters.map((p, idx) => {
            const key = `${p.name} ${p.label || ''}`.toLowerCase();
            if (/negative/.test(key)) {
              return negativePrompt.trim() || (typeof p.defaultValue === 'string' ? p.defaultValue : '');
            }
            if (idx === 0 || /prompt/.test(key)) return cleanPrompt;
            if (Array.isArray(p.enumValues) && p.enumValues.length > 0) {
              if (refImg && p.enumValues.includes('image-to-video')) return 'image-to-video';
              if (p.enumValues.includes('text-to-video')) return 'text-to-video';
            }
            if (/mode|task/.test(key) && typeof p.defaultValue === 'string') {
              if (refImg && /video/.test(p.defaultValue)) return 'image-to-video';
              if (/image-to-video/i.test(p.defaultValue) && !refImg) return 'text-to-video';
            }
            if (/input_image|image_n|init_image|start_image/.test(key)) {
              return refImg || null;
            }
            if (/duration/.test(key)) {
              return Math.max(0.5, Math.min(8.5, durationSec || 3));
            }
            if (/\bwidth\b|width_ui/.test(key)) return videoDims.w;
            if (/\bheight\b|height_ui/.test(key)) return videoDims.h;
            if (p.hasDefault && p.defaultValue !== undefined) {
              return p.defaultValue;
            }
            if (p.type === 'number' || p.type === 'integer') return 0;
            if (p.type === 'boolean') return true;
            return '';
          });
        }

        setGenStatusText(
          targetKind === 'video'
            ? `Generando video en Space Gradio (${chosenFn || '/text_to_video'})...`
            : `Generando en Space Gradio (${chosenFn || '/infer'})...`,
        );

        const gRes = await runGradioSpace({
          spaceUrl: trimmedSpaceUrl,
          fnName: chosenFn,
          inputs: parsedInputs,
          secretEnvVar,
          kind: targetKind,
        });
        if (!gRes.ok || !gRes.dataUrl) {
          throw new Error(gRes.error || 'El Space de Gradio no devolvió resultado.');
        }
        if (targetKind === 'video' && !String(gRes.mimeType || '').startsWith('video/')) {
          throw new Error(
            `El Space de Gradio devolvió ${gRes.mimeType || 'una imagen'} en lugar de un video. Cambia a "LTX-Video Distilled (Video)" o "Wan 2.1 (Video)".`,
          );
        }
        await finalizeGeneratedAsset({
          dataUrl: gRes.dataUrl,
          mimeType: gRes.mimeType || 'image/png',
          sourceUrl: gRes.sourceUrl,
          engineLabel: gRes.engineLabel || 'Gradio Space',
          usedPrompt: cleanPrompt,
        });
        return;
      }

      if (engine === 'frameo' && !model.trim()) {
        throw new Error(
          'Selecciona uno de los modelos disponibles de Frameo o escribe su ID exacto antes de generar.',
        );
      }

      const activeProxyUrl = config.proxyEnabled
        ? (config.corporateProxyUrl || '').trim() || undefined
        : undefined;

      const parsedFrameoDur = Number(frameoDurationSec.trim());
      const frameoPayloadOptions =
        engine === 'frameo'
          ? {
              aspectRatio: aspectRatio && aspectRatio !== 'auto' ? aspectRatio : undefined,
              durationSec:
                frameoDurationSec.trim() && Number.isFinite(parsedFrameoDur) && parsedFrameoDur > 0
                  ? parsedFrameoDur
                  : undefined,
              resolution: frameoResolution.trim() || undefined,
              generateAudio:
                selectedFrameoModel?.supports_audio === false
                  ? undefined
                  : targetKind === 'video' || selectedFrameoModel?.supports_audio
                    ? frameoGenerateAudio
                    : undefined,
            }
          : engine === 'perchance-bridge'
            ? {
                resolution: bridgeResolution,
                frames: targetKind === 'gif' ? bridgeFrames : undefined,
              }
            : {
                aspectRatio,
                durationSec,
              };

      const genRes = await generateMediaViaBackend({
        engine,
        kind: targetKind,
        prompt: cleanPrompt,
        negativePrompt: negativePrompt.trim() || undefined,
        endpointUrl: endpointUrl.trim() || undefined,
        model: model.trim() || undefined,
        ...frameoPayloadOptions,
        secretEnvVar,
        authMode,
        bodyTemplate:
          engine === 'custom-rest' || engine === 'comfyui' ? bodyTemplate : undefined,
        outputPathHint: outputPathHint.trim() || undefined,
        imageInputDataUrl: referenceImageUrl || undefined,
        proxyEnabled: Boolean(config.proxyEnabled),
        proxyUrl: activeProxyUrl,
        customHeaderName: config.webserviceHeaderName,
        customHeaderValue: config.webserviceHeaderValue,
        customHeaders: config.proxyAuthHeaders,
      });

      if (!genRes.ok) {
        throw new Error(genRes.error || 'No se pudo generar el contenido multimedia.');
      }

      if (genRes.status === 'processing' && genRes.pollUrl) {
        setGenStatusText('Trabajo en cola en la plataforma externa. Esperando resultado...');
        let finished = false;
        const maxAttempts = engine === 'frameo' ? 60 : 45;
        const pollDelayMs = engine === 'frameo' ? 3500 : 2500;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (pollAbortRef.current) return;
          await new Promise((r) => setTimeout(r, pollDelayMs));
          const pRes = await pollMediaJobViaBackend({
            engine,
            kind: targetKind,
            pollUrl: genRes.pollUrl,
            secretEnvVar,
            authMode,
            outputPathHint: outputPathHint.trim() || undefined,
            proxyEnabled: Boolean(config.proxyEnabled),
            proxyUrl: activeProxyUrl,
            customHeaderName: config.webserviceHeaderName,
            customHeaderValue: config.webserviceHeaderValue,
            customHeaders: config.proxyAuthHeaders,
          });
          if (!pRes.ok) {
            throw new Error(pRes.error || 'Error consultando el progreso de generación.');
          }
          if (pRes.status === 'completed' && (pRes.dataUrl || pRes.sourceUrl)) {
            await finalizeGeneratedAsset({
              dataUrl: pRes.dataUrl || pRes.sourceUrl || '',
              mimeType: pRes.mimeType || (targetKind === 'video' ? 'video/mp4' : 'image/png'),
              sourceUrl: pRes.sourceUrl,
              engineLabel: genRes.engineLabel || engine,
              usedPrompt: cleanPrompt,
            });
            finished = true;
            break;
          }
          setGenStatusText(
            `Procesando en ${genRes.engineLabel || engine} (${attempt + 1}/${maxAttempts})...`,
          );
        }
        if (!finished) {
          throw new Error('La plataforma sigue procesando tras el tiempo de espera.');
        }
        return;
      }

      if (!genRes.dataUrl && !genRes.sourceUrl) {
        throw new Error('La plataforma no devolvió archivo multimedia.');
      }

      await finalizeGeneratedAsset({
        dataUrl: genRes.dataUrl || genRes.sourceUrl || '',
        mimeType: genRes.mimeType || (targetKind === 'video' ? 'video/mp4' : 'image/png'),
        sourceUrl: genRes.sourceUrl,
        width: genRes.width,
        height: genRes.height,
        engineLabel: genRes.engineLabel || selectedPreset.label,
        usedPrompt: cleanPrompt,
      });
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Error generando multimedia.');
    } finally {
      setIsGenerating(false);
      setGenStatusText('');
    }
  };

  // --- Mode B handlers ---
  const handleManualFileUpload = async (file: File) => {
    setManualError(null);
    try {
      const dataUrl = await fileToDataUrl(file);
      setManualSourceUrl(dataUrl);
      setManualSourceMime(file.type || (file.name.endsWith('.mp4') ? 'video/mp4' : 'image/png'));
      if (file.type.startsWith('video/')) {
        setManualTool('gif');
      } else {
        setMultiFrameUrls((prev) => [dataUrl, ...prev].slice(0, 12));
      }
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Error cargando archivo.');
    }
  };

  const handleRunManualSticker = async () => {
    if (!guardAuth('procesar un sticker en el taller manual')) return;
    if (!manualSourceUrl || manualSourceMime.startsWith('video/')) {
      setManualError('Selecciona o sube una imagen para convertirla en Sticker.');
      return;
    }
    setManualProcessing(true);
    setManualError(null);
    try {
      const out = await processImageToSticker(manualSourceUrl, {
        removeBackground: stickerRemoveBg,
        tolerance: stickerTolerance,
        bgColorHex: stickerAutoCorner ? undefined : stickerBgColor,
        borderSize: stickerBorderSize,
        borderColorHex: stickerBorderColor,
        shape: stickerShape,
        captionText: stickerCaption,
        format: stickerFormat,
        size: 512,
      });
      onAddToGallery(
        createMediaGalleryItem({
          kind: 'sticker',
          title: stickerCaption.trim() || 'Sticker Die-Cut',
          prompt: stickerCaption.trim() || 'Sticker procesado manualmente',
          engineLabel: 'Taller Manual Canvas',
          mimeType: out.mimeType,
          dataUrl: out.dataUrl,
          width: out.width,
          height: out.height,
        }),
      );
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'No se pudo crear el sticker.');
    } finally {
      setManualProcessing(false);
    }
  };

  const handleRunManualGif = async () => {
    if (!guardAuth('codificar un GIF animado')) return;
    setManualProcessing(true);
    setManualError(null);
    try {
      let out: { dataUrl: string; width: number; height: number; frameCount: number };
      if (manualSourceMime.startsWith('video/') && manualSourceUrl) {
        out = await encodeVideoToGif(manualSourceUrl, {
          startSec: gifStartSec,
          durationSec: gifDuration,
          fps: gifFps,
          width: gifWidth,
        });
      } else {
        const frames =
          gifEffect === 'sequence' && multiFrameUrls.length > 0
            ? multiFrameUrls
            : manualSourceUrl
              ? [manualSourceUrl]
              : multiFrameUrls;
        out = await encodeImagesToGif(frames, {
          effect: gifEffect,
          fps: gifFps,
          durationSec: gifDuration,
          width: gifWidth,
          captionText: gifCaption,
        });
      }

      onAddToGallery(
        createMediaGalleryItem({
          kind: 'gif',
          title: gifCaption.trim() || `GIF (${out.frameCount} frames)`,
          prompt: gifCaption.trim() || `GIF animado ${gifEffect}`,
          engineLabel: 'Codificador GIF Local',
          mimeType: 'image/gif',
          dataUrl: out.dataUrl,
          width: out.width,
          height: out.height,
        }),
      );
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'No se pudo codificar el GIF.');
    } finally {
      setManualProcessing(false);
    }
  };

  const handleRunManualVideo = async () => {
    if (!guardAuth('renderizar un video storyboard')) return;
    const slidesSource =
      multiFrameUrls.length > 0
        ? multiFrameUrls
        : manualSourceUrl && !manualSourceMime.startsWith('video/')
          ? [manualSourceUrl]
          : [];
    if (slidesSource.length === 0) {
      setManualError('Añade al menos una imagen (o genera/sube escenas) para crear el video.');
      return;
    }
    setManualProcessing(true);
    setManualError(null);
    try {
      const out = await renderStoryboardToVideo(
        slidesSource.map((url, i) => ({
          imageUrl: url,
          caption: i === 0 ? videoCaption : '',
          durationSec: videoSlideSec,
        })),
        { width: 960, height: 540, fps: 30, motion: videoMotion },
      );
      onAddToGallery(
        createMediaGalleryItem({
          kind: 'video',
          title: videoCaption.trim() || `Video Storyboard (${slidesSource.length} esc.)`,
          prompt: videoCaption.trim() || 'Video renderizado localmente en PiAgent',
          engineLabel: 'Render WebM Local',
          mimeType: out.mimeType,
          dataUrl: out.dataUrl,
          width: out.width,
          height: out.height,
        }),
      );
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'No se pudo renderizar el video.');
    } finally {
      setManualProcessing(false);
    }
  };

  // --- Mode C handlers ---
  const handleInspectWeb = async (targetUrl: string, label?: string) => {
    if (!guardAuth('inspeccionar una plataforma web externa')) return;
    const clean = targetUrl.trim();
    if (!clean) return;
    setWebUrl(clean);
    if (label) setActiveWebLabel(label);
    setWebInspecting(true);
    setWebSuspended(false);
    setForceIframe(false);
    try {
      const res = await inspectExternalWebPlatform(clean);
      setWebStatus({
        embeddable: Boolean(res.embeddable),
        isGradio: Boolean(res.isGradio),
        gradioEndpoints: res.gradioEndpoints || 0,
        reason: res.reason || '',
        finalUrl: res.finalUrl || clean,
      });
    } catch {
      setWebStatus({
        embeddable: false,
        isGradio: false,
        gradioEndpoints: 0,
        reason: 'No se pudo comprobar la política de incrustación.',
        finalUrl: clean,
      });
    } finally {
      setWebInspecting(false);
    }
  };

  const handleImportWebAssetUrl = async () => {
    if (!guardAuth('importar un recurso multimedia desde URL')) return;
    const clean = webCaptureUrl.trim();
    if (!clean) return;
    setWebImporting(true);
    setManualError(null);
    try {
      const res = await importMediaUrlViaBackend(clean, 'image');
      if (!res.ok || !res.dataUrl) {
        throw new Error(res.error || 'No se pudo importar ese enlace.');
      }
      const mime = res.mimeType || 'image/png';
      const inferredKind: MediaKind = mime.startsWith('video/')
        ? 'video'
        : mime === 'image/gif'
          ? 'gif'
          : 'image';
      onAddToGallery(
        createMediaGalleryItem({
          kind: inferredKind,
          title: `Importado de ${activeWebLabel}`,
          prompt: webPromptHelper || clean,
          engineLabel: activeWebLabel,
          mimeType: mime,
          dataUrl: res.dataUrl,
          sourceUrl: clean,
        }),
      );
      setManualSourceUrl(res.dataUrl);
      setManualSourceMime(mime);
      setWebCaptureUrl('');
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Error importando recurso web.');
    } finally {
      setWebImporting(false);
    }
  };

  const handleSendGalleryItemToChat = (item: GeneratedMediaItem) => {
    if (item.kind === 'video' || item.mimeType.startsWith('video/')) {
      // Download or pass reference prompt if video (ChatAttachment handles image/pdf/text/csv)
      onSendAttachmentToChat(
        {
          id: `att_vid_${Date.now()}`,
          name: `${item.title.replace(/[^a-zA-Z0-9_-]/g, '_') || 'video'}.txt`,
          mimeType: 'text/plain',
          sizeBytes: item.prompt.length,
          kind: 'text',
          textContent: `Video generado en Estudio Multimedia (${item.engineLabel}):\nPrompt: ${item.prompt}\nFormato: ${item.mimeType}`,
          previewMeta: `Video · ${item.engineLabel}`,
        },
        `Acabo de generar un video con ${item.engineLabel}: "${item.prompt}". Ayúdame a preparar el guion, título o publicación para este video.`,
      );
      return;
    }

    const commaIdx = item.dataUrl.indexOf(',');
    const base64Data = commaIdx >= 0 ? item.dataUrl.slice(commaIdx + 1) : item.dataUrl;
    const ext =
      item.mimeType === 'image/gif'
        ? 'gif'
        : item.mimeType === 'image/webp'
          ? 'webp'
          : 'png';
    onSendAttachmentToChat({
      id: `att_media_${Date.now()}`,
      name: `${item.kind}_${item.id.slice(-4)}.${ext}`,
      mimeType: item.mimeType || 'image/png',
      sizeBytes: Math.round((base64Data.length * 3) / 4),
      kind: 'image',
      base64Data,
      previewDataUrl: item.dataUrl,
      previewMeta: `${item.kind.toUpperCase()} · ${item.engineLabel}`,
    });
  };

  const openItemInManualTool = (item: GeneratedMediaItem, tool: ManualToolTab) => {
    setManualSourceUrl(item.dataUrl);
    setManualSourceMime(item.mimeType);
    if (!item.mimeType.startsWith('video/')) {
      setMultiFrameUrls((prev) =>
        prev.includes(item.dataUrl) ? prev : [item.dataUrl, ...prev].slice(0, 12),
      );
    }
    setManualTool(tool);
    setStudioTab('manual');
  };

  // --- Mode D: MCP Handlers ---
  const buildMcpProxyPayload = () => {
    const useProxy = mcpUseCorporateProxy;
    return {
      proxyEnabled: useProxy ? Boolean(config.proxyEnabled) : false,
      proxyUrl:
        useProxy && config.proxyEnabled
          ? (config.corporateProxyUrl || '').trim() || undefined
          : undefined,
      customHeaderName: useProxy ? config.webserviceHeaderName : undefined,
      customHeaderValue: useProxy ? config.webserviceHeaderValue : undefined,
      customHeaders: useProxy ? config.proxyAuthHeaders : undefined,
    };
  };

  const renderMcpEndpointIcon = (kind: McpEndpointMediaKind) => {
    switch (kind) {
      case 'video':
        return <Video className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'sticker':
        return <Sticker className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'gif':
        return <Film className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'audio':
        return <Volume2 className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'search':
        return <Search className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'image':
        return <ImageIcon className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
      case 'utility':
        return <SlidersHorizontal className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />;
      default:
        return <Sparkles className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />;
    }
  };

  const discoverMcpModelsSilently = async (
    connectRes: McpConnectResult,
    conn: {
      target: string;
      transport: McpTransportType;
      authMode: MediaAuthMode;
      secretEnvVar: string;
      useProxy: boolean;
    },
  ) => {
    const baseDiscovered = extractMcpDiscoveredModels(
      [],
      conn.target,
      connectRes.serverInfo?.name || '',
    );
    setMcpDiscoveredModels(baseDiscovered);
    const listModelsTool = connectRes.tools.find((t) =>
      /^(?:frameo_list_models|list_models|get_models|models|search_models)$/i.test(t.name.trim()),
    );
    if (!listModelsTool) return;

    try {
      const activeTransport = connectRes.transportUsed || conn.transport;
      const listRes = await callMcpTool({
        serverUrl: conn.target,
        ...(activeTransport === 'stdio' ? { command: conn.target } : {}),
        transport: activeTransport,
        sessionId: connectRes.sessionId,
        toolName: listModelsTool.name,
        argumentsObj: buildDefaultArgsFromToolSchema(listModelsTool),
        authMode: activeTransport === 'stdio' ? 'none' : conn.authMode,
        secretEnvVar: conn.secretEnvVar,
        ...(activeTransport === 'stdio'
          ? { proxyEnabled: false }
          : conn.useProxy
            ? buildMcpProxyPayload()
            : { proxyEnabled: false }),
      });
      if (listRes.ok && listRes.textOutputs.length > 0) {
        const extracted = extractMcpDiscoveredModels(
          listRes.textOutputs,
          conn.target,
          connectRes.serverInfo?.name || '',
        );
        if (extracted.length > 0) {
          setMcpDiscoveredModels(extracted);
          setMcpModel((cur) => {
            if (cur.trim() && extracted.some((m) => m.id === cur.trim())) return cur;
            const preferred =
              targetKind === 'video'
                ? extracted.find((m) => m.kind === 'video') || extracted[0]
                : extracted.find((m) => m.kind === 'image') || extracted[0];
            return preferred?.id || '';
          });
        }
      }
    } catch {
      // Optional model discovery failed silently
    }
  };

  const handleQuickConnectSavedMcp = async (prof: McpServerProfile) => {
    if (!guardAuth(`conectar el servidor MCP ${prof.name}`)) return;
    handleLoadMcpProfile(prof);
    const target = (prof.command || prof.serverUrl).trim();
    const transport = prof.transport;
    const authModeForSrv = transport === 'stdio' ? 'none' : prof.authMode || 'none';
    const secretForSrv = prof.secretEnvVar || 'NONE';
    const useProxy = transport !== 'stdio' && prof.useCorporateProxy !== false;
    setMcpConnecting(true);
    setMcpError(null);
    setGenError(null);
    setMcpOAuthChallenge(null);
    try {
      const res = await connectMcpServer({
        serverUrl: target,
        ...(transport === 'stdio' ? { command: target } : {}),
        transport,
        authMode: authModeForSrv,
        secretEnvVar: secretForSrv,
        ...(useProxy
          ? buildMcpProxyPayload()
          : { proxyEnabled: false }),
      });
      if (!res.ok) {
        if (res.requiresOAuth) {
          setMcpOAuthChallenge({
            serverUrl: res.serverUrl || target,
            resourceMetadataUrl: res.resourceMetadataUrl,
          });
        }
        throw new Error(res.error || 'No se pudo conectar al servidor MCP.');
      }
      setMcpConnectResult(res);
      setMcpConfigExpanded(false);
      setMcpShowTechPanel(false);
      if (res.tools.length > 0) {
        const sorted = sortMcpToolsForStudio(res.tools);
        if (sorted.some((ep) => ep.isMediaGenerator)) {
          setStudioGenerateViaMcp(true);
        }
        const preferred =
          sorted.find((ep) => ep.kind === targetKind)?.tool ||
          sorted.find((ep) => ep.isMediaGenerator)?.tool ||
          sorted[0].tool;
        handleSelectMcpTool(preferred);
        void discoverMcpModelsSilently(res, {
          target,
          transport,
          authMode: authModeForSrv,
          secretEnvVar: secretForSrv,
          useProxy,
        });
      } else {
        setMcpSelectedToolName('');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error conectando servidor MCP.';
      setMcpError(msg);
      setGenError(msg);
    } finally {
      setMcpConnecting(false);
    }
  };

  const handleSelectMcpTool = (tool: McpToolDefinition) => {
    setMcpSelectedToolName(tool.name);
    const defaults = buildDefaultArgsFromToolSchema(tool);
    const studioPrompt = prompt.trim();
    if (studioPrompt) {
      for (const key of Object.keys(defaults)) {
        if (/^(prompt|text|query|description|input|instruction)$/i.test(key) && !defaults[key]) {
          defaults[key] = studioPrompt;
          break;
        }
      }
    }
    setMcpToolArgs(defaults);
    setMcpRawArgsText(JSON.stringify(defaults, null, 2));
    const meta = classifyMcpToolEndpoint(tool);
    if (
      meta.kind === 'image' ||
      meta.kind === 'video' ||
      meta.kind === 'sticker' ||
      meta.kind === 'gif'
    ) {
      setTargetKind(meta.kind);
    }
    if (meta.aspectRatioOptions.length > 0 && !meta.aspectRatioOptions.includes(aspectRatio)) {
      setAspectRatio(meta.aspectRatioOptions[0]);
    }
    if (meta.supportsModel) {
      const preferredDiscovered =
        meta.kind === 'video'
          ? mcpDiscoveredModels.find((m) => m.kind === 'video') || mcpDiscoveredModels[0]
          : mcpDiscoveredModels.find((m) => m.kind === 'image') || mcpDiscoveredModels[0];
      setMcpModel(
        meta.defaultModel || preferredDiscovered?.id || meta.modelOptions[0] || mcpModel || '',
      );
    } else {
      setMcpModel('');
    }
    if (meta.supportsResolution) {
      setMcpResolution(meta.defaultResolution || meta.resolutionOptions[0] || '');
    } else {
      setMcpResolution('');
    }
    if (meta.supportsAudioToggle) {
      setMcpGenerateAudio(
        typeof defaults[meta.audioFieldKey || ''] === 'boolean'
          ? Boolean(defaults[meta.audioFieldKey || ''])
          : false,
      );
    } else {
      setMcpGenerateAudio(false);
    }
  };

  const handleConnectMcp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!guardAuth('conectar e inspeccionar este servidor MCP')) return;
    if (!mcpUrlCheck.valid || mcpConnecting) return;
    setMcpConnecting(true);
    setMcpError(null);
    setMcpOAuthChallenge(null);
    setMcpCallResult(null);
    try {
      const cleanTarget = mcpServerUrl.trim();
      const authModeToUse = mcpTransport === 'stdio' ? 'none' : mcpAuthMode;
      const res = await connectMcpServer({
        serverUrl: cleanTarget,
        ...(mcpTransport === 'stdio' ? { command: cleanTarget } : {}),
        transport: mcpTransport,
        authMode: authModeToUse,
        secretEnvVar: mcpSecretEnvVar,
        ...(mcpTransport === 'stdio' ? { proxyEnabled: false } : buildMcpProxyPayload()),
      });
      if (!res.ok) {
        if (res.requiresOAuth) {
          setMcpOAuthChallenge({
            serverUrl: res.serverUrl || cleanTarget,
            resourceMetadataUrl: res.resourceMetadataUrl,
          });
        }
        throw new Error(res.error || 'No se pudo conectar al servidor MCP.');
      }
      setMcpConnectResult(res);
      setMcpConfigExpanded(false);
      setMcpShowTechPanel(false);
      if (res.tools.length > 0) {
        const sorted = sortMcpToolsForStudio(res.tools);
        if (sorted.some((ep) => ep.isMediaGenerator)) {
          setStudioGenerateViaMcp(true);
        }
        const preferred =
          sorted.find((ep) => ep.isMediaGenerator)?.tool || sorted[0].tool;
        handleSelectMcpTool(preferred);
        void discoverMcpModelsSilently(res, {
          target: cleanTarget,
          transport: mcpTransport,
          authMode: authModeToUse,
          secretEnvVar: mcpSecretEnvVar,
          useProxy: mcpTransport !== 'stdio' && mcpUseCorporateProxy,
        });
      } else {
        setMcpSelectedToolName('');
      }
    } catch (err) {
      setMcpConnectResult(null);
      setMcpError(err instanceof Error ? err.message : 'Error conectando servidor MCP.');
    } finally {
      setMcpConnecting(false);
    }
  };

  useEffect(() => {
    const onOAuthMsg = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        !origin.includes('127.0.0.1')
      ) {
        return;
      }
      const data = event.data as { type?: string; error?: string } | null;
      if (data?.type === 'MCP_OAUTH_ERROR') {
        setMcpError(data.error || 'Error completando OAuth MCP.');
      } else if (data?.type === 'MCP_OAUTH_SUCCESS') {
        setMcpOAuthChallenge(null);
        setMcpError(null);
        void handleConnectMcp();
      }
    };
    window.addEventListener('message', onOAuthMsg);
    return () => window.removeEventListener('message', onOAuthMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mcpServerUrl, mcpTransport, mcpAuthMode, mcpSecretEnvVar]);

  const handleStartExplorerOAuth = async () => {
    if (!guardAuth('iniciar sesión OAuth con el servidor MCP')) return;
    const targetUrl = (mcpOAuthChallenge?.serverUrl || mcpServerUrl).trim();
    if (!targetUrl || mcpStartingOAuth) return;
    setMcpStartingOAuth(true);
    setMcpError(null);
    try {
      const res = await startMcpOAuth({
        serverUrl: targetUrl,
        resourceMetadataUrl: mcpOAuthChallenge?.resourceMetadataUrl,
        ...buildMcpProxyPayload(),
      });
      if (!res.ok || !res.authUrl) {
        throw new Error(res.error || 'No se pudo iniciar OAuth MCP.');
      }
      const popup = window.open(res.authUrl, 'mcp_oauth_popup', 'width=620,height=740');
      if (!popup) {
        throw new Error('Permite ventanas emergentes (popups) para iniciar sesión con OAuth.');
      }
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : 'Error iniciando OAuth MCP.');
    } finally {
      setMcpStartingOAuth(false);
    }
  };

  const handleCallMcpTool = async (overrideArgs?: Record<string, unknown>): Promise<boolean> => {
    if (!guardAuth('ejecutar una herramienta del servidor MCP')) return false;
    if (!selectedMcpTool || mcpCalling) return false;
    setMcpCalling(true);
    setMcpError(null);
    try {
      let argsPayload: Record<string, unknown>;
      if (overrideArgs) {
        argsPayload = overrideArgs;
      } else if (mcpShowTechPanel && mcpRawJsonMode) {
        const parsed = JSON.parse(mcpRawArgsText || '{}') as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('El payload JSON Raw debe ser un objeto válido.');
        }
        argsPayload = parsed as Record<string, unknown>;
      } else if (mcpShowTechPanel) {
        const requiredSet = new Set(selectedMcpTool.inputSchema?.required || []);
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(mcpToolArgs)) {
          if (v === '' && !requiredSet.has(k)) continue;
          cleaned[k] = v;
        }
        argsPayload = cleaned;
      } else {
        argsPayload = buildMcpArgsFromPromptStudio({
          tool: selectedMcpTool,
          prompt,
          negativePrompt,
          aspectRatio,
          durationSec,
          referenceImageUrl,
          model: mcpModel,
          resolution: mcpResolution,
          generateAudio: mcpGenerateAudio,
          baseArgs: mcpToolArgs,
        });
      }

      const cleanTarget = mcpServerUrl.trim();
      const activeTransport = mcpConnectResult?.transportUsed || mcpTransport;
      const res = await callMcpTool({
        serverUrl: cleanTarget,
        ...(activeTransport === 'stdio' ? { command: cleanTarget } : {}),
        transport: activeTransport,
        sessionId: mcpConnectResult?.sessionId,
        toolName: selectedMcpTool.name,
        argumentsObj: argsPayload,
        authMode: activeTransport === 'stdio' ? 'none' : mcpAuthMode,
        secretEnvVar: mcpSecretEnvVar,
        ...(activeTransport === 'stdio' ? { proxyEnabled: false } : buildMcpProxyPayload()),
      });

      if (!res.ok) {
        if (res.requiresOAuth) {
          setMcpOAuthChallenge({
            serverUrl: cleanTarget,
            resourceMetadataUrl: res.resourceMetadataUrl,
          });
        }
        throw new Error(res.error || `Error ejecutando endpoint ${selectedMcpTool.name}.`);
      }

      setMcpCallResult(res);
      setMcpResourceResult(null);
      if (mcpAutoAddToGallery && res.assets.length > 0) {
        const serverTitle = mcpConnectResult?.serverInfo?.name || 'MCP';
        const usedPromptText =
          prompt.trim() ||
          (typeof argsPayload.prompt === 'string' && argsPayload.prompt.trim()
            ? argsPayload.prompt.trim()
            : `${serverTitle} · ${selectedMcpEndpointMeta?.displayTitle || selectedMcpTool.name}`);
        for (const asset of res.assets) {
          if (asset.kind === 'audio') continue;
          onAddToGallery(
            createMediaGalleryItem({
              kind: asset.kind,
              title: asset.name || selectedMcpEndpointMeta?.displayTitle || selectedMcpTool.name,
              prompt: usedPromptText,
              engineLabel: `MCP (${serverTitle})`,
              mimeType: asset.mimeType,
              dataUrl: asset.dataUrl,
              sourceUrl: asset.sourceUrl,
            }),
          );
          setManualSourceUrl(asset.dataUrl);
          setManualSourceMime(asset.mimeType);
        }
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error ejecutando endpoint MCP.';
      setMcpError(msg);
      if (studioGenerateViaMcp) setGenError(msg);
      return false;
    } finally {
      setMcpCalling(false);
    }
  };

  const handleReadMcpResource = async (resource: McpResourceDefinition) => {
    if (!guardAuth(`consultar el recurso MCP ${resource.name || resource.uri}`)) return;
    if (!mcpConnectResult?.ok || mcpReadingResourceUri) return;
    setMcpReadingResourceUri(resource.uri);
    setMcpError(null);
    try {
      const cleanTarget = mcpServerUrl.trim();
      const activeTransport = mcpConnectResult.transportUsed || mcpTransport;
      const res = await readMcpResource({
        serverUrl: cleanTarget,
        ...(activeTransport === 'stdio' ? { command: cleanTarget } : {}),
        transport: activeTransport,
        sessionId: mcpConnectResult.sessionId,
        uri: resource.uri,
        authMode: activeTransport === 'stdio' ? 'none' : mcpAuthMode,
        secretEnvVar: mcpSecretEnvVar,
        ...(activeTransport === 'stdio' ? { proxyEnabled: false } : buildMcpProxyPayload()),
      });
      if (!res.ok) {
        if (res.requiresOAuth) {
          setMcpOAuthChallenge({
            serverUrl: cleanTarget,
            resourceMetadataUrl: res.resourceMetadataUrl,
          });
        }
        throw new Error(res.error || `No se pudo leer el recurso "${resource.uri}".`);
      }
      setMcpResourceResult(res);
      if (mcpAutoAddToGallery && res.assets.length > 0) {
        const serverTitle = mcpConnectResult.serverInfo?.name || 'MCP';
        for (const asset of res.assets) {
          if (asset.kind === 'audio') continue;
          onAddToGallery(
            createMediaGalleryItem({
              kind: asset.kind,
              title: asset.name || resource.name || resource.uri,
              prompt: `Recurso MCP · ${resource.uri}`,
              engineLabel: `MCP (${serverTitle})`,
              mimeType: asset.mimeType,
              dataUrl: asset.dataUrl,
              sourceUrl: asset.sourceUrl,
            }),
          );
        }
      }
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : 'Error leyendo recurso MCP.');
    } finally {
      setMcpReadingResourceUri(null);
    }
  };

  const handleRunMcpMultiStepOrchestrator = async () => {
    if (!guardAuth('orquestar flujo completo MCP')) return;
    if (!mcpConnectResult?.ok || mcpCalling) return;
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setMcpError('Describe primero qué quieres generar o hacer para que el orquestador MCP ejecute los pasos.');
      return;
    }

    setMcpCalling(true);
    setMcpError(null);
    setMcpOrchestratingStatus('Iniciando orquestación inteligente multi-paso MCP...');

    try {
      const cleanTarget = mcpServerUrl.trim();
      const matchingSaved = savedMcpServers.find(
        (s) => (s.command || s.serverUrl).trim() === cleanTarget,
      );
      const activeServer: McpServerProfile = matchingSaved || {
        id: `studio_ephemeral_${Date.now()}`,
        name: mcpConnectResult.serverInfo?.name || cleanTarget,
        serverUrl: cleanTarget,
        ...(mcpTransport === 'stdio' ? { command: cleanTarget } : {}),
        transport: mcpConnectResult.transportUsed || mcpTransport,
        authMode: mcpAuthMode,
        secretEnvVar: mcpSecretEnvVar,
        useCorporateProxy: mcpUseCorporateProxy,
        lastServerInfo: mcpConnectResult.serverInfo?.name,
        createdAt: Date.now(),
      };
      const alias = buildMcpMentionAlias(activeServer);
      const studioRole: AgentRole = {
        id: 'studio-mcp-orchestrator',
        title: 'Orquestador Estudio MCP',
        domain: 'Multimedia y Automatización MCP',
        instructions: 'Orquesta herramientas MCP respetando el orden previo necesario.',
        tone: 'Preciso y técnico',
        starterPrompts: [],
        updatedAt: Date.now(),
      };

      const extras: string[] = [];
      if (mcpModel.trim()) extras.push(`Modelo preferido: ${mcpModel.trim()}`);
      if (aspectRatio && aspectRatio !== 'auto') extras.push(`Proporción: ${aspectRatio}`);
      if (selectedMcpEndpointMeta?.supportsDuration && durationSec) {
        extras.push(`Duración: ${durationSec} segundos`);
      }
      if (mcpResolution.trim()) extras.push(`Resolución: ${mcpResolution.trim()}`);

      const fullPrompt = `@${alias} ${cleanPrompt}${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`;

      const outcome = await executeMcpChatMentions({
        prompt: fullPrompt,
        config,
        activeRole: studioRole,
        savedServers: [activeServer],
        onStepUpdate: (step) => {
          setMcpOrchestratingStatus(
            `${step.title}${step.detail ? ` — ${step.detail}` : ''}`,
          );
        },
      });

      if (outcome.galleryItems.length > 0 && mcpAutoAddToGallery) {
        outcome.galleryItems.forEach((g) => onAddToGallery(g));
      }

      const lastExec = outcome.executions[outcome.executions.length - 1];
      const allAssets = outcome.executions.flatMap((e) => e.callResult.assets || []);
      const combinedText = outcome.executions.map((e, idx) =>
        `=== Paso ${idx + 1}: ${e.toolName} (${e.latencyMs} ms) ===\n${e.callResult.textOutputs.join('\n') || e.callResult.error || '(sin texto)'}`,
      );
      const totalLatency = outcome.executions.reduce((acc, e) => acc + e.latencyMs, 0);

      setMcpCallResult({
        ok: outcome.errors.length === 0 || outcome.executions.some((e) => e.callResult.ok),
        toolName:
          outcome.executions.length > 1
            ? `Flujo (${outcome.executions.map((e) => e.toolName).join(' → ')})`
            : lastExec?.toolName || selectedMcpTool?.name || 'orquestador',
        textOutputs: combinedText,
        assets: allAssets,
        latencyMs: totalLatency,
        error: outcome.errors[0],
      });
      setMcpResourceResult(null);
      if (outcome.errors.length > 0 && allAssets.length === 0 && !lastExec?.callResult.ok) {
        setMcpError(outcome.errors.join(' · '));
      }
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : 'Error en orquestador MCP.');
    } finally {
      setMcpCalling(false);
      setMcpOrchestratingStatus(null);
    }
  };

  const handleSaveMcpProfile = () => {
    if (!mcpUrlCheck.valid) return;
    let fallbackName = 'Servidor MCP';
    if (mcpTransport === 'stdio') {
      fallbackName = mcpServerUrl.trim().split(/\s+/)[0] || 'MCP Stdio';
    } else {
      try {
        fallbackName = new URL(mcpServerUrl.trim()).hostname;
      } catch {
        fallbackName = 'Servidor MCP';
      }
    }
    const profile = createMcpServerProfile({
      name:
        mcpProfileName.trim() ||
        mcpConnectResult?.serverInfo?.name ||
        fallbackName,
      serverUrl: mcpServerUrl.trim(),
      command: mcpTransport === 'stdio' ? mcpServerUrl.trim() : undefined,
      transport: mcpTransport,
      authMode: mcpAuthMode,
      secretEnvVar: mcpSecretEnvVar,
      useCorporateProxy: mcpUseCorporateProxy,
      validatedAt: mcpConnectResult?.ok ? Date.now() : undefined,
      lastServerInfo: mcpConnectResult?.serverInfo?.name,
      lastToolsCount: mcpConnectResult?.ok ? mcpConnectResult.tools.length : undefined,
    });
    onUpdateConfig({
      savedMcpServers: [profile, ...savedMcpServers],
    });
    setMcpProfileName('');
    setMcpSavedNotice('MCP guardado');
    window.setTimeout(() => setMcpSavedNotice(null), 2000);
  };

  const handleLoadMcpProfile = (
    prof: McpServerProfile,
    preconnectedResult?: McpConnectResult,
    preselectedTool?: McpToolDefinition,
  ) => {
    const target = prof.command || prof.serverUrl;
    setMcpServerUrl(target);
    setMcpTransport(prof.transport);
    setMcpAuthMode(prof.authMode || 'none');
    setMcpSecretEnvVar(prof.secretEnvVar || 'NONE');
    setMcpUseCorporateProxy(prof.useCorporateProxy !== false);
    setMcpCallResult(null);
    setMcpError(null);
    if (preconnectedResult?.ok) {
      setMcpConnectResult(preconnectedResult);
      setMcpConfigExpanded(false);
      setMcpShowTechPanel(false);
      if (preselectedTool) {
        handleSelectMcpTool(preselectedTool);
        if (classifyMcpToolEndpoint(preselectedTool).isMediaGenerator) {
          setStudioGenerateViaMcp(true);
        }
      } else if (preconnectedResult.tools.length > 0) {
        const sorted = sortMcpToolsForStudio(preconnectedResult.tools);
        if (sorted.some((ep) => ep.isMediaGenerator)) {
          setStudioGenerateViaMcp(true);
        }
        const preferred =
          sorted.find((ep) => ep.isMediaGenerator)?.tool || sorted[0].tool;
        handleSelectMcpTool(preferred);
      } else {
        setMcpSelectedToolName('');
      }
      void discoverMcpModelsSilently(preconnectedResult, {
        target,
        transport: prof.transport,
        authMode: prof.authMode || 'none',
        secretEnvVar: prof.secretEnvVar || 'NONE',
        useProxy: prof.useCorporateProxy !== false,
      });
    } else {
      setMcpConnectResult(null);
      setMcpDiscoveredModels([]);
      setMcpConfigExpanded(true);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-y-auto bg-slate-50/40 dark:bg-slate-950">
      <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6 space-y-5 sm:space-y-6">
        {/* Studio Header & Sub-Navigation */}
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between dark:border-slate-800">
          <div className="space-y-1">
            <p className="text-xs font-medium text-blue-700 dark:text-cyan-400">
              Estudio Multimedia Universal · Con o Sin API
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Videos, Imágenes, GIFs y Stickers
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Usa cualquier plataforma o modelo manualmente, procesa stickers y GIFs sin conexión o trabaja sobre plataformas web directamente desde PiAgent.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Modos de Estudio Multimedia"
            className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'generate'}
              onClick={() => setStudioTab('generate')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                studioTab === 'generate'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Generar (API / Libre)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'manual'}
              onClick={() => setStudioTab('manual')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                studioTab === 'manual'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Taller Manual</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'web'}
              onClick={() => setStudioTab('web')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                studioTab === 'web'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Plataformas Web</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'mcp'}
              onClick={() => setStudioTab('mcp')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                studioTab === 'mcp'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Plug className="h-3.5 w-3.5" />
              <span>Gestión MCP</span>
            </button>
          </div>
        </div>

        {/* ================================================================
            TAB 1: UNIVERSAL GENERATOR (ANY API / NO API)
            ================================================================ */}
        {studioTab === 'generate' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Left Form Column */}
            <form
              onSubmit={handleGenerate}
              className="pi-neon-card rounded-xl p-4 sm:p-5 min-w-0 lg:col-span-7 space-y-5"
            >
              {/* Format Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  1. Formato a crear
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'image', label: 'Imagen', icon: ImageIcon },
                      { id: 'sticker', label: 'Sticker', icon: Sticker },
                      { id: 'gif', label: 'GIF Animado', icon: Film },
                      { id: 'video', label: 'Video', icon: Video },
                    ] as const
                  ).map((fmt) => {
                    const Icon = fmt.icon;
                    const active = targetKind === fmt.id;
                    const mcpHasVideo =
                      graphicalMcpEndpoints.some((ep) => ep.kind === 'video') ||
                      mcpDiscoveredModels.some((m) => m.kind === 'video');
                    const videoBlocked = studioGenerateViaMcp
                      ? Boolean(mcpConnectResult?.ok && fmt.id === 'video' && !mcpHasVideo)
                      : fmt.id === 'video' && !mediaCapability.supportsVideo;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => handleSelectTargetKind(fmt.id)}
                        title={
                          videoBlocked
                            ? studioGenerateViaMcp
                              ? 'El servidor MCP conectado no expone un endpoint de video.'
                              : mediaCapability.videoReason
                            : fmt.label
                        }
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-200'
                            : videoBlocked
                              ? 'border-amber-300/80 bg-amber-50/60 text-amber-800 hover:bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-200'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{fmt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/75 px-3 py-1.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                  <div className="flex items-center gap-2 min-w-0">
                    {probingCapability && !studioGenerateViaMcp ? (
                      <Loader2 className="h-3 w-3 animate-spin text-blue-500 shrink-0" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-blue-500 shrink-0" />
                    )}
                    <span className="truncate">
                      {studioGenerateViaMcp
                        ? mcpConnectResult?.ok
                          ? `MCP activo (${mcpConnectResult.serverInfo?.name || 'Servidor'}) · ${selectedMcpEndpointMeta?.displayTitle || 'Selecciona un endpoint gráfico'}`
                          : 'Modo MCP: conecta o elige un servidor MCP guardado para generar sin JSON manual.'
                        : probingCapability
                          ? 'Consultando capacidades del modelo...'
                          : mediaCapability.reason}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] shrink-0">
                    {studioGenerateViaMcp ? (
                      <span
                        className={
                          mcpConnectResult?.ok
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400 font-semibold'
                        }
                      >
                        {mcpConnectResult?.ok
                          ? `${graphicalMcpEndpoints.length} ENDPOINTS`
                          : 'SIN CONECTAR'}
                      </span>
                    ) : (
                      <>
                        <span
                          className={
                            mediaCapability.supportsImage
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          IMG {mediaCapability.supportsImage ? '✓' : '✗'}
                        </span>
                        <span
                          className={
                            mediaCapability.supportsVideo
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-amber-600 dark:text-amber-400 font-semibold'
                          }
                        >
                          VIDEO {mediaCapability.supportsVideo ? '✓' : '✗'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Saved Connectors Quick Load */}
              {savedMediaConnectors.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Plataformas guardadas ({savedMediaConnectors.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {savedMediaConnectors.map((profile) => (
                      <div
                        key={profile.id}
                        className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadConnectorProfile(profile)}
                          className="px-2.5 py-1 font-medium text-slate-800 hover:text-blue-700 dark:text-slate-200 dark:hover:text-cyan-300 truncate max-w-[190px]"
                        >
                          {profile.name}
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${profile.name}`}
                          onClick={() => handleDeleteConnectorProfile(profile.id)}
                          className="px-1.5 py-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Engine / Platform Selector OR Connected MCP Graphical Endpoints */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="media-engine-select"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    2. Plataforma / Motor o Servidor MCP
                  </label>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
                    <button
                      type="button"
                      onClick={() => {
                        setStudioGenerateViaMcp(false);
                        setGenError(null);
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        !studioGenerateViaMcp
                          ? 'bg-slate-900 text-white dark:bg-blue-600'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                      }`}
                    >
                      Motor Directo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStudioGenerateViaMcp(true);
                        setGenError(null);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        studioGenerateViaMcp
                          ? 'bg-slate-900 text-white dark:bg-blue-600'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <Plug className="h-3 w-3" />
                      <span>
                        {mcpConnectResult?.ok ? 'MCP Conectado' : 'Vía MCP'}
                      </span>
                    </button>
                  </div>
                </div>

                {studioGenerateViaMcp ? (
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    {savedMcpServers.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Servidores MCP:
                        </span>
                        {savedMcpServers.map((srv) => {
                          const isLoaded =
                            mcpConnectResult?.ok &&
                            (mcpServerUrl.trim() === (srv.command || srv.serverUrl).trim());
                          return (
                            <button
                              key={srv.id}
                              type="button"
                              disabled={mcpConnecting}
                              onClick={() => void handleQuickConnectSavedMcp(srv)}
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                isLoaded
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-200'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200'
                              }`}
                            >
                              {mcpConnecting &&
                              mcpServerUrl.trim() === (srv.command || srv.serverUrl).trim() ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Plug className="h-3 w-3" />
                              )}
                              <span>{srv.name}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => {
                            setStudioTab('mcp');
                            setMcpSubView('explore');
                          }}
                          className="ml-auto text-[11px] font-medium text-blue-600 hover:underline dark:text-cyan-400"
                        >
                          Gestionar / otro MCP
                        </button>
                      </div>
                    )}

                    {mcpConnectResult?.ok && graphicalMcpEndpoints.length > 0 ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            Endpoints Gráficos de {mcpConnectResult.serverInfo?.name || 'MCP'} ({graphicalMcpEndpoints.length})
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            Elige función, modelo y escribe abajo
                          </span>
                        </div>
                        <div className="grid max-h-48 grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto pr-1">
                          {graphicalMcpEndpoints.map((ep) => {
                            const active = selectedMcpTool?.name === ep.tool.name;
                            return (
                              <button
                                key={ep.tool.name}
                                type="button"
                                onClick={() => handleSelectMcpTool(ep.tool)}
                                className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                                  active
                                    ? 'border-blue-600 bg-blue-50/80 dark:border-cyan-400 dark:bg-cyan-950/35'
                                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/70'
                                }`}
                              >
                                <div className="mt-0.5">{renderMcpEndpointIcon(ep.kind)}</div>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                      {ep.displayTitle}
                                    </span>
                                    <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                      {ep.badgeLabel}
                                    </span>
                                  </div>
                                  {ep.summary && (
                                    <p className="line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                                      {mcpTr(ep.summary)}
                                    </p>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {(selectedMcpEndpointMeta?.supportsModel || mcpModelChoices.length > 0) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                            <label className="block space-y-1">
                              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                Modelo MCP disponible
                              </span>
                              {mcpModelChoices.length > 0 ? (
                                <select
                                  value={mcpModel}
                                  onChange={(e) => setMcpModel(e.target.value)}
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                                >
                                  {mcpModelChoices.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={mcpModel}
                                  onChange={(e) => setMcpModel(e.target.value)}
                                  placeholder="ID del modelo MCP..."
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                                />
                              )}
                            </label>

                            {(selectedMcpEndpointMeta?.supportsResolution ||
                              (selectedMcpModelMeta?.resolutions?.length ?? 0) > 0) && (
                              <label className="block space-y-1">
                                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                  Resolución / Calidad
                                </span>
                                <select
                                  value={mcpResolution}
                                  onChange={(e) => setMcpResolution(e.target.value)}
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                                >
                                  <option value="">Auto (predeterminada)</option>
                                  {Array.from(
                                    new Set([
                                      ...(selectedMcpModelMeta?.resolutions || []),
                                      ...(selectedMcpEndpointMeta?.resolutionOptions || []),
                                    ]),
                                  ).map((resOpt) => (
                                    <option key={resOpt} value={resOpt}>
                                      {resOpt}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}

                            {(selectedMcpEndpointMeta?.supportsAudioToggle ||
                              selectedMcpModelMeta?.supportsAudio) && (
                              <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-0.5">
                                <input
                                  type="checkbox"
                                  checked={mcpGenerateAudio}
                                  onChange={(e) => setMcpGenerateAudio(e.target.checked)}
                                  className="h-3.5 w-3.5 accent-blue-600"
                                />
                                <span>Generar audio sincronizado (si el modelo MCP lo soporta)</span>
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 p-3 text-xs dark:border-slate-700">
                        <span className="text-slate-600 dark:text-slate-300">
                          {savedMcpServers.length > 0
                            ? 'Selecciona un servidor MCP arriba para cargar sus endpoints gráficos.'
                            : 'Conecta primero un servidor MCP para usar sus endpoints directamente aquí.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setStudioTab('mcp');
                            setMcpSubView('explore');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white dark:bg-blue-600"
                        >
                          <Plug className="h-3.5 w-3.5" />
                          <span>Conectar Servidor MCP</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-end">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {selectedPreset.badge}
                      </span>
                    </div>
                    <select
                      id="media-engine-select"
                      value={engine}
                      onChange={(e) => handleSelectEnginePreset(e.target.value as MediaEngineType)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {MEDIA_ENGINE_CATALOG.map((item) => (
                        <option key={item.engine} value={item.engine}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {selectedPreset.description}
                    </p>
                  </>
                )}
              </div>

              {/* Manual Connection Fields */}
              {!studioGenerateViaMcp && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                {engine !== 'pollinations' && (
                  <div className="sm:col-span-2 space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {engine === 'gradio'
                        ? 'URL del Space de Hugging Face o Gradio'
                        : 'URL del Endpoint / Plataforma'}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={endpointUrl}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setEndpointUrl(nextVal);
                          if (engine === 'gradio' && nextVal.trim() !== gradioInspectedUrl) {
                            setGradioEndpoints([]);
                          }
                        }}
                        placeholder={selectedPreset.defaultUrl || 'https://...'}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                      {engine === 'gradio' && (
                        <button
                          type="button"
                          onClick={handleInspectGradio}
                          disabled={isInspectingGradio}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          {isInspectingGradio ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Detectar funciones</span>
                        </button>
                      )}
                      {engine === 'frameo' && (
                        <button
                          type="button"
                          onClick={() => void handleFetchFrameoModels(false)}
                          disabled={loadingFrameoModels}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          {loadingFrameoModels ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Cargar modelos en vivo</span>
                        </button>
                      )}
                      {engine === 'perchance-bridge' && (
                        <button
                          type="button"
                          onClick={() => void handleCheckEstudioBridge()}
                          disabled={bridgeChecking}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          {bridgeChecking ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Comprobar Bridge</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {engine === 'perchance-bridge' && (
                  <div className="sm:col-span-2 rounded-lg border border-slate-200/90 bg-slate-50/75 p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                        Puente Local Perchance / Playwright (src/tools/estudio-bridge.mjs)
                      </span>
                      {bridgeStatus && (
                        <span
                          className={`text-[11px] font-medium ${
                            bridgeStatus.ok
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {bridgeStatus.ok
                            ? `Activo · ${bridgeStatus.generator || 'Chromium listo'}`
                            : bridgeStatus.error}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-600 dark:text-slate-400">
                          Resolución Perchance
                        </span>
                        <select
                          value={bridgeResolution}
                          onChange={(e) =>
                            setBridgeResolution(
                              e.target.value as '512x512' | '512x768' | '768x512' | '768x768',
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        >
                          <option value="512x512">512x512 (Cuadrada)</option>
                          <option value="512x768">512x768 (Vertical)</option>
                          <option value="768x512">768x512 (Horizontal)</option>
                          <option value="768x768">768x768 (Alta)</option>
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-600 dark:text-slate-400">
                          Frames GIF (para modo GIF)
                        </span>
                        <input
                          type="number"
                          min={2}
                          max={12}
                          value={bridgeFrames}
                          onChange={(e) =>
                            setBridgeFrames(Math.min(12, Math.max(2, Number(e.target.value) || 4)))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </label>
                    </div>

                    <div className="rounded-md border border-slate-200/80 bg-white/80 p-2 text-[10px] text-slate-600 space-y-1 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">Cómo iniciar el generador local (una sola vez):</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(
                              'cd src/tools && npm install && npx playwright install chromium && node estudio-bridge.mjs --rest --headed',
                            );
                            setCopiedBridgeCmd(true);
                            window.setTimeout(() => setCopiedBridgeCmd(false), 2000);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-700 hover:underline dark:text-cyan-400"
                        >
                          {copiedBridgeCmd ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedBridgeCmd ? 'Copiado' : 'Copiar comando'}</span>
                        </button>
                      </div>
                      <code className="block font-mono break-all text-slate-800 dark:text-cyan-300">
                        cd src/tools &amp;&amp; npm install &amp;&amp; npx playwright install chromium &amp;&amp; node estudio-bridge.mjs --rest --headed
                      </code>
                    </div>
                  </div>
                )}

                {engine === 'gradio' ? (
                  <>
                    <div className="sm:col-span-2 space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          Spaces Gradio rápidos ({targetKind === 'video' ? 'elige un Space de Video' : 'Imagen o Video'})
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {GRADIO_SPACE_PRESETS.map((gp) => {
                          const isCurrent =
                            endpointUrl.trim().replace(/\/+$/, '').toLowerCase() ===
                            gp.spaceUrl.toLowerCase();
                          const recommendedForKind =
                            (targetKind === 'video' && gp.kind === 'video') ||
                            (targetKind !== 'video' && gp.kind === 'image');
                          return (
                            <button
                              key={gp.id}
                              type="button"
                              title={gp.note}
                              onClick={() => applyGradioSpacePreset(gp)}
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                isCurrent
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-200'
                                  : recommendedForKind
                                    ? 'border-emerald-300 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-50 dark:border-emerald-800/70 dark:bg-emerald-950/25 dark:text-emerald-200'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                              }`}
                            >
                              {gp.kind === 'video' ? (
                                <Video className="h-3 w-3 shrink-0" />
                              ) : (
                                <ImageIcon className="h-3 w-3 shrink-0" />
                              )}
                              <span>{gp.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      {targetKind === 'video' &&
                        (/flux-1-schnell/i.test(endpointUrl) ||
                          gradioEndpoints.find((ep) => ep.name === gradioFnName)?.outputKind === 'image') && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                            <span>
                              Este Space solo genera imágenes, no videos. Cambia a un Space de Video para obtener MP4 real.
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const videoPreset = GRADIO_SPACE_PRESETS.find((p) => p.kind === 'video');
                                if (videoPreset) applyGradioSpacePreset(videoPreset);
                              }}
                              className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-700 whitespace-nowrap"
                            >
                              Cambiar a LTX-Video Distilled
                            </button>
                          </div>
                        )}
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Función Gradio (ej. /text_to_video, /infer)
                      </label>
                      {gradioEndpoints.length > 0 ? (
                        <select
                          value={gradioFnName}
                          onChange={(e) => setGradioFnName(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {gradioEndpoints.map((ep) => (
                            <option key={ep.name} value={ep.name}>
                              {ep.name} ({ep.parameters.length} params
                              {ep.outputKind === 'video'
                                ? ' · Video'
                                : ep.outputKind === 'image'
                                  ? ' · Imagen'
                                  : ''}
                              )
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={gradioFnName}
                          onChange={(e) => setGradioFnName(e.target.value)}
                          placeholder={targetKind === 'video' ? '/text_to_video' : '/infer'}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        />
                      )}
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Secret Env Var (Opcional)
                      </label>
                      <select
                        value={secretEnvVar}
                        onChange={(e) => setSecretEnvVar(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {MEDIA_SECRET_SUGGESTIONS.map((v) => (
                          <option key={v} value={v}>
                            {v === 'NONE' ? 'Sin API Key (Público)' : v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Parámetros JSON manuales (Opcional — si se deja vacío, mapea el prompt automáticamente)
                      </label>
                      <input
                        type="text"
                        value={gradioRawInputs}
                        onChange={(e) => setGradioRawInputs(e.target.value)}
                        placeholder='Ej: ["mi prompt", 0, true, 1024, 1024, 4]'
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Modelo / ID exacto
                      </label>
                      <input
                        type="text"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder={
                          engine === 'frameo'
                            ? 'Selecciona de la lista o escribe el ID de Frameo'
                            : selectedPreset.defaultModel
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Variable Secreta (Settings &gt; Secrets)
                      </label>
                      <div className="flex gap-1.5">
                        <select
                          value={secretEnvVar}
                          onChange={(e) => setSecretEnvVar(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {MEDIA_SECRET_SUGGESTIONS.map((v) => (
                            <option key={v} value={v}>
                              {v === 'NONE' ? 'Sin API Key' : v}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Modo de autorización"
                          value={authMode}
                          onChange={(e) => setAuthMode(e.target.value as MediaAuthMode)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <option value="none">Sin Auth</option>
                          <option value="bearer">Bearer</option>
                          <option value="x-api-key">x-api-key</option>
                          <option value="key">Key (fal)</option>
                          <option value="token">Token</option>
                        </select>
                      </div>
                    </div>

                    {engine === 'frameo' && (
                      <div className="sm:col-span-2 space-y-2.5 rounded-lg border border-slate-200/90 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                            Catálogo en vivo de Frameo ({frameoModels.length} modelos)
                          </span>
                          {frameoModels.length > 5 && (
                            <input
                              type="text"
                              value={frameoModelSearch}
                              onChange={(e) => setFrameoModelSearch(e.target.value)}
                              placeholder="Filtrar modelo, skill o herramienta..."
                              className="w-52 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          )}
                        </div>

                        {frameoNotice && (
                          <p className="rounded-md border border-slate-200 bg-white/80 px-2.5 py-1.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                            {frameoNotice}
                          </p>
                        )}

                        {filteredFrameoModels.length > 0 && (
                          <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                            {filteredFrameoModels.map((fm) => {
                              const isSelected = model.trim() === fm.id;
                              return (
                                <button
                                  key={fm.id}
                                  type="button"
                                  onClick={() => applyFrameoModelSelection(fm)}
                                  className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors ${
                                    isSelected
                                      ? 'border-blue-600 bg-blue-50/80 dark:border-cyan-400 dark:bg-cyan-950/35'
                                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/70 dark:hover:border-slate-700'
                                  }`}
                                >
                                  <div className="flex w-full items-center justify-between gap-2">
                                    <span className="truncate font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                                      {fm.name && fm.name !== fm.id ? `${fm.name} (${fm.id})` : fm.id}
                                    </span>
                                    {fm.type && (
                                      <span className="shrink-0 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                        {fm.type}
                                      </span>
                                    )}
                                  </div>
                                  {fm.description && (
                                    <p className="line-clamp-2 text-[10px] text-slate-500 dark:text-slate-400">
                                      {fm.description}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap gap-1 pt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                                    {fm.resolutions && fm.resolutions.length > 0 && (
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                                        Res: {fm.resolutions.join('/')}
                                      </span>
                                    )}
                                    {fm.durations && fm.durations.length > 0 && (
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                                        Dur: {fm.durations.join('/')}s
                                      </span>
                                    )}
                                    {fm.aspect_ratios && fm.aspect_ratios.length > 0 && (
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                                        AR: {fm.aspect_ratios.join(', ')}
                                      </span>
                                    )}
                                    {fm.supports_audio && (
                                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                        Audio
                                      </span>
                                    )}
                                    {fm.supports_image_input && (
                                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                                        Img2Vid/Edit
                                      </span>
                                    )}
                                    {(fm.skills || []).map((sk) => (
                                      <span
                                        key={`sk-${fm.id}-${sk}`}
                                        className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                                      >
                                        Skill: {sk}
                                      </span>
                                    ))}
                                    {(fm.tools || []).map((tl) => (
                                      <span
                                        key={`tl-${fm.id}-${tl}`}
                                        className="rounded bg-indigo-50 px-1.5 py-0.5 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                                      >
                                        Tool: {tl}
                                      </span>
                                    ))}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {(frameoSkills.length > 0 || frameoTools.length > 0) && (
                          <div className="space-y-1.5 border-t border-slate-200/80 pt-2 dark:border-slate-800">
                            {frameoSkills.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="font-semibold text-slate-600 dark:text-slate-300">
                                  Skills Frameo:
                                </span>
                                {frameoSkills.map((sk, idx) => {
                                  const label =
                                    typeof sk === 'string'
                                      ? sk
                                      : typeof sk === 'object' && sk !== null
                                        ? String(
                                            (sk as Record<string, unknown>).name ||
                                              (sk as Record<string, unknown>).id ||
                                              JSON.stringify(sk),
                                          )
                                        : String(sk);
                                  return (
                                    <span
                                      key={`ws-sk-${idx}`}
                                      className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                                    >
                                      {label}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            {frameoTools.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="font-semibold text-slate-600 dark:text-slate-300">
                                  Herramientas Frameo:
                                </span>
                                {frameoTools.map((tl, idx) => {
                                  const label =
                                    typeof tl === 'string'
                                      ? tl
                                      : typeof tl === 'object' && tl !== null
                                        ? String(
                                            (tl as Record<string, unknown>).name ||
                                              (tl as Record<string, unknown>).id ||
                                              JSON.stringify(tl),
                                          )
                                        : String(tl);
                                  return (
                                    <span
                                      key={`ws-tl-${idx}`}
                                      className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200"
                                    >
                                      {label}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {(engine === 'custom-rest' || engine === 'comfyui') && (
                  <>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Plantilla JSON del cuerpo ({'{{prompt}}, {{model}}, {{aspectRatio}}, {{width}}, {{height}}, {{duration}}, {{seed}}'})
                      </label>
                      <textarea
                        rows={4}
                        value={bodyTemplate}
                        onChange={(e) => setBodyTemplate(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-cyan-300"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Ruta JSON de salida opcional (ej. data[0].url o video.url — vacío = auto-detectar)
                      </label>
                      <input
                        type="text"
                        value={outputPathHint}
                        onChange={(e) => setOutputPathHint(e.target.value)}
                        placeholder="Ej: output[0] o result.video_url"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </>
                )}
              </div>
              )}

              {/* Prompt & Options */}
              <div className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                <div className="space-y-1">
                  <label
                    htmlFor="media-prompt-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    3. Prompt creativo (sin restricciones ni filtros añadidos)
                  </label>
                  <textarea
                    id="media-prompt-input"
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={
                      targetKind === 'video'
                        ? 'Describe la escena, movimiento de cámara, iluminación y duración...'
                        : targetKind === 'sticker'
                          ? 'Describe el personaje o diseño de sticker (ej. zorro cyber estilizado, contorno grueso)...'
                          : targetKind === 'gif'
                            ? 'Describe la escena o animación para tu GIF...'
                            : 'Describe la imagen con total libertad (estilo, cámara, iluminación, detalles)...'
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Prompt negativo (opcional)
                    </label>
                    <input
                      type="text"
                      value={negativePrompt}
                      onChange={(e) => setNegativePrompt(e.target.value)}
                      placeholder="Elementos a evitar..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Proporción
                    </label>
                    <select
                      value={aspectRatio}
                      onChange={(e) => setAspectRatio(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {((!studioGenerateViaMcp && engine === 'frameo') || studioGenerateViaMcp) && (
                        <option value="auto">Auto (según modelo)</option>
                      )}
                      {Array.from(
                        new Set([
                          ...(studioGenerateViaMcp
                            ? [
                                ...(selectedMcpModelMeta?.aspectRatios || []),
                                ...(selectedMcpEndpointMeta?.aspectRatioOptions || []),
                              ]
                            : selectedFrameoModel?.aspect_ratios || []),
                          '1:1',
                          '16:9',
                          '9:16',
                          '4:3',
                          '3:4',
                        ]),
                      ).map((ar) => (
                        <option key={ar} value={ar}>
                          {ar}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(targetKind === 'video' ||
                  (!studioGenerateViaMcp && engine === 'frameo') ||
                  (studioGenerateViaMcp &&
                    (selectedMcpEndpointMeta?.supportsDuration ||
                      selectedMcpEndpointMeta?.supportsReferenceImage))) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {!studioGenerateViaMcp && engine === 'frameo' ? (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Duración opcional (segundos{selectedFrameoModel?.durations?.length ? `: ${selectedFrameoModel.durations.join(', ')}s` : ''})
                        </label>
                        {selectedFrameoModel?.durations && selectedFrameoModel.durations.length > 0 ? (
                          <select
                            value={frameoDurationSec}
                            onChange={(e) => setFrameoDurationSec(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value="">Auto (según modelo)</option>
                            {selectedFrameoModel.durations.map((d) => (
                              <option key={d} value={String(d)}>
                                {d}s
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={frameoDurationSec}
                            onChange={(e) => setFrameoDurationSec(e.target.value)}
                            placeholder="Vacío = auto según modelo"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Duración solicitada (segundos)
                        </label>
                        <input
                          type="number"
                          min={2}
                          max={15}
                          value={durationSec}
                          onChange={(e) => setDurationSec(Number(e.target.value) || 5)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    )}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Imagen inicial URL/Data opcional (Image-to-Video / Img2Img)
                      </label>
                      <input
                        type="text"
                        value={referenceImageUrl}
                        onChange={(e) => setReferenceImageUrl(e.target.value)}
                        placeholder="https://... o vacío"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                )}

                {!studioGenerateViaMcp && engine === 'frameo' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Resolución Frameo
                      </span>
                      {selectedFrameoModel?.resolutions && selectedFrameoModel.resolutions.length > 0 ? (
                        <select
                          value={frameoResolution}
                          onChange={(e) => setFrameoResolution(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        >
                          <option value="">Auto (según modelo)</option>
                          {selectedFrameoModel.resolutions.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={frameoResolution}
                          onChange={(e) => setFrameoResolution(e.target.value)}
                          placeholder="Auto / ej. 720p, 1080p, 4k..."
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                        />
                      )}
                    </label>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={frameoGenerateAudio}
                          disabled={selectedFrameoModel?.supports_audio === false}
                          onChange={(e) => setFrameoGenerateAudio(e.target.checked)}
                          className="h-3.5 w-3.5 accent-blue-600 disabled:opacity-40"
                        />
                        <span>
                          {selectedFrameoModel?.supports_audio === false
                            ? 'Audio no soportado por este modelo'
                            : 'Generar audio sincronizado (si aplica)'}
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {targetKind === 'sticker' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={autoStickerCutout}
                      onChange={(e) => setAutoStickerCutout(e.target.checked)}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                    <span>Recortar fondo automáticamente y añadir borde blanco die-cut (PNG transparente)</span>
                  </label>
                )}

                {targetKind === 'gif' && (
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                    <label className="flex items-center gap-2">
                      <span>Efecto de animación si el motor devuelve imagen:</span>
                      <select
                        value={gifEffectOnGen}
                        onChange={(e) => setGifEffectOnGen(e.target.value as GifMotionEffect)}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <option value="zoom-in">Zoom cinematográfico</option>
                        <option value="pan-lr">Paneo horizontal</option>
                        <option value="float">Flotación suave</option>
                        <option value="pulse">Pulso rítmico</option>
                        <option value="spin">Rotación</option>
                        <option value="glitch">Glitch</option>
                      </select>
                    </label>
                  </div>
                )}

                {!studioGenerateViaMcp && targetKind === 'video' && !mediaCapability.supportsVideo && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">
                          Botón de video deshabilitado para este modelo
                        </p>
                        <p className="mt-0.5 opacity-90">{mediaCapability.videoReason}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pl-6">
                      <button
                        type="button"
                        onClick={() => {
                          const videoPreset = GRADIO_SPACE_PRESETS.find((p) => p.kind === 'video');
                          handleSelectEnginePreset('gradio');
                          if (videoPreset) applyGradioSpacePreset(videoPreset);
                        }}
                        className="rounded-md border border-amber-400/70 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-white dark:border-amber-600/60 dark:bg-slate-900/80 dark:text-amber-200"
                      >
                        Cambiar a LTX-Video (Gradio gratis)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectEnginePreset('frameo')}
                        className="rounded-md border border-amber-400/70 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-white dark:border-amber-600/60 dark:bg-slate-900/80 dark:text-amber-200"
                      >
                        Cambiar a Frameo AI (Video)
                      </button>
                    </div>
                  </div>
                )}

                {genError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                    {genError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={profileNameInput}
                      onChange={(e) => setProfileNameInput(e.target.value)}
                      placeholder="Nombre para guardar..."
                      className="w-40 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleSaveConnectorProfile}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {savedNotice ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Save className="h-3.5 w-3.5" />}
                      <span>{savedNotice || 'Guardar motor'}</span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      isGenerating ||
                      mcpCalling ||
                      (studioGenerateViaMcp
                        ? !mcpConnectResult?.ok ||
                          !selectedMcpTool ||
                          (Boolean(selectedMcpEndpointMeta?.supportsPrompt) && !prompt.trim())
                        : !prompt.trim() || (targetKind === 'video' && !mediaCapability.supportsVideo))
                    }
                    title={
                      !studioGenerateViaMcp && targetKind === 'video' && !mediaCapability.supportsVideo
                        ? mediaCapability.videoReason
                        : undefined
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {isGenerating || mcpCalling ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{genStatusText || 'Generando...'}</span>
                      </>
                    ) : studioGenerateViaMcp ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>
                          Generar {selectedMcpEndpointMeta?.badgeLabel || 'con MCP'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>
                          Generar{' '}
                          {targetKind === 'video'
                            ? 'Video'
                            : targetKind === 'gif'
                              ? 'GIF'
                              : targetKind === 'sticker'
                                ? 'Sticker'
                                : 'Imagen'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>

            {/* Right Live Preview Column */}
            <div className="pi-neon-card rounded-xl p-5 lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Visor de Resultado
                </h2>
                {activePreview && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {activePreview.kind.toUpperCase()} · {activePreview.engineLabel}
                  </span>
                )}
              </div>

              {activePreview && isSafeDisplayMediaUrl(activePreview.dataUrl) ? (
                <div className="space-y-3">
                  <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950/90 flex items-center justify-center min-h-[280px] max-h-[420px] dark:border-slate-800">
                    {activePreview.mimeType.startsWith('video/') ? (
                      <video
                        src={activePreview.dataUrl}
                        controls
                        loop
                        autoPlay
                        playsInline
                        className="max-h-[400px] w-full object-contain"
                      />
                    ) : (
                      <img
                        src={activePreview.dataUrl}
                        alt={activePreview.title}
                        referrerPolicy="no-referrer"
                        className="max-h-[400px] w-full object-contain"
                      />
                    )}
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {activePreview.prompt}
                  </p>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const ext = activePreview.mimeType.includes('webm')
                          ? 'webm'
                          : activePreview.mimeType.includes('mp4')
                            ? 'mp4'
                            : activePreview.mimeType.includes('gif')
                              ? 'gif'
                              : activePreview.mimeType.includes('webp')
                                ? 'webp'
                                : 'png';
                        downloadDataUrl(
                          activePreview.dataUrl,
                          `piagent_${activePreview.kind}_${Date.now()}.${ext}`,
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Descargar</span>
                    </button>

                    {!activePreview.mimeType.startsWith('video/') && (
                      <button
                        type="button"
                        onClick={() => openItemInManualTool(activePreview, 'sticker')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                      >
                        <Sticker className="h-3.5 w-3.5" />
                        <span>Editar Sticker</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openItemInManualTool(activePreview, 'gif')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Film className="h-3.5 w-3.5" />
                      <span>Convertir a GIF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSendGalleryItemToChat(activePreview)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Enviar al Chat</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
                  <Sparkles className="h-8 w-8 text-slate-400 dark:text-slate-500 mb-2" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Listo para crear sin restricciones
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                    Elige cualquier motor gratuito, API externa o Space Gradio y pulsa Generar, o abre el Taller Manual para crear Stickers, GIFs y Videos localmente.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================
            TAB 2: LOCAL MANUAL STUDIO (NO API REQUIRED)
            ================================================================ */}
        {studioTab === 'manual' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <div className="pi-neon-card rounded-xl p-5 lg:col-span-7 space-y-5">
              {/* Sub-tool selector */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setManualTool('sticker')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      manualTool === 'sticker'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Creador de Stickers
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualTool('gif')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      manualTool === 'gif'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Creador de GIFs
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualTool('video')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      manualTool === 'video'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Video Storyboard
                  </button>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Subir imagen o video</span>
                  <input
                    type="file"
                    accept="image/*,video/mp4,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleManualFileUpload(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {/* Pick from existing gallery */}
              {gallery.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Usar creación reciente como base:
                  </span>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {gallery.slice(0, 8).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setManualSourceUrl(item.dataUrl);
                          setManualSourceMime(item.mimeType);
                          if (!item.mimeType.startsWith('video/')) {
                            setMultiFrameUrls((prev) =>
                              prev.includes(item.dataUrl) ? prev : [...prev, item.dataUrl],
                            );
                          }
                        }}
                        className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition-colors ${
                          manualSourceUrl === item.dataUrl
                            ? 'border-blue-600 dark:border-cyan-400'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                        title={item.title}
                      >
                        {item.mimeType.startsWith('video/') ? (
                          <div className="flex h-full w-full items-center justify-center bg-slate-900 text-white">
                            <Video className="h-5 w-5" />
                          </div>
                        ) : (
                          <img
                            src={item.dataUrl}
                            alt={item.title}
                            className="h-full w-full object-cover"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Sticker Tool */}
              {manualTool === 'sticker' && (
                <div className="space-y-4 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={stickerRemoveBg}
                        onChange={(e) => setStickerRemoveBg(e.target.checked)}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      <span>Eliminar fondo (transparencia alfa)</span>
                    </label>

                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={stickerAutoCorner}
                        onChange={(e) => setStickerAutoCorner(e.target.checked)}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      <span>Detectar color de fondo por esquina</span>
                    </label>

                    {!stickerAutoCorner && (
                      <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                        <span>Color a recortar:</span>
                        <input
                          type="color"
                          value={stickerBgColor}
                          onChange={(e) => setStickerBgColor(e.target.value)}
                          className="h-7 w-12 cursor-pointer rounded border border-slate-300 bg-transparent"
                        />
                      </label>
                    )}

                    <label className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      <span className="flex justify-between tabular-nums">
                        <span>Tolerancia recorte</span>
                        <span>{stickerTolerance}</span>
                      </span>
                      <input
                        type="range"
                        min={5}
                        max={110}
                        value={stickerTolerance}
                        onChange={(e) => setStickerTolerance(Number(e.target.value))}
                        className="w-full accent-blue-600"
                      />
                    </label>

                    <label className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      <span className="flex justify-between tabular-nums">
                        <span>Borde die-cut</span>
                        <span>{stickerBorderSize} px</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        value={stickerBorderSize}
                        onChange={(e) => setStickerBorderSize(Number(e.target.value))}
                        className="w-full accent-blue-600"
                      />
                    </label>

                    <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                      <span>Color del borde:</span>
                      <input
                        type="color"
                        value={stickerBorderColor}
                        onChange={(e) => setStickerBorderColor(e.target.value)}
                        className="h-7 w-12 cursor-pointer rounded border border-slate-300 bg-transparent"
                      />
                    </label>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Forma de recorte
                      </label>
                      <select
                        value={stickerShape}
                        onChange={(e) =>
                          setStickerShape(e.target.value as 'free' | 'circle' | 'rounded' | 'hex')
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <option value="free">Silueta libre</option>
                        <option value="circle">Circular</option>
                        <option value="rounded">Cuadrado redondeado</option>
                        <option value="hex">Hexágono</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Formato de salida
                      </label>
                      <select
                        value={stickerFormat}
                        onChange={(e) =>
                          setStickerFormat(e.target.value as 'image/png' | 'image/webp')
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <option value="image/png">PNG Transparente (512x512)</option>
                        <option value="image/webp">WebP Sticker (WhatsApp/Telegram)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Texto sobre el sticker (opcional)
                    </label>
                    <input
                      type="text"
                      value={stickerCaption}
                      onChange={(e) => setStickerCaption(e.target.value)}
                      placeholder="Ej. LISTO!, GG, PI AGENT..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleRunManualSticker}
                    disabled={manualProcessing || !manualSourceUrl}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {manualProcessing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sticker className="h-3.5 w-3.5" />
                    )}
                    <span>Procesar Sticker Transparente</span>
                  </button>
                </div>
              )}

              {/* GIF Tool */}
              {manualTool === 'gif' && (
                <div className="space-y-4 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {manualSourceMime.startsWith('video/')
                      ? 'Modo Video → GIF detectado: extraerá fotogramas reales del video y los comprimirá en formato GIF89a.'
                      : 'Modo Imagen(es) → GIF: anima una imagen o combina varias en una secuencia GIF binaria real.'}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {!manualSourceMime.startsWith('video/') && (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Efecto / Modo
                        </label>
                        <select
                          value={gifEffect}
                          onChange={(e) => setGifEffect(e.target.value as GifMotionEffect)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                        >
                          <option value="zoom-in">Zoom cinematográfico</option>
                          <option value="pan-lr">Paneo lateral</option>
                          <option value="float">Flotación</option>
                          <option value="pulse">Pulso</option>
                          <option value="spin">Giro</option>
                          <option value="glitch">Glitch</option>
                          <option value="sequence">Secuencia de escenas ({multiFrameUrls.length})</option>
                        </select>
                      </div>
                    )}

                    {manualSourceMime.startsWith('video/') && (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Inicio (seg)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={gifStartSec}
                          onChange={(e) => setGifStartSec(Number(e.target.value) || 0)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-800 dark:bg-slate-900"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Duración (seg)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        step={0.5}
                        value={gifDuration}
                        onChange={(e) => setGifDuration(Number(e.target.value) || 2.5)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        FPS ({gifFps})
                      </label>
                      <input
                        type="range"
                        min={6}
                        max={20}
                        value={gifFps}
                        onChange={(e) => setGifFps(Number(e.target.value))}
                        className="w-full accent-blue-600 mt-2"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Ancho (px)
                      </label>
                      <select
                        value={gifWidth}
                        onChange={(e) => setGifWidth(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <option value={256}>256 px (Ligero)</option>
                        <option value={384}>384 px (Equilibrado)</option>
                        <option value={512}>512 px (HD)</option>
                      </select>
                    </div>

                    {!manualSourceMime.startsWith('video/') && (
                      <div className="sm:col-span-2 space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Texto superpuesto (opcional)
                        </label>
                        <input
                          type="text"
                          value={gifCaption}
                          onChange={(e) => setGifCaption(e.target.value)}
                          placeholder="Texto del GIF..."
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleRunManualGif}
                    disabled={manualProcessing || (!manualSourceUrl && multiFrameUrls.length === 0)}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {manualProcessing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Film className="h-3.5 w-3.5" />
                    )}
                    <span>Codificar GIF Animado (.gif)</span>
                  </button>
                </div>
              )}

              {/* Video Storyboard Tool */}
              {manualTool === 'video' && (
                <div className="space-y-4 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Renderiza un video MP4/WebM real directamente en tu navegador a partir de tus imágenes generadas o subidas, sin necesidad de API externa.
                  </p>

                  {multiFrameUrls.length > 0 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span className="tabular-nums">
                        Escenas seleccionadas: {multiFrameUrls.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setMultiFrameUrls([])}
                        className="text-xs text-rose-600 hover:underline dark:text-rose-400"
                      >
                        Limpiar escenas
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Movimiento cámara
                      </label>
                      <select
                        value={videoMotion}
                        onChange={(e) =>
                          setVideoMotion(e.target.value as 'ken-burns' | 'pan' | 'static')
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <option value="ken-burns">Ken Burns (Zoom suave)</option>
                        <option value="pan">Paneo cinematográfico</option>
                        <option value="static">Fijo</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Segundos por escena
                      </label>
                      <input
                        type="number"
                        min={1.5}
                        max={8}
                        step={0.5}
                        value={videoSlideSec}
                        onChange={(e) => setVideoSlideSec(Number(e.target.value) || 2.5)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Subtítulo opcional
                      </label>
                      <input
                        type="text"
                        value={videoCaption}
                        onChange={(e) => setVideoCaption(e.target.value)}
                        placeholder="Título del clip..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleRunManualVideo}
                    disabled={manualProcessing || (!manualSourceUrl && multiFrameUrls.length === 0)}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {manualProcessing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    <span>Renderizar Video Local (.webm)</span>
                  </button>
                </div>
              )}

              {manualError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                  {manualError}
                </div>
              )}
            </div>

            {/* Source & Output Preview */}
            <div className="pi-neon-card rounded-xl p-5 lg:col-span-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Lienzo de Origen y Resultado
              </h2>
              {manualSourceUrl && isSafeDisplayMediaUrl(manualSourceUrl) ? (
                <div className="space-y-2">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Archivo base cargado
                  </span>
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950/90 flex items-center justify-center min-h-[180px] max-h-[240px] dark:border-slate-800">
                    {manualSourceMime.startsWith('video/') ? (
                      <video
                        src={manualSourceUrl}
                        controls
                        className="max-h-[220px] w-full object-contain"
                      />
                    ) : (
                      <img
                        src={manualSourceUrl}
                        alt="Origen manual"
                        className="max-h-[220px] w-full object-contain"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[160px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-4 text-center dark:border-slate-700">
                  <Layers className="h-6 w-6 text-slate-400 mb-1.5" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sube una imagen/video o haz clic en una creación de la galería.
                  </p>
                </div>
              )}

              {activePreview && isSafeDisplayMediaUrl(activePreview.dataUrl) && (
                <div className="space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      Último resultado ({activePreview.kind.toUpperCase()})
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          downloadDataUrl(
                            activePreview.dataUrl,
                            `piagent_${activePreview.kind}_${Date.now()}.${
                              activePreview.mimeType.includes('webm')
                                ? 'webm'
                                : activePreview.mimeType.includes('gif')
                                  ? 'gif'
                                  : activePreview.mimeType.includes('webp')
                                    ? 'webp'
                                    : 'png'
                            }`,
                          )
                        }
                        className="text-xs font-medium text-blue-700 hover:underline dark:text-cyan-400"
                      >
                        Descargar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendGalleryItemToChat(activePreview)}
                        className="text-xs font-medium text-slate-700 hover:underline dark:text-slate-200"
                      >
                        Enviar al Chat
                      </button>
                    </div>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-[repeating-conic-gradient(#cbd5e1_0%_25%,transparent_0%_50%)] [background-size:16px_16px] flex items-center justify-center min-h-[180px] max-h-[240px] dark:border-slate-800 dark:bg-[repeating-conic-gradient(#1e293b_0%_25%,#0f172a_0%_50%)]">
                    {activePreview.mimeType.startsWith('video/') ? (
                      <video
                        src={activePreview.dataUrl}
                        controls
                        loop
                        className="max-h-[220px] w-full object-contain"
                      />
                    ) : (
                      <img
                        src={activePreview.dataUrl}
                        alt={activePreview.title}
                        className="max-h-[220px] w-full object-contain"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================
            TAB 3: INTEGRATED WEB PLATFORMS (NO API — USE INSIDE PIAGENT)
            ================================================================ */}
        {studioTab === 'web' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Left Platform Directory + Prompt & Capture Bridge */}
            <div className="pi-neon-card rounded-xl p-5 lg:col-span-4 space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Plataformas Web (Sin API)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Abre plataformas directamente dentro de PiAgent, inicia sesión si lo permiten o usa el Puente Ligero en Spaces pesados para no saturar tu navegador.
                </p>
              </div>

              {/* Custom URL Launcher */}
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  URL de cualquier plataforma web o local
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={webUrl}
                    onChange={(e) => setWebUrl(e.target.value)}
                    placeholder="https://... o http://127.0.0.1:7860"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleInspectWeb(webUrl, 'URL Personalizada')}
                    disabled={webInspecting}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {webInspecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Abrir'}
                  </button>
                </div>
              </div>

              {/* Catalog list */}
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                {WEB_PLATFORM_CATALOG.map((plat) => (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => void handleInspectWeb(plat.url, plat.name)}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                      webUrl === plat.url
                        ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/70 dark:hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {plat.name}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {plat.category.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {plat.note}
                    </p>
                  </button>
                ))}
              </div>

              {/* Prompt Copy Helper */}
              <div className="border-t border-slate-200/80 pt-3 space-y-2 dark:border-slate-800">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Borrador rápido de prompt (para pegar en la plataforma)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={webPromptHelper}
                    onChange={(e) => setWebPromptHelper(e.target.value)}
                    placeholder="Escribe tu prompt aquí..."
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!webPromptHelper.trim()) return;
                      await navigator.clipboard.writeText(webPromptHelper).catch(() => {});
                      setCopiedWebPrompt(true);
                      setTimeout(() => setCopiedWebPrompt(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    {copiedWebPrompt ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedWebPrompt ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              </div>

              {/* Capture Output Back into PiAgent */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer?.files?.[0];
                  if (f) {
                    void handleManualFileUpload(f).then(() => {
                      setStudioTab('manual');
                    });
                  }
                }}
                className="border-t border-slate-200/80 pt-3 space-y-2 dark:border-slate-800"
              >
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Traer resultado a PiAgent (pega URL o arrastra imagen/video):
                </span>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={webCaptureUrl}
                    onChange={(e) => setWebCaptureUrl(e.target.value)}
                    placeholder="https://... (URL de imagen, GIF o video)"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-800 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleImportWebAssetUrl}
                    disabled={webImporting || !webCaptureUrl.trim()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                  >
                    {webImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>Importar</span>
                  </button>
                </div>
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-600 hover:border-blue-500 dark:border-slate-700 dark:text-slate-400">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Subir o soltar archivo generado para editar/enviar al chat</span>
                  <input
                    type="file"
                    accept="image/*,video/mp4,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void fileToDataUrl(f).then((dataUrl) => {
                          const mime = f.type || 'image/png';
                          const kind: MediaKind = mime.startsWith('video/')
                            ? 'video'
                            : mime === 'image/gif'
                              ? 'gif'
                              : 'image';
                          onAddToGallery(
                            createMediaGalleryItem({
                              kind,
                              title: f.name,
                              prompt: webPromptHelper || f.name,
                              engineLabel: activeWebLabel,
                              mimeType: mime,
                              dataUrl,
                            }),
                          );
                          setManualSourceUrl(dataUrl);
                          setManualSourceMime(mime);
                        });
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {/* Right Embedded Platform Viewport */}
            <div className="pi-neon-card rounded-xl p-3 sm:p-4 min-w-0 lg:col-span-8 flex flex-col gap-3 min-h-[380px] sm:min-h-[500px] lg:min-h-[600px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {activeWebLabel}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {webStatus?.finalUrl || webUrl}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {webStatus?.isGradio && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!guardAuth('conectar el puente ligero de Gradio')) return;
                        setEngine('gradio');
                        setEndpointUrl(webStatus.finalUrl || webUrl);
                        setStudioTab('generate');
                        void inspectGradioSpace(webStatus.finalUrl || webUrl).then((r) => {
                          if (r.ok && r.endpoints?.length) {
                            setGradioEndpoints(r.endpoints);
                            setGradioInspectedUrl(r.spaceUrl || webStatus.finalUrl || webUrl);
                            const preferred = pickPreferredGradioEndpoint(r.endpoints, targetKind);
                            if (preferred) setGradioFnName(preferred.name);
                          }
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>Usar Puente Ligero (Sin cargar web pesada)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setWebSuspended((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    <span>{webSuspended ? 'Reanudar visor' : 'Ahorrar RAM'}</span>
                  </button>

                  {isSafeDisplayMediaUrl(webStatus?.finalUrl || webUrl) && (
                    <a
                      href={webStatus?.finalUrl || webUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Abrir en pestaña</span>
                    </a>
                  )}
                </div>
              </div>

              {webStatus && (
                <div
                  className={`rounded-lg px-3 py-2 text-xs ${
                    webStatus.embeddable
                      ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                      : 'border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200'
                  }`}
                >
                  <span>{webStatus.reason}</span>
                  {!webStatus.embeddable && !forceIframe && (
                    <button
                      type="button"
                      onClick={() => setForceIframe(true)}
                      className="ml-2 font-semibold underline"
                    >
                      Intentar cargar aquí de todos modos
                    </button>
                  )}
                </div>
              )}

              {webSuspended ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
                  <PauseCircle className="h-8 w-8 text-slate-400 mb-2" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Visor suspendido para ahorrar memoria
                  </p>
                  <button
                    type="button"
                    onClick={() => setWebSuspended(false)}
                    className="mt-3 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white dark:bg-blue-600"
                  >
                    Reanudar plataforma
                  </button>
                </div>
              ) : webStatus && !webStatus.embeddable && !forceIframe ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700 space-y-3">
                  <Globe className="h-9 w-9 text-amber-500" />
                  <div className="max-w-md space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {activeWebLabel} bloquea inicio de sesión dentro de marcos integrados
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      El proveedor impide cargar su ventana de acceso en un iframe por política de seguridad. Inicia sesión en su pestaña directa con el botón inferior y arrastra o pega tu creación en el panel izquierdo de PiAgent.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <a
                      href={webStatus.finalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Iniciar sesión y usar {activeWebLabel}</span>
                    </a>
                  </div>
                </div>
              ) : isSafeDisplayMediaUrl(webStatus?.finalUrl || webUrl) ? (
                <iframe
                  title={`Visor integrado ${activeWebLabel}`}
                  src={webStatus?.finalUrl || webUrl}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
                  allow="clipboard-read; clipboard-write"
                  className="w-full flex-1 min-h-[340px] sm:min-h-[450px] lg:min-h-[520px] rounded-xl border border-slate-200 bg-white dark:border-slate-800"
                />
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                  Introduce una URL http:// o https:// válida y pulsa Abrir.
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================
            TAB 4: MCP (MODEL CONTEXT PROTOCOL) MULTIMEDIA CONNECTORS
            ================================================================ */}
        {studioTab === 'mcp' && (
          <div className="space-y-5">
            {/* Sub-view Bar: Gestión MCP (Registro y Estado) vs Estudio Gráfico MCP */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  Gestión MCP · Estudio Gráfico y Conectores
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Conecta cualquier servidor MCP y genera imágenes, videos o contenido escribiendo directamente en español, sin editar JSON ni peticiones técnicas.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950 shrink-0">
                <button
                  type="button"
                  onClick={() => setMcpSubView('register')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    mcpSubView === 'register'
                      ? 'bg-slate-900 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Gestión de Servidores</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMcpSubView('explore')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    mcpSubView === 'explore'
                      ? 'bg-slate-900 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Estudio Gráfico MCP</span>
                </button>
              </div>
            </div>

            {mcpSubView === 'register' ? (
              <McpServerRegistryView
                config={config}
                savedServers={savedMcpServers}
                isAuthenticated={isAuthenticated}
                onRequireAuth={onRequireAuth}
                onSaveServer={(profile) => {
                  const current = savedMcpServersRef.current;
                  const next = [profile, ...current.filter((s) => s.id !== profile.id)];
                  savedMcpServersRef.current = next;
                  onUpdateConfig({ savedMcpServers: next });
                }}
                onUpsertServersBatch={(profiles) => {
                  const current = [...savedMcpServersRef.current];
                  for (const prof of profiles) {
                    const targetKey = (prof.command || prof.serverUrl).trim().toLowerCase();
                    const existingIdx = current.findIndex(
                      (s) =>
                        s.id === prof.id ||
                        (s.command || s.serverUrl).trim().toLowerCase() === targetKey,
                    );
                    if (existingIdx >= 0) {
                      current[existingIdx] = {
                        ...current[existingIdx],
                        ...prof,
                        id: current[existingIdx].id,
                      };
                    } else {
                      current.unshift(prof);
                    }
                  }
                  savedMcpServersRef.current = current;
                  onUpdateConfig({ savedMcpServers: current });
                }}
                onUpdateServer={(id, patch) => {
                  const current = savedMcpServersRef.current;
                  const next = current.map((s) => (s.id === id ? { ...s, ...patch } : s));
                  savedMcpServersRef.current = next;
                  onUpdateConfig({ savedMcpServers: next });
                }}
                onBatchUpdateServers={(updates) => {
                  if (updates.length === 0) return;
                  const map = new Map(updates.map((u) => [u.id, u.patch]));
                  const next = savedMcpServersRef.current.map((s) => {
                    const p = map.get(s.id);
                    return p ? { ...s, ...p } : s;
                  });
                  savedMcpServersRef.current = next;
                  onUpdateConfig({ savedMcpServers: next });
                }}
                onDeleteServer={(id) => {
                  const next = savedMcpServersRef.current.filter((s) => s.id !== id);
                  savedMcpServersRef.current = next;
                  onUpdateConfig({ savedMcpServers: next });
                }}
                onUseServerInExplorer={(prof, preconnected, preselectedTool) => {
                  handleLoadMcpProfile(prof, preconnected, preselectedTool);
                  setMcpSubView('explore');
                }}
              />
            ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Left Column: Graphical Endpoints + Collapsible Connection Panel */}
            <div className="pi-neon-card rounded-xl p-4 sm:p-5 min-w-0 lg:col-span-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {mcpConnectResult?.ok
                      ? 'Endpoints Gráficos MCP'
                      : 'Conector Universal MCP'}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {mcpConnectResult?.ok
                      ? 'Elige el tipo de generación o endpoint disponible y escribe tu solicitud normalmente a la derecha.'
                      : '1. Elige un servidor o plantilla · 2. Conecta · 3. Genera contenido escribiendo de forma natural.'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {mcpConnectResult?.ok && (
                    <button
                      type="button"
                      onClick={() => setMcpConfigExpanded((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Plug className="h-3 w-3" />
                      <span>{mcpConfigExpanded ? 'Ocultar conexión' : 'Cambiar servidor'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMcpSubView('register')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Registrar nuevo</span>
                  </button>
                </div>
              </div>

              {(!mcpConnectResult?.ok || mcpConfigExpanded) && (
                <div className="space-y-4">

              <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    ¿Conectando Google Flow MCP en PC (.exe)?
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMcpProfileName('Google Flow MCP (Stdio)');
                        setMcpTransport('stdio');
                        setMcpServerUrl('gflow mcp run');
                        setMcpAuthMode('none');
                        setMcpSecretEnvVar('NONE');
                        setMcpConnectResult(null);
                        setMcpError(null);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Stdio (gflow mcp run)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMcpProfileName('Google Flow MCP (HTTP)');
                        setMcpTransport('streamable-http');
                        setMcpServerUrl('http://127.0.0.1:8000/mcp');
                        setMcpAuthMode('none');
                        setMcpSecretEnvVar('NONE');
                        setMcpUseCorporateProxy(false);
                        setMcpConnectResult(null);
                        setMcpError(null);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      HTTP local (127.0.0.1:8000)
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExplorerGflowGuide((v) => !v)}
                      className="text-[10px] font-semibold text-blue-600 hover:underline dark:text-cyan-400"
                    >
                      {showExplorerGflowGuide ? 'Ocultar comandos' : 'Ver comandos PowerShell'}
                    </button>
                  </div>
                </div>
                {showExplorerGflowGuide && (
                  <div className="space-y-1.5 border-t border-slate-200 pt-2 text-[10px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    {[
                      {
                        k: 'install',
                        label: '1. Instalar gflow-cli:',
                        cmd: 'uv tool install --from git+https://github.com/ffroliva/gflow-cli gflow-cli',
                      },
                      {
                        k: 'auth',
                        label: '2. Autenticar Chrome:',
                        cmd: 'gflow auth login --browser chrome',
                      },
                      {
                        k: 'serve',
                        label: '3. (Solo si usas HTTP local):',
                        cmd: 'gflow serve --host 127.0.0.1 --port 8000',
                      },
                    ].map((row) => (
                      <div key={row.k} className="flex items-center gap-1.5">
                        <span className="shrink-0 font-medium">{row.label}</span>
                        <code className="min-w-0 flex-1 truncate rounded bg-white px-1.5 py-0.5 font-mono dark:bg-slate-900">
                          {row.cmd}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(row.cmd);
                            setCopiedExplorerCmd(row.k);
                            window.setTimeout(() => setCopiedExplorerCmd(null), 1500);
                          }}
                          className="shrink-0 text-blue-600 hover:underline dark:text-cyan-400"
                        >
                          {copiedExplorerCmd === row.k ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Saved MCP Servers */}
              {savedMcpServers.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Servidores MCP guardados ({savedMcpServers.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {savedMcpServers.map((prof) => (
                      <div
                        key={prof.id}
                        className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <button
                          type="button"
                          onClick={() => void handleQuickConnectSavedMcp(prof)}
                          className="px-2.5 py-1 font-medium text-slate-800 hover:text-blue-700 dark:text-slate-200 dark:hover:text-cyan-300 truncate max-w-[180px]"
                        >
                          {prof.name}
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar servidor ${prof.name}`}
                          onClick={() =>
                            onUpdateConfig({
                              savedMcpServers: savedMcpServers.filter((s) => s.id !== prof.id),
                            })
                          }
                          className="px-1.5 py-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Presets Quick Selector */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Plantillas MCP rápidas
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {MCP_SERVER_CATALOG.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setMcpServerUrl(preset.serverUrl);
                        setMcpTransport(preset.transport);
                        setMcpAuthMode(preset.authMode);
                        setMcpSecretEnvVar(preset.secretEnvVar);
                        setMcpConnectResult(null);
                        setMcpError(null);
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        mcpServerUrl === preset.serverUrl
                          ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/30'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/70'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {preset.name}
                      </p>
                      <p className="mt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {preset.transport} · {preset.serverUrl}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Connection Form */}
              <form onSubmit={handleConnectMcp} className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-slate-800">
                <div className="space-y-1">
                  <label
                    htmlFor="mcp-server-url-input"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    {mcpTransport === 'stdio'
                      ? 'Comando del Servidor MCP (Stdio)'
                      : 'URL del Servidor MCP (Streamable HTTP o SSE)'}
                  </label>
                  <input
                    id="mcp-server-url-input"
                    type="text"
                    value={mcpServerUrl}
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      const parsedCli = parseMcpCliCommand(rawVal);
                      if (parsedCli) {
                        setMcpProfileName(parsedCli.name);
                        setMcpTransport(parsedCli.transport);
                        setMcpServerUrl(parsedCli.serverUrl);
                        setMcpAuthMode(parsedCli.authMode);
                        setMcpSecretEnvVar(parsedCli.secretEnvVar);
                        setMcpConnectResult(null);
                        setMcpError(null);
                        setMcpOAuthChallenge(null);
                        return;
                      }
                      setMcpServerUrl(rawVal);
                    }}
                    placeholder={
                      mcpTransport === 'stdio'
                        ? 'gflow mcp run, uvx gflow-cli mcp run o npx -y ...'
                        : 'http://127.0.0.1:8000/mcp, https://mcp.frameo.ai/mcp o pega gemini mcp add ...'
                    }
                    className={`w-full rounded-lg border bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
                      !mcpUrlCheck.valid
                        ? 'border-rose-500 focus:border-rose-600'
                        : 'border-slate-200 focus:border-blue-600 dark:border-slate-800'
                    }`}
                  />
                  {!mcpUrlCheck.valid && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">
                      {mcpUrlCheck.message}
                    </p>
                  )}
                  {isGoogleFlowMcpTarget(mcpServerUrl, mcpProfileName) && (
                    <p className="rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-slate-200">
                      Google Flow (<code className="font-mono">gflow-cli</code>) requiere{' '}
                      <code className="font-mono">gflow auth login --browser chrome</code> en tu máquina. En la nube usa un túnel HTTPS hacia <code className="font-mono">gflow serve</code> + <code className="font-mono">GFLOW_CLI_DAEMON_TOKEN</code>; en local (<code className="font-mono">npm run dev</code>) también funciona vía Stdio (<code className="font-mono">gflow mcp run</code>).
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Transporte
                    </span>
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as McpTransportType)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="auto">Auto (HTTP → SSE)</option>
                      <option value="streamable-http">Streamable HTTP</option>
                      <option value="sse">SSE clásico (/sse)</option>
                      <option value="stdio">Stdio (Comando local)</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Autenticación
                    </span>
                    <select
                      value={mcpAuthMode}
                      onChange={(e) => setMcpAuthMode(e.target.value as MediaAuthMode)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="none">Sin Auth</option>
                      <option value="bearer">Bearer</option>
                      <option value="x-api-key">x-api-key</option>
                      <option value="key">Key</option>
                      <option value="token">Token</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Secret (Env Var)
                    </span>
                    <select
                      value={mcpSecretEnvVar}
                      onChange={(e) => setMcpSecretEnvVar(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {MEDIA_SECRET_SUGGESTIONS.map((v) => (
                        <option key={v} value={v}>
                          {v === 'NONE' ? 'Sin API Key' : v}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mcpUseCorporateProxy}
                    onChange={(e) => setMcpUseCorporateProxy(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  <span>
                    Heredar CORPORATE_PROXY_URL y cabeceras del Panel de Control
                    {config.proxyEnabled && config.corporateProxyUrl
                      ? ` (${config.corporateProxyUrl})`
                      : ''}
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={mcpProfileName}
                      onChange={(e) => setMcpProfileName(e.target.value)}
                      placeholder="Guardar como..."
                      className="w-36 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={!mcpUrlCheck.valid}
                      onClick={handleSaveMcpProfile}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {mcpSavedNotice ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Save className="h-3.5 w-3.5" />}
                      <span>{mcpSavedNotice || 'Guardar'}</span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={!mcpUrlCheck.valid || mcpConnecting}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {mcpConnecting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Conectando MCP...</span>
                      </>
                    ) : (
                      <>
                        <Plug className="h-3.5 w-3.5" />
                        <span>Conectar e Inspeccionar</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
                </div>
              )}

              {mcpError && (
                <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                  <p>{mcpError}</p>
                  {mcpOAuthChallenge && (
                    <button
                      type="button"
                      disabled={mcpStartingOAuth}
                      onClick={() => void handleStartExplorerOAuth()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      {mcpStartingOAuth ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plug className="h-3.5 w-3.5" />
                      )}
                      <span>Iniciar sesión OAuth MCP</span>
                    </button>
                  )}
                </div>
              )}

              {/* Connected Server Graphical Endpoints */}
              {mcpConnectResult?.ok && (
                <div className={`space-y-3 ${mcpConfigExpanded ? 'border-t border-slate-200/80 pt-4 dark:border-slate-800' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                    <div className="min-w-0">
                      <span className="font-semibold">
                        {mcpConnectResult.serverInfo?.name || 'Servidor MCP Conectado'}
                      </span>
                      {mcpConnectResult.serverInfo?.version && (
                        <span className="ml-1.5 font-mono text-[10px] opacity-80">
                          v{mcpConnectResult.serverInfo.version}
                        </span>
                      )}
                      {mcpConnectResult.oauthConnected && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!guardAuth('cerrar la sesión OAuth MCP')) return;
                            await logoutMcpOAuth(mcpConnectResult.serverUrl);
                            setMcpConnectResult(null);
                          }}
                          className="ml-2 underline text-[10px] opacity-80 hover:opacity-100"
                        >
                          Cerrar sesión OAuth
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[10px] tabular-nums">
                        {mcpConnectResult.tools.length} endpoints · {mcpConnectResult.latencyMs} ms
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setStudioGenerateViaMcp(true);
                          setStudioTab('generate');
                        }}
                        className="rounded border border-emerald-300 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-white dark:border-emerald-800 dark:bg-slate-900/80 dark:text-emerald-200 whitespace-nowrap"
                      >
                        Usar en Generar
                      </button>
                    </div>
                  </div>

                  {mcpConnectResult.tools.length > 0 ? (
                    <>
                      <input
                        type="search"
                        value={mcpToolSearch}
                        onChange={(e) => setMcpToolSearch(e.target.value)}
                        placeholder={`Buscar entre ${mcpConnectResult.tools.length} endpoints MCP...`}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
                        {filteredGraphicalMcpEndpoints.map((ep) => {
                          const active = selectedMcpTool?.name === ep.tool.name;
                          return (
                            <button
                              key={ep.tool.name}
                              type="button"
                              onClick={() => handleSelectMcpTool(ep.tool)}
                              className={`w-full flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-50/75 dark:border-cyan-400 dark:bg-cyan-950/35'
                                  : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/70'
                              }`}
                            >
                              <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950 shrink-0">
                                {renderMcpEndpointIcon(ep.kind)}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {ep.displayTitle}
                                  </span>
                                  <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                    {ep.badgeLabel}
                                  </span>
                                </div>
                                {ep.summary && (
                                  <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                                    {mcpTr(ep.summary)}
                                  </p>
                                )}
                                <span className="block font-mono text-[10px] text-slate-400 truncate">
                                  {ep.tool.name}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      El servidor MCP conectó correctamente pero no expuso endpoints públicos en tools/list.
                    </p>
                  )}

                  {mcpConnectResult.resources.length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          Recursos expuestos ({mcpConnectResult.resources.length})
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">
                          Clic para inspeccionar
                        </span>
                      </div>
                      <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Datos de solo lectura del servidor (historial de generaciones, selecciones o catálogos). Pulsa cualquiera para leer su contenido o deja que el orquestador @MCP los consulte automáticamente.
                      </p>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                        {mcpConnectResult.resources.map((r) => {
                          const isReading = mcpReadingResourceUri === r.uri;
                          const isSelectedRes = mcpResourceResult?.uri === r.uri;
                          return (
                            <button
                              key={r.uri}
                              type="button"
                              disabled={Boolean(mcpReadingResourceUri)}
                              onClick={() => void handleReadMcpResource(r)}
                              title={`${r.name || r.uri}${r.description ? ` — ${r.description}` : ''}`}
                              className={`w-full flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors ${
                                isSelectedRes
                                  ? 'border-blue-500 bg-blue-50/70 text-blue-900 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-100'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <span className="block font-mono text-[10px] font-medium truncate">
                                  {r.name || r.uri}
                                </span>
                                {r.name && r.name !== r.uri && (
                                  <span className="block font-mono text-[9px] text-slate-400 truncate">
                                    {r.uri}
                                  </span>
                                )}
                              </div>
                              {isReading ? (
                                <Loader2 className="h-3 w-3 animate-spin text-blue-600 dark:text-cyan-400 shrink-0" />
                              ) : (
                                <ExternalLink className="h-3 w-3 text-slate-400 shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Branded Native MCP Executor Studio + Result Viewer */}
            <div className="pi-neon-card rounded-xl p-5 lg:col-span-7 space-y-4">
              {mcpConnectResult?.ok && (() => {
                const activeBrandServer = {
                  name: mcpConnectResult.serverInfo?.name || mcpServerUrl.trim() || 'MCP',
                  serverUrl: mcpServerUrl.trim(),
                  lastServerInfo: mcpConnectResult.serverInfo?.name,
                };
                const activeBrand = resolveMcpBrand(activeBrandServer);
                const activeAlias = buildMcpMentionAlias(activeBrandServer);
                return (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <McpBrandBadge server={activeBrandServer} size="md" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {activeBrand.displayName} · Ejecutor nativo
                            </span>
                            <span className="font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                              @{activeAlias}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                            {activeBrand.executorTagline}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                        Flujos rápidos:
                      </span>
                      {MCP_CREATIVE_WORKFLOWS.map((wf) => (
                        <button
                          key={wf.kind}
                          type="button"
                          onClick={() => {
                            if (wf.aspectRatio) setAspectRatio(wf.aspectRatio);
                            if (wf.defaultDurationSec) setDurationSec(wf.defaultDurationSec);
                            if (!prompt.trim()) setPrompt(wf.samplePrompt);
                            setMcpShowTechPanel(false);
                          }}
                          title={wf.guidanceHint}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-cyan-500 dark:hover:text-cyan-300"
                        >
                          {wf.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  {selectedMcpEndpointMeta ? (
                    renderMcpEndpointIcon(selectedMcpEndpointMeta.kind)
                  ) : (
                    <Sparkles className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                      {selectedMcpEndpointMeta
                        ? selectedMcpEndpointMeta.displayTitle
                        : 'Estudio Gráfico MCP'}
                    </h2>
                    {selectedMcpTool && (
                      <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {selectedMcpEndpointMeta?.badgeLabel} · {selectedMcpTool.name}
                      </p>
                    )}
                  </div>
                </div>
                {selectedMcpTool && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMcpShowOriginalLang((v) => !v)}
                      title="Alternar idioma entre Español y texto original del servidor MCP"
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Globe className="h-3 w-3 text-blue-600 dark:text-cyan-400" />
                      <span>
                        {mcpTranslating
                          ? 'Traduciendo...'
                          : mcpShowOriginalLang
                            ? 'Original'
                            : 'Español'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMcpShowTechPanel((v) => !v)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>{mcpShowTechPanel ? 'Vista Simple' : 'Ajustes técnicos / JSON'}</span>
                    </button>
                  </div>
                )}
              </div>

              {selectedMcpTool && selectedMcpEndpointMeta ? (
                mcpShowTechPanel ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Modo técnico avanzado (campos individuales del esquema o JSON manual)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!mcpRawJsonMode) {
                          setMcpRawArgsText(JSON.stringify(mcpToolArgs, null, 2));
                        } else {
                          try {
                            const parsed = JSON.parse(mcpRawArgsText || '{}') as Record<string, unknown>;
                            setMcpToolArgs(parsed);
                          } catch {
                            // keep previous form state
                          }
                        }
                        setMcpRawJsonMode((v) => !v);
                      }}
                      className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      {mcpRawJsonMode ? 'Modo Campos' : 'Modo JSON'}
                    </button>
                  </div>

                  {mcpRawJsonMode ? (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Argumentos JSON para ejecución MCP
                      </label>
                      <textarea
                        rows={6}
                        value={mcpRawArgsText}
                        onChange={(e) => setMcpRawArgsText(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-cyan-300"
                      />
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {Object.entries(selectedMcpTool.inputSchema?.properties || {}).length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Este endpoint no requiere argumentos de entrada.
                        </p>
                      ) : (
                        Object.entries(selectedMcpTool.inputSchema?.properties || {}).map(
                          ([key, prop]) => {
                            const required = Boolean(
                              selectedMcpTool.inputSchema?.required?.includes(key),
                            );
                            const primaryType = Array.isArray(prop.type)
                              ? prop.type[0]
                              : prop.type || 'string';
                            const val = mcpToolArgs[key];

                            return (
                              <div key={key} className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <label className="text-[11px] font-mono font-medium text-slate-800 dark:text-slate-200">
                                    {key}
                                    {required && (
                                      <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>
                                    )}
                                  </label>
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {primaryType}
                                  </span>
                                </div>

                                {Array.isArray(prop.enum) && prop.enum.length > 0 ? (
                                  <select
                                    value={String(val ?? prop.enum[0])}
                                    onChange={(e) =>
                                      setMcpToolArgs((prev) => ({
                                        ...prev,
                                        [key]: e.target.value,
                                      }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                                  >
                                    {prop.enum.map((opt) => (
                                      <option key={String(opt)} value={String(opt)}>
                                        {String(opt)}
                                      </option>
                                    ))}
                                  </select>
                                ) : primaryType === 'boolean' ? (
                                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(val)}
                                      onChange={(e) =>
                                        setMcpToolArgs((prev) => ({
                                          ...prev,
                                          [key]: e.target.checked,
                                        }))
                                      }
                                      className="h-3.5 w-3.5 accent-blue-600"
                                    />
                                    <span>{mcpTr(prop.description) || 'Activar parámetro'}</span>
                                  </label>
                                ) : primaryType === 'number' || primaryType === 'integer' ? (
                                  <input
                                    type="number"
                                    value={val === undefined || val === null || val === '' ? '' : Number(val)}
                                    onChange={(e) =>
                                      setMcpToolArgs((prev) => ({
                                        ...prev,
                                        [key]:
                                          e.target.value === ''
                                            ? ''
                                            : Number(e.target.value),
                                      }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                                  />
                                ) : primaryType === 'object' || primaryType === 'array' ? (
                                  <textarea
                                    rows={3}
                                    value={
                                      typeof val === 'string'
                                        ? val
                                        : JSON.stringify(val ?? (primaryType === 'array' ? [] : {}), null, 2)
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      try {
                                        const parsed = JSON.parse(raw);
                                        setMcpToolArgs((prev) => ({ ...prev, [key]: parsed }));
                                      } catch {
                                        setMcpToolArgs((prev) => ({ ...prev, [key]: raw }));
                                      }
                                    }}
                                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                                  />
                                ) : /prompt|text|description|query|input/i.test(key) ? (
                                  <textarea
                                    rows={2}
                                    value={String(val ?? '')}
                                    onChange={(e) =>
                                      setMcpToolArgs((prev) => ({
                                        ...prev,
                                        [key]: e.target.value,
                                      }))
                                    }
                                    placeholder={mcpTr(prop.description) || `Escribe ${key}...`}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                                  />
                                ) : (
                                  <input
                                    type="text"
                                    value={String(val ?? '')}
                                    onChange={(e) =>
                                      setMcpToolArgs((prev) => ({
                                        ...prev,
                                        [key]: e.target.value,
                                      }))
                                    }
                                    placeholder={mcpTr(prop.description) || ''}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                                  />
                                )}

                                {prop.description && primaryType !== 'boolean' && (
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {mcpTr(prop.description)}
                                  </p>
                                )}
                              </div>
                            );
                          },
                        )
                      )}
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mcpAutoAddToGallery}
                      onChange={(e) => setMcpAutoAddToGallery(e.target.checked)}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                    <span>Guardar automáticamente imágenes/videos devueltos en la Galería de Sesión</span>
                  </label>

                  <button
                    type="button"
                    disabled={mcpCalling}
                    onClick={() => void handleCallMcpTool()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {mcpCalling ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Ejecutando {selectedMcpTool.name}...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        <span>Ejecutar Endpoint ({selectedMcpTool.name})</span>
                      </>
                    )}
                  </button>
                </div>
                ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const autoArgs = buildMcpArgsFromPromptStudio({
                      tool: selectedMcpTool,
                      prompt,
                      negativePrompt,
                      aspectRatio,
                      durationSec,
                      referenceImageUrl,
                      model: mcpModel,
                      resolution: mcpResolution,
                      generateAudio: mcpGenerateAudio,
                      baseArgs: mcpToolArgs,
                    });
                    void handleCallMcpTool(autoArgs);
                  }}
                  className="space-y-4"
                >
                  {selectedMcpTool.description && (
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {mcpTr(selectedMcpTool.description)}
                    </p>
                  )}

                  {selectedMcpEndpointMeta.supportsPrompt ? (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="mcp-simple-prompt-input"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Describe lo que quieres crear o consultar
                      </label>
                      <textarea
                        id="mcp-simple-prompt-input"
                        rows={4}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder={
                          selectedMcpEndpointMeta.kind === 'video'
                            ? 'Ej: Toma cinematográfica en 4K de un atardecer sobre el mar, cámara suave...'
                            : selectedMcpEndpointMeta.kind === 'search'
                              ? 'Escribe lo que deseas buscar o consultar...'
                              : 'Escribe directamente lo que deseas generar (sin JSON ni códigos)...'
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  ) : selectedMcpEndpointMeta.requiredExtraFields.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                      Este endpoint funciona directamente con un clic, sin necesidad de escribir parámetros manuales.
                    </div>
                  ) : null}

                  {selectedMcpEndpointMeta.requiredExtraFields.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {selectedMcpEndpointMeta.requiredExtraFields.map((ef) => (
                        <label key={ef.key} className="block space-y-1">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {ef.key.replace(/_/g, ' ')}
                            {ef.required && <span className="ml-1 text-rose-500">*</span>}
                          </span>
                          {Array.isArray(ef.enum) && ef.enum.length > 0 ? (
                            <select
                              value={String(mcpToolArgs[ef.key] ?? ef.enum[0])}
                              onChange={(e) =>
                                setMcpToolArgs((prev) => ({ ...prev, [ef.key]: e.target.value }))
                              }
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {ef.enum.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={ef.type === 'number' || ef.type === 'integer' ? 'number' : 'text'}
                              value={String(mcpToolArgs[ef.key] ?? '')}
                              onChange={(e) =>
                                setMcpToolArgs((prev) => ({
                                  ...prev,
                                  [ef.key]:
                                    ef.type === 'number' || ef.type === 'integer'
                                      ? e.target.value === ''
                                        ? ''
                                        : Number(e.target.value)
                                      : e.target.value,
                                }))
                              }
                              placeholder={mcpTr(ef.description) || `Opcional o auto vía orquestador...`}
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                            />
                          )}
                        </label>
                      ))}
                    </div>
                  )}

                  {(selectedMcpEndpointMeta.supportsModel ||
                    mcpModelChoices.length > 0 ||
                    selectedMcpEndpointMeta.supportsResolution ||
                    selectedMcpEndpointMeta.supportsAudioToggle ||
                    selectedMcpEndpointMeta.supportsAspectRatio ||
                    selectedMcpEndpointMeta.supportsDuration ||
                    selectedMcpEndpointMeta.supportsNegativePrompt ||
                    selectedMcpEndpointMeta.supportsReferenceImage) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(selectedMcpEndpointMeta.supportsModel || mcpModelChoices.length > 0) && (
                        <label className="block space-y-1 sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Modelo MCP
                          </span>
                          {mcpModelChoices.length > 0 ? (
                            <select
                              value={mcpModel}
                              onChange={(e) => setMcpModel(e.target.value)}
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {mcpModelChoices.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={mcpModel}
                              onChange={(e) => setMcpModel(e.target.value)}
                              placeholder="ID del modelo (opcional)..."
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                            />
                          )}
                        </label>
                      )}

                      {selectedMcpEndpointMeta.supportsAspectRatio && (
                        <label className="block space-y-1">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Proporción / Tamaño
                          </span>
                          <select
                            value={aspectRatio}
                            onChange={(e) => setAspectRatio(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {Array.from(
                              new Set([
                                ...(selectedMcpModelMeta?.aspectRatios || []),
                                ...selectedMcpEndpointMeta.aspectRatioOptions,
                              ]),
                            ).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {(selectedMcpEndpointMeta.supportsResolution ||
                        (selectedMcpModelMeta?.resolutions?.length ?? 0) > 0) && (
                        <label className="block space-y-1">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Resolución / Calidad
                          </span>
                          <select
                            value={mcpResolution}
                            onChange={(e) => setMcpResolution(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value="">Auto (según modelo)</option>
                            {Array.from(
                              new Set([
                                ...(selectedMcpModelMeta?.resolutions || []),
                                ...selectedMcpEndpointMeta.resolutionOptions,
                              ]),
                            ).map((resOpt) => (
                              <option key={resOpt} value={resOpt}>
                                {resOpt}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {selectedMcpEndpointMeta.supportsDuration && (
                        <label className="block space-y-1">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Duración (segundos)
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={durationSec}
                            onChange={(e) => setDurationSec(Number(e.target.value) || 5)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </label>
                      )}

                      {(selectedMcpEndpointMeta.supportsAudioToggle ||
                        selectedMcpModelMeta?.supportsAudio) && (
                        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={mcpGenerateAudio}
                            onChange={(e) => setMcpGenerateAudio(e.target.checked)}
                            className="h-3.5 w-3.5 accent-blue-600"
                          />
                          <span>Generar audio sincronizado (si el modelo lo soporta)</span>
                        </label>
                      )}

                      {selectedMcpEndpointMeta.supportsNegativePrompt && (
                        <label className="block space-y-1 sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Qué evitar (opcional)
                          </span>
                          <input
                            type="text"
                            value={negativePrompt}
                            onChange={(e) => setNegativePrompt(e.target.value)}
                            placeholder="Ej: borroso, texto, baja calidad..."
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </label>
                      )}

                      {selectedMcpEndpointMeta.supportsReferenceImage && (
                        <label className="block space-y-1 sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Imagen base / referencia (URL opcional)
                          </span>
                          <input
                            type="text"
                            value={referenceImageUrl}
                            onChange={(e) => setReferenceImageUrl(e.target.value)}
                            placeholder="https://... o vacío"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </label>
                      )}
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mcpAutoAddToGallery}
                      onChange={(e) => setMcpAutoAddToGallery(e.target.checked)}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                    <span>Guardar automáticamente imágenes/videos devueltos en la Galería de Sesión</span>
                  </label>

                  {mcpOrchestratingStatus && (
                    <div className="flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-50/60 px-3 py-2 text-[11px] font-medium text-cyan-900 dark:bg-cyan-950/35 dark:text-cyan-200">
                      <McpBrandBadge
                        server={{
                          name: mcpConnectResult?.serverInfo?.name || mcpServerUrl.trim() || 'MCP',
                          serverUrl: mcpServerUrl.trim(),
                          lastServerInfo: mcpConnectResult?.serverInfo?.name,
                        }}
                        size="xs"
                      />
                      <span className="min-w-0 truncate">{mcpOrchestratingStatus}</span>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    {(mcpConnectResult?.tools.length || 0) > 2 && selectedMcpEndpointMeta.supportsPrompt && (
                      <button
                        type="button"
                        disabled={mcpCalling || !prompt.trim()}
                        onClick={() => void handleRunMcpMultiStepOrchestrator()}
                        title="El propio servidor MCP elige y encadena sus herramientas automáticamente (show_home, proyectos, modelos, generación y seguimiento)"
                        className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                      >
                        {mcpOrchestratingStatus ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="h-3.5 w-3.5" />
                        )}
                        <span>
                          Ejecutar automáticamente con @
                          {buildMcpMentionAlias({
                            name: mcpConnectResult?.serverInfo?.name || mcpServerUrl.trim() || 'MCP',
                            serverUrl: mcpServerUrl.trim(),
                            lastServerInfo: mcpConnectResult?.serverInfo?.name,
                          })}
                        </span>
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={
                        mcpCalling ||
                        (selectedMcpEndpointMeta.supportsPrompt && !prompt.trim())
                      }
                      className={`${
                        (mcpConnectResult?.tools.length || 0) > 2 && selectedMcpEndpointMeta.supportsPrompt
                          ? 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap'
                          : 'flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500'
                      }`}
                    >
                      {mcpCalling && !mcpOrchestratingStatus ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Generando con {selectedMcpEndpointMeta.displayTitle}...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>
                            {selectedMcpEndpointMeta.isMediaGenerator
                              ? `Solo ${selectedMcpEndpointMeta.badgeLabel}`
                              : `Enviar a ${selectedMcpEndpointMeta.displayTitle}`}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
                )
              ) : (
                <div className="flex min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
                  <Plug className="h-8 w-8 text-slate-400 dark:text-slate-500 mb-2" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Conecta un servidor MCP para usar su Estudio Gráfico
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                    Elige un servidor guardado, Hugging Face MCP, Google Flow o tu servidor local en el panel izquierdo y pulsa Conectar e Inspeccionar.
                  </p>
                </div>
              )}

              {/* MCP Execution Result Panel */}
              {mcpCallResult && (
                <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Resultado MCP · {mcpCallResult.toolName}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {mcpCallResult.assets.length} multimedia · {mcpCallResult.latencyMs} ms
                    </span>
                  </div>

                  {mcpCallResult.assets.map((asset, idx) =>
                    isSafeDisplayMediaUrl(asset.dataUrl) ? (
                      <div
                        key={`mcp-asset-${idx}`}
                        className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <div className="overflow-hidden rounded-lg bg-slate-950 flex items-center justify-center max-h-[300px]">
                          {asset.mimeType.startsWith('video/') ? (
                            <video
                              src={asset.dataUrl}
                              controls
                              loop
                              playsInline
                              className="max-h-[280px] w-full object-contain"
                            />
                          ) : asset.mimeType.startsWith('audio/') ? (
                            <div className="w-full p-4">
                              <audio src={asset.dataUrl} controls className="w-full" />
                            </div>
                          ) : (
                            <img
                              src={asset.dataUrl}
                              alt={asset.name || mcpCallResult.toolName}
                              className="max-h-[280px] w-full object-contain"
                            />
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              downloadDataUrl(
                                asset.dataUrl,
                                `piagent_mcp_${Date.now()}.${
                                  asset.mimeType.includes('mp4')
                                    ? 'mp4'
                                    : asset.mimeType.includes('webm')
                                      ? 'webm'
                                      : asset.mimeType.includes('mpeg')
                                        ? 'mp3'
                                        : asset.mimeType.includes('wav')
                                          ? 'wav'
                                          : asset.mimeType.includes('gif')
                                            ? 'gif'
                                            : 'png'
                                }`,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-blue-600"
                          >
                            <Download className="h-3 w-3" />
                            <span>Descargar</span>
                          </button>
                          {!asset.mimeType.startsWith('video/') && !asset.mimeType.startsWith('audio/') && (
                            <button
                              type="button"
                              onClick={() => {
                                setManualSourceUrl(asset.dataUrl);
                                setManualSourceMime(asset.mimeType);
                                setManualTool('sticker');
                                setStudioTab('manual');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <Sticker className="h-3 w-3" />
                              <span>Editar Sticker</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const item = createMediaGalleryItem({
                                kind: asset.kind === 'audio' ? 'image' : asset.kind,
                                title: asset.name || mcpCallResult.toolName,
                                prompt: `MCP · ${mcpCallResult.toolName}`,
                                engineLabel: 'MCP Studio',
                                mimeType: asset.mimeType,
                                dataUrl: asset.dataUrl,
                                sourceUrl: asset.sourceUrl,
                              });
                              handleSendGalleryItemToChat(item);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <Send className="h-3 w-3" />
                            <span>Enviar al Chat</span>
                          </button>
                        </div>
                      </div>
                    ) : null,
                  )}

                  {(() => {
                    const formatted = formatMcpResponseOutputs(mcpCallResult.textOutputs);
                    const rawFallback =
                      formatted.formattedText ||
                      JSON.stringify(
                        {
                          toolName: mcpCallResult.toolName,
                          ok: mcpCallResult.ok,
                          isError: Boolean(mcpCallResult.isError),
                          assets: mcpCallResult.assets.map((a) => ({
                            kind: a.kind,
                            name: a.name,
                            mimeType: a.mimeType,
                            sourceUrl: a.sourceUrl,
                          })),
                          rawContent: mcpCallResult.rawContent || [],
                        },
                        null,
                        2,
                      );
                    const activeDisplayText = mcpShowOriginalLang
                      ? rawFallback
                      : mcpTr(rawFallback) || rawFallback;
                    const downloadExt = formatted.isJson || !formatted.formattedText ? 'json' : 'txt';

                    const handleCopyMcpResponse = async () => {
                      try {
                        if (navigator.clipboard?.writeText) {
                          await navigator.clipboard.writeText(activeDisplayText);
                        } else {
                          const helper = document.createElement('textarea');
                          helper.value = activeDisplayText;
                          helper.style.position = 'fixed';
                          helper.style.opacity = '0';
                          document.body.appendChild(helper);
                          helper.focus();
                          helper.select();
                          document.execCommand('copy');
                          document.body.removeChild(helper);
                        }
                        setMcpCopiedResponse(true);
                        window.setTimeout(() => setMcpCopiedResponse(false), 1800);
                      } catch {
                        // ignore
                      }
                    };

                    const handleDownloadMcpResponse = () => {
                      const mime =
                        downloadExt === 'json'
                          ? 'application/json;charset=utf-8'
                          : 'text/plain;charset=utf-8';
                      const blob = new Blob([activeDisplayText], { type: mime });
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = `mcp_${mcpCallResult.toolName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.${downloadExt}`;
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                      setMcpDownloadedResponse(true);
                      window.setTimeout(() => setMcpDownloadedResponse(false), 1800);
                    };

                    const handleSendMcpTextToChat = () => {
                      const textBytes = new TextEncoder().encode(activeDisplayText);
                      onSendAttachmentToChat(
                        {
                          id: `att_mcp_${Date.now()}`,
                          name: `${mcpCallResult.toolName}.${downloadExt}`,
                          mimeType:
                            downloadExt === 'json' ? 'application/json' : 'text/plain',
                          sizeBytes: textBytes.byteLength,
                          kind: 'text',
                          textContent: activeDisplayText,
                          previewMeta: `MCP · ${mcpCallResult.toolName}`,
                        },
                        `Analiza esta respuesta de la herramienta MCP "${mcpCallResult.toolName}" y dime cómo aprovechar sus datos:`,
                      );
                    };

                    const responseBlock = (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Respuesta / Datos del servidor MCP (ES)
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setMcpShowOriginalLang((v) => !v)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                            >
                              <Globe className="h-3 w-3 text-blue-600 dark:text-cyan-400" />
                              <span>{mcpShowOriginalLang ? 'Original' : 'Español'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyMcpResponse()}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                            >
                              {mcpCopiedResponse ? (
                                <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{mcpCopiedResponse ? 'Copiado' : 'Copiar respuesta'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleDownloadMcpResponse}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                            >
                              {mcpDownloadedResponse ? (
                                <Check className="h-3 w-3 text-emerald-300" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              <span>
                                {mcpDownloadedResponse
                                  ? 'Descargado'
                                  : `Descargar (.${downloadExt})`}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={handleSendMcpTextToChat}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                            >
                              <Send className="h-3 w-3" />
                              <span>Enviar al Chat</span>
                            </button>
                          </div>
                        </div>
                        <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap">
                          {activeDisplayText}
                        </pre>
                      </div>
                    );

                    if (mcpCallResult.assets.length > 0) {
                      return (
                        <details className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/50">
                          <summary className="cursor-pointer text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            Ver respuesta técnica y metadatos del servidor MCP
                          </summary>
                          <div className="pt-2">{responseBlock}</div>
                        </details>
                      );
                    }

                    return responseBlock;
                  })()}
                </div>
              )}

              {/* Exposed Resource Read Result Viewer */}
              {mcpResourceResult && (
                <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      Recurso MCP · {mcpResourceResult.uri}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {mcpResourceResult.contents.length} bloque(s) · {mcpResourceResult.latencyMs || 0} ms
                    </span>
                  </div>
                  {mcpResourceResult.assets.map((asset, idx) =>
                    isSafeDisplayMediaUrl(asset.dataUrl) ? (
                      <div key={`res-asset-${idx}`} className="overflow-hidden rounded-lg bg-slate-950 p-2">
                        {asset.mimeType.startsWith('video/') ? (
                          <video src={asset.dataUrl} controls className="max-h-60 w-full object-contain" />
                        ) : (
                          <img src={asset.dataUrl} alt={asset.name || mcpResourceResult.uri} className="max-h-60 w-full object-contain" />
                        )}
                      </div>
                    ) : null,
                  )}
                  <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap">
                    {formatMcpResponseOutputs(mcpResourceResult.textOutputs).formattedText ||
                      JSON.stringify(mcpResourceResult.contents, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
            )}
          </div>
        )}

        {/* ================================================================
            GALLERY STRIP (ALL GENERATED / IMPORTED ASSETS IN SESSION)
            ================================================================ */}
        {gallery.length > 0 && (
          <section className="border-t border-slate-200 pt-5 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                Galería de Sesión ({gallery.length})
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {gallery.map((item) => (
                <article
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="relative aspect-square overflow-hidden rounded-lg bg-slate-950 flex items-center justify-center">
                    {item.mimeType.startsWith('video/') ? (
                      <video
                        src={item.dataUrl}
                        controls
                        loop
                        playsInline
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <img
                        src={item.dataUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain"
                      />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {item.kind.toUpperCase()} · {item.engineLabel}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() =>
                        downloadDataUrl(
                          item.dataUrl,
                          `piagent_${item.kind}_${item.id.slice(-4)}.${
                            item.mimeType.includes('webm')
                              ? 'webm'
                              : item.mimeType.includes('mp4')
                                ? 'mp4'
                                : item.mimeType.includes('gif')
                                  ? 'gif'
                                  : item.mimeType.includes('webp')
                                    ? 'webp'
                                    : 'png'
                          }`,
                        )
                      }
                      title="Descargar archivo"
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3 w-3" />
                      <span>Bajar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSendGalleryItemToChat(item)}
                      title="Enviar al chat activo"
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 dark:text-cyan-400 dark:hover:bg-cyan-950/40"
                    >
                      <Send className="h-3 w-3" />
                      <span>Al chat</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`Eliminar ${item.title}`}
                      onClick={() => onRemoveFromGallery(item.id)}
                      className="rounded p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
