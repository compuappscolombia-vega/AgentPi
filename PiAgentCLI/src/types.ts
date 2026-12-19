export type AiProvider = 'gemini' | 'ollama' | 'oneai' | 'webservice';

export type WebservicePlatform =
  | 'oneai'
  | 'anthropic'
  | 'openai-compat'
  | 'lmstudio'
  | 'openwebui'
  | 'custom-rest';

export type ConnectorProxyMode = 'inherit' | 'direct' | 'custom';

export interface ProxyAuthHeader {
  id: string;
  name: string;
  value: string;
  isSecretRef?: boolean;
  secretEnvVar?: string;
  secretPrefix?: string;
  enabled: boolean;
}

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

export type MemoryCategory =
  | 'preferencias'
  | 'conocimiento'
  | 'proyectos'
  | 'adaptacion'
  | 'tecnico';

export interface AgentRole {
  id: string;
  title: string;
  domain: string;
  instructions: string;
  tone: string;
  starterPrompts?: string[];
  updatedAt?: number;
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

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  bio: string;
  preferredTheme: string;
  createdAt: number;
  lastLoginAt: number;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
}

export interface StoredLocalAccountSummary {
  profile: UserProfile;
  salt: string;
  passwordHash: string;
}

export interface PiControlConfig {
  aiProvider?: AiProvider;
  geminiModel?: string;
  ollamaUrl?: string;
  ollamaModel?: string;
  ollamaSecretEnvVar?: string;
  ollamaProxyMode?: ConnectorProxyMode;
  ollamaProxyUrl?: string;
  ollamaHeaders?: ProxyAuthHeader[];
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
  proxyAuthHeaders?: ProxyAuthHeader[];
  webserviceHeaderName?: string;
  webserviceHeaderValue?: string;
  reasoningMode?: 'fast' | 'balanced' | 'deep';
  responseStyle?: 'concise' | 'balanced' | 'detailed';
  userNotes?: string;
}

export interface ExportedUserProfileRecord {
  id: string;
  name: string;
  email: string;
  bio?: string;
  preferredTheme?: string;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
  createdAt?: number;
  lastLoginAt?: number;
  localPasswordSalt?: string;
  localPasswordHash?: string;
}

export interface PiLocalSnapshot {
  version: number;
  exportedAt: number;
  exportedProfile?: ExportedUserProfileRecord;
  activeRoleId: string;
  activeSessionId?: string;
  roles: AgentRole[];
  memories: MemoryItem[];
  sessions?: unknown[];
  config: PiControlConfig;
}

export interface VaultSecretStatus {
  name: string;
  configured: boolean;
  source: 'vault' | 'none';
  maskedPreview: string;
  updatedAt: number | null;
}
