import type { MessageSentiment } from '../lib/sentimentEngine';

export type WorkspaceView =
  | 'chat'
  | 'boardroom'
  | 'media'
  | 'roles'
  | 'memory'
  | 'manual'
  | 'profile';

export type AiProvider = 'gemini' | 'ollama' | 'oneai' | 'webservice';

export type OllamaConnectionMode = 'auto' | 'proxy' | 'browser';

export type WebservicePlatform =
  | 'oneai'
  | 'anthropic'
  | 'openai-compat'
  | 'lmstudio'
  | 'openwebui'
  | 'custom-rest';

export type ConnectorProxyMode = 'inherit' | 'direct' | 'custom';

export interface IsolatedConnectorConfig {
  platform: WebservicePlatform;
  baseUrl: string;
  model: string;
  secretEnvVar: string;
  customPath: string;
  discoveredModels: string[];
  proxyMode: ConnectorProxyMode;
  proxyUrl?: string;
  headers?: ProxyAuthHeader[];
}

export interface ApiConnectorProfile {
  id: string;
  name: string;
  platform: WebservicePlatform;
  baseUrl: string;
  model: string;
  secretEnvVar?: string;
  customPath?: string;
  discoveredModels?: string[];
  proxyMode?: ConnectorProxyMode;
  proxyUrl?: string;
  headers?: ProxyAuthHeader[];
  createdAt: number;
}

export type MediaKind = 'image' | 'sticker' | 'gif' | 'video';

export type MediaEngineType =
  | 'frameo'
  | 'perchance-bridge'
  | 'pollinations'
  | 'gradio'
  | 'oneai'
  | 'huggingface'
  | 'fal'
  | 'replicate'
  | 'openai-media'
  | 'a1111'
  | 'comfyui'
  | 'custom-rest'
  | 'local-canvas';

export type MediaAuthMode = 'none' | 'bearer' | 'x-api-key' | 'key' | 'token';

export interface MediaConnectorProfile {
  id: string;
  name: string;
  engine: MediaEngineType;
  kind: MediaKind;
  endpointUrl: string;
  pollUrlTemplate?: string;
  model: string;
  secretEnvVar?: string;
  authMode?: MediaAuthMode;
  bodyTemplate?: string;
  outputPathHint?: string;
  gradioFnName?: string;
  createdAt: number;
}

export interface ProxyAuthHeader {
  id: string;
  name: string;
  value: string;
  isSecretRef?: boolean;
  secretEnvVar?: string;
  secretPrefix?: string;
  enabled: boolean;
}

export type McpTransportType = 'auto' | 'streamable-http' | 'sse' | 'stdio';

export interface McpToolSummary {
  name: string;
  description?: string;
  paramCount?: number;
}

export interface McpServerProfile {
  id: string;
  name: string;
  serverUrl: string;
  command?: string;
  transport: McpTransportType;
  authMode?: MediaAuthMode;
  secretEnvVar?: string;
  useCorporateProxy?: boolean;
  validatedAt?: number;
  lastServerInfo?: string;
  lastToolsCount?: number;
  lastStatus?: 'active' | 'inactive';
  lastCheckedAt?: number;
  lastLatencyMs?: number;
  lastError?: string;
  lastTools?: McpToolSummary[];
  createdAt: number;
}

export interface GeneratedMediaItem {
  id: string;
  kind: MediaKind;
  title: string;
  prompt: string;
  engineLabel: string;
  mimeType: string;
  dataUrl: string;
  sourceUrl?: string;
  width?: number;
  height?: number;
  createdAt: number;
}

export type ReasoningMode = 'fast' | 'balanced' | 'deep';

export type ResponseStyle = 'concise' | 'balanced' | 'detailed';

export type VoiceLanguage = 'auto' | 'es-ES' | 'en-US' | 'fr-FR' | 'pt-BR' | 'de-DE' | 'it-IT' | 'ja-JP';

export type MemoryCategory = 'preferencias' | 'conocimiento' | 'proyectos' | 'adaptacion' | 'tecnico';

export type RoleVisualStyleId =
  | 'sapphire'
  | 'blueprint'
  | 'emerald'
  | 'amber'
  | 'teal'
  | 'crimson';

export type PanelWidgetId =
  | 'role'
  | 'reasoning'
  | 'memory'
  | 'voice'
  | 'notes';

export type AppThemeId =
  | 'light'
  | 'dark'
  | 'silver'
  | 'paper'
  | 'sage'
  | 'nord'
  | 'mint'
  | 'aurora'
  | 'sakura'
  | 'titanium'
  | 'obsidian'
  | 'cobalt'
  | 'emerald-glass'
  | 'matte-black';

