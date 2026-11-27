import type { MessageSentiment } from '../lib/sentimentEngine';

export type WorkspaceView = 'chat' | 'roles' | 'memory' | 'manual' | 'profile';

export type AiProvider = 'gemini' | 'ollama';

export type OllamaConnectionMode = 'auto' | 'proxy' | 'browser';

export type ReasoningMode = 'fast' | 'balanced' | 'deep';

export type ResponseStyle = 'concise' | 'balanced' | 'detailed';

export type VoiceLanguage = 'auto' | 'es-ES' | 'en-US' | 'fr-FR' | 'pt-BR' | 'de-DE' | 'it-IT' | 'ja-JP';

export type MemoryCategory = 'preferencias' | 'conocimiento' | 'proyectos' | 'adaptacion';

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
  reasoningMode: ReasoningMode;
  responseStyle: ResponseStyle;
  autoLearnMemory: boolean;
  maxInjectedMemories: number;
  ecoContextPruning: boolean;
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
