import type { MessageSentiment } from '../lib/sentimentEngine';

export type WorkspaceView = 'chat' | 'roles' | 'memory' | 'manual' | 'profile';

export type AiProvider = 'gemini' | 'ollama' | 'webservice';

export type OllamaConnectionMode = 'auto' | 'proxy' | 'browser';

export type WebservicePlatform =
  | 'openai-compat'
  | 'lmstudio'
  | 'openwebui'
  | 'custom-rest';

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

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  bio: string;
  preferredTheme: 'light' | 'dark';
  createdAt: number;
  lastLoginAt: number;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
}

export interface AgentRole {
  id: string;
  title: string;
  domain: string;
  instructions: string;
  tone: string;
  starterPrompts: string[];
  visualStyle?: RoleVisualStyleId;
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

export type AttachmentKind = 'image' | 'pdf' | 'text' | 'csv';

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  /** Base64 payload without data URI prefix for images and PDFs */
  base64Data?: string;
  /** Lightweight preview data URL for image rendering after reload */
  previewDataUrl?: string;
  /** Decoded UTF-8 content for text/csv files */
  textContent?: string;
  /** Compact metadata label (e.g. "42 filas · 5 cols") */
  previewMeta?: string;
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
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface PiControlConfig {
  aiProvider?: AiProvider;
  ollamaConnectionMode?: OllamaConnectionMode;
  ollamaUrl?: string;
  ollamaModel?: string;
  proxyEnabled?: boolean;
  corporateProxyUrl?: string;
  webservicePlatform?: WebservicePlatform;
  webserviceUrl?: string;
  webserviceModel?: string;
  webserviceHeaderName?: string;
  webserviceHeaderValue?: string;
  reasoningMode: ReasoningMode;
  responseStyle: ResponseStyle;
  autoLearnMemory: boolean;
  maxInjectedMemories: number;
  ecoContextPruning: boolean;
  cloudMemoryCategories?: MemoryCategory[];
  voiceLanguage: VoiceLanguage;
  autoSpeakReplies: boolean;
  voiceRate: number;
  continuousVoiceMode: boolean;
  userNotes: string;
  theme: 'light' | 'dark';
  controlPanelOpen: boolean;
  widgetOrder: PanelWidgetId[];
  visibleWidgets: Record<PanelWidgetId, boolean>;
}

export interface PiLocalSnapshot {
  version: number;
  exportedAt: number;
  activeRoleId: string;
  activeSessionId: string;
  roles: AgentRole[];
  memories: MemoryItem[];
  sessions: ConversationSession[];
  config: PiControlConfig;
}