export type AutoLearnMode = 'aggressive' | 'selective' | 'disabled';

export type AutoLearnMessageType =
  | 'preferencias'
  | 'conocimiento'
  | 'proyectos'
  | 'tecnico'
  | 'adaptacion'
  | 'usuario'
  | 'asistente'
  | 'codigo';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  bio: string;
  preferredTheme: AppThemeId;
  createdAt: number;
  lastLoginAt: number;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
}

export type PiVoicePresetId = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export interface AgentRole {
  id: string;
  title: string;
  domain: string;
  instructions: string;
  tone: string;
  starterPrompts: string[];
  visualStyle?: RoleVisualStyleId;
  voiceId?: PiVoicePresetId;
  isCustom?: boolean;
  updatedAt: number;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  importance: number;
  pinned: boolean;
  sourceRole: string;
  origin?: 'auto' | 'manual';
  reinforcements?: number;
  createdAt: number;
  lastUsedAt: number;
}

export type AttachmentKind = 'image' | 'video' | 'pdf' | 'text' | 'csv' | 'zip';

export interface ZipProjectSummary {
  totalFiles: number;
  sourceFiles: number;
  binaryFiles: number;
  topPaths: string[];
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  /** Base64 payload without data URI prefix for images and compact PDFs */
  base64Data?: string;
  /** Backend reference ID for streamed binary PDFs (>8 MB or unlimited size) */
  serverFileId?: string;
  /** In-session object URL for instant preview of large PDFs without base64 bloat */
  previewObjectUrl?: string;
  /** Lightweight preview data URL for image rendering after reload */
  previewDataUrl?: string;
  /** Decoded UTF-8 content for text/csv/zip extracted source files or PDF text fallback */
  textContent?: string;
  /** Compact metadata label (e.g. "42 filas · 5 cols") */
  previewMeta?: string;
  /** Structural summary for uploaded .zip projects */
  zipSummary?: ZipProjectSummary;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  latencyMs?: number;
  modelUsed?: string;
  roleId?: string;
  roleTitle?: string;
  memoriesUsed?: number;
  inputMode?: 'text' | 'voice';
  sentiment?: MessageSentiment;
  attachments?: ChatAttachment[];
}

export interface ConversationSession {
  id: string;
  title: string;
  roleId: string;
  roleTitle: string;
  roleIds: string[];
  groupChatEnabled?: boolean;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface PiControlConfig {
  aiProvider?: AiProvider;
  ollamaConnectionMode?: OllamaConnectionMode;
  ollamaUrl?: string;
  ollamaModel?: string;
  ollamaSecretEnvVar?: string;
  ollamaProxyMode?: ConnectorProxyMode;
  ollamaProxyUrl?: string;
  ollamaHeaders?: ProxyAuthHeader[];
  ollamaDiscoveredModels?: string[];
  localModelScanDirs?: string[];
  discoveredLocalModels?: LocalModelEntry[];
  proxyEnabled?: boolean;
  corporateProxyUrl?: string;
  webservicePlatform?: WebservicePlatform;
  webserviceUrl?: string;
  webserviceModel?: string;
  webserviceSecretEnvVar?: string;
  webserviceCustomPath?: string;
  savedConnectors?: ApiConnectorProfile[];
  activeSavedConnectorId?: string;
  connectorProfilesByKey?: Record<string, IsolatedConnectorConfig>;
  discoveredWebserviceModels?: string[];
  activeMediaEngine?: MediaEngineType;
  savedMediaConnectors?: MediaConnectorProfile[];
  savedMcpServers?: McpServerProfile[];
  proxyAuthHeaders?: ProxyAuthHeader[];
  webserviceHeaderName?: string;
  webserviceHeaderValue?: string;
  reasoningMode: ReasoningMode;
  responseStyle: ResponseStyle;
  autoLearnMemory: boolean;
  autoLearnMode?: AutoLearnMode;
  autoLearnMessageTypes?: AutoLearnMessageType[];
  maxInjectedMemories: number;
  ecoContextPruning: boolean;
  cloudMemoryCategories?: MemoryCategory[];
  voiceLanguage: VoiceLanguage;
  autoSpeakReplies: boolean;
  voiceRate: number;
  voicePitch?: number;
  continuousVoiceMode: boolean;
  authorizedPrincipals?: string[];
  ownerRecognitionHint?: string;
  userNotes: string;
  theme: AppThemeId;
  customLogoDataUrl?: string;
  webAgentEnabled?: boolean;
  lowGraphicsMode?: boolean;
  iconStyle?: '3d' | 'flat';
  controlPanelOpen: boolean;
  sessionsSidebarOpen?: boolean;
  widgetOrder: PanelWidgetId[];
  visibleWidgets: Record<PanelWidgetId, boolean>;
}

export type LocalModelSource =
  | 'gguf'
  | 'safetensors'
  | 'ollama-disk'
  | 'ollama-live'
  | 'lmstudio-live'
  | 'llama-server-live'
  | 'koboldcpp-live';

export interface LocalModelEntry {
  id: string;
  name: string;
  displayName: string;
  source: LocalModelSource;
  runtimeLabel: string;
  filePath?: string;
  directoryLabel?: string;
  sizeBytes?: number;
  architecture?: string;
  quantization?: string;
  parameterSize?: string;
  ollamaTag?: string;
  liveBaseUrl?: string;
  canActivateDirectly: boolean;
  modifiedAt?: number;
}

export interface LocalRuntimeStatus {
  id: 'ollama' | 'lmstudio' | 'llama-server' | 'koboldcpp';
  label: string;
  baseUrl: string;
  online: boolean;
  executableFound: boolean;
  modelsCount: number;
  version?: string;
}

export interface LocalModelScanResult {
  ok: boolean;
  scannedAt: number;
  scannedDirs: string[];
  invalidDirs: Array<{ path: string; reason: string }>;
  runtimes: LocalRuntimeStatus[];
  models: LocalModelEntry[];
  managedServer: {
    running: boolean;
    modelName?: string;
    filePath?: string;
    baseUrl?: string;
  };
  error?: string;
}

export interface LocalModelActivationResult {
  ok: boolean;
  provider?: 'ollama' | 'webservice';
  platform?: 'openai-compat' | 'lmstudio';
  baseUrl?: string;
  model?: string;
  runner?: string;
  message?: string;
  error?: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

export interface WebBrowseResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  title: string;
  contentType: string;
  textContent: string;
  codeSnippets: string[];
  detectedEndpoints: string[];
  links: Array<{ text: string; url: string }>;
  latencyMs?: number;
  error?: string;
}

export interface WebIntegrationExecutionResult {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  requestSummary: {
    method: string;
    url: string;
    headerNames: string[];
    docSource: string;
  };
  responseHeaders: Record<string, string>;
  responseBody: unknown;
  rawText: string;
  error?: string;
}

export interface WebAgentLogStep {
  id: string;
  phase: 'search' | 'browse' | 'learn' | 'execute' | 'blocked';
  title: string;
  detail: string;
  url?: string;
  status?: 'running' | 'done' | 'error';
  brandId?: string;
  brandLabel?: string;
  brandColor?: string;
  brandAlias?: string;
  workflowKind?: string;
}

export interface ExportedUserProfileRecord {
  id: string;
  name: string;
  email: string;
  bio: string;
  preferredTheme: AppThemeId;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
  createdAt: number;
  lastLoginAt: number;
  localPasswordSalt?: string;
  localPasswordHash?: string;
}

export interface PiLocalSnapshot {
  version: number;
  exportedAt: number;
  exportedProfile?: ExportedUserProfileRecord;
  activeRoleId: string;
  activeSessionId: string;
  roles: AgentRole[];
  memories: MemoryItem[];
  sessions: ConversationSession[];
  config: PiControlConfig;
  boardroomProjects?: BoardroomProject[];
}

export type BoardroomTaskStatus = 'pending' | 'in_progress' | 'review' | 'delivered';

export type BoardroomProjectStatus = 'planned' | 'active' | 'executed';

export interface BoardroomTask {
  id: string;
  title: string;
  description?: string;
  assignedRoleId: string;
  status: BoardroomTaskStatus;
  deliverable?: string;
  reviewedByDirector?: boolean;
  updatedAt: number;
}

export interface BoardroomMessage {
  id: string;
  senderType: 'user' | 'role' | 'director';
  senderId: string;
  senderName: string;
  content: string;
  modelUsed?: string;
  timestamp: number;
  replyToName?: string;
  attachments?: ChatAttachment[];
  generatedMedia?: GeneratedMediaItem[];
  webSources?: WebSearchResultItem[];
}

export interface BoardroomProject {
  id: string;
  name: string;
  objective: string;
  status: BoardroomProjectStatus;
  participantRoleIds: string[];
  directorEnabled: boolean;
  tasks: BoardroomTask[];
  messages: BoardroomMessage[];
  createdAt: number;
  updatedAt: number;
}
