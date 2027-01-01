import { apiFetch } from './activeUserSession';
import type { AgentRole } from '../types/pi';

export interface CliWorkspaceMeta {
  workspaceId: string;
  projectName: string;
  mode: 'scratch' | 'update';
  assignedRoleTitle?: string;
  fileCount: number;
  rawBytes: number;
  stackTags: string[];
  updatedAt: number;
}

export interface CliStatusResponse {
  ok: boolean;
  cliAvailable: boolean;
  cliVersion: string;
  piAgentVersion: string;
  workspacesDirName: string;
  sharedMemoriesCount?: number;
  allowedCommands?: string[];
  workspaces: CliWorkspaceMeta[];
}

export interface SharedCliLearnedMemory {
  id: string;
  title: string;
  content: string;
  category: 'profile' | 'preference' | 'project' | 'knowledge' | 'workflow';
  tags: string[];
  createdAt: number;
  updatedAt: number;
  importance?: number;
  pinned?: boolean;
  sourceRole?: string;
  origin?: 'manual' | 'auto';
  reinforcements?: number;
  lastUsedAt?: number;
}

export interface DesktopCliRunResponse {
  ok: boolean;
  command: string;
  executable: string;
  workspaceId: string | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  timedOut: boolean;
  sharedMemoriesCount?: number;
  learnedMemories?: SharedCliLearnedMemory[];
  error?: string;
}

export interface CliUploadFilePayload {
  name: string;
  relativePath?: string;
  textContent?: string;
  contentBase64?: string;
}

export interface CliPrepareResponse {
  ok: boolean;
  workspaceId: string;
  projectName: string;
  mode: 'scratch' | 'update';
  cliAvailable: boolean;
  cliVersion: string;
  importedFromZip: number;
  importedFiles: number;
  skippedCount: number;
  fileCount: number;
  rawBytes: number;
  stackTags: string[];
  extensionCounts: Record<string, number>;
  fileTree: string[];
  sourceExcerpts: string;
  sharedMemoriesCount?: number;
  learnedMemories?: SharedCliLearnedMemory[];
  downloadUrl: string;
}

export interface CliValidationIssue {
  file: string;
  kind: 'json' | 'js_syntax';
  message: string;
}

export interface CliApplyResponse {
  ok: boolean;
  workspaceId: string;
  projectName: string;
  assignedRoleTitle: string;
  appliedCount: number;
  appliedPaths: string[];
  skippedCount: number;
  totalFiles: number;
  rawBytes: number;
  stackTags: string[];
  validation: {
    checkedFiles: number;
    issues: CliValidationIssue[];
  };
  sharedMemoriesCount?: number;
  learnedMemories?: SharedCliLearnedMemory[];
  downloadUrl: string;
}

export async function readFileAsBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

export async function getBoardroomCliStatus(): Promise<CliStatusResponse> {
  const res = await apiFetch('/api/boardroom/cli/status', { method: 'GET' });
  const data = (await res.json()) as CliStatusResponse & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || `No se pudo consultar PiAgentCLI (HTTP ${res.status}).`);
  }
  return data;
}

export async function prepareBoardroomCliWorkspace(payload: {
  projectName: string;
  existingWorkspaceId?: string;
  objective: string;
  mode: 'scratch' | 'update';
  uploadedZipBase64?: string;
  uploadedZipName?: string;
  uploadedFiles?: CliUploadFilePayload[];
}): Promise<CliPrepareResponse> {
  const res = await apiFetch('/api/boardroom/cli/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CliPrepareResponse & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || `No se pudo preparar el proyecto en PiAgentCLI (HTTP ${res.status}).`);
  }
  return data;
}

export async function applyBoardroomCliFiles(payload: {
  workspaceId: string;
  projectName: string;
  objective: string;
  assignedRoleTitle: string;
  mode: 'scratch' | 'update';
  files: Array<{ path: string; content: string }>;
}): Promise<CliApplyResponse> {
  const res = await apiFetch('/api/boardroom/cli/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CliApplyResponse & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || `No se pudieron guardar los archivos en PiAgentCLI (HTTP ${res.status}).`);
  }
  return data;
}

export async function runDesktopCliCommand(payload: {
  command: string;
  workspaceId?: string;
  saveToMemory?: boolean;
  contextNote?: string;
}): Promise<DesktopCliRunResponse> {
  const res = await apiFetch('/api/desktop/cli/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as DesktopCliRunResponse;
  if (!res.ok && !data?.stdout && !data?.stderr) {
    throw new Error(data?.error || `No se pudo ejecutar el comando CLI (HTTP ${res.status}).`);
  }
  return data;
}

export async function validateBoardroomCliWorkspace(workspaceId: string): Promise<{
  ok: boolean;
  workspaceId: string;
  checkedFiles: number;
  issues: CliValidationIssue[];
}> {
  const res = await apiFetch(
    `/api/boardroom/cli/workspace/${encodeURIComponent(workspaceId)}/validate`,
    { method: 'POST' },
  );
  const data = (await res.json()) as {
    ok: boolean;
    workspaceId: string;
    checkedFiles: number;
    issues: CliValidationIssue[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || `Error al validar sintaxis (HTTP ${res.status}).`);
  }
  return data;
}

export async function downloadBoardroomCliWorkspaceZip(workspaceId: string): Promise<string> {
  const res = await apiFetch(
    `/api/boardroom/cli/workspace/${encodeURIComponent(workspaceId)}/download`,
    { method: 'GET', headers: { Accept: 'application/zip' } },
  );
  if (!res.ok) {
    let msg = `No se pudo descargar el proyecto CLI (HTTP ${res.status}).`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData?.error) msg = errData.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const filename =
    res.headers.get('X-Pi-Cli-Filename') || `${workspaceId}-piagentcli.zip`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return filename;
}

/**
 * Extracts the specialist role assigned by Supervisor PiAgent from its reply.
 * Prefers an explicit `ROL_ASIGNADO: <Title>` line, falling back to fuzzy title match.
 */
export function extractAssignedRoleFromDirectorReply(
  replyText: string,
  candidateRoles: AgentRole[],
  directorId: string,
  fallbackRole?: AgentRole | null,
): AgentRole | null {
  const nonDirector = candidateRoles.filter((r) => r.id !== directorId);
  if (nonDirector.length === 0) return fallbackRole || null;

  const explicitMatch = /ROL_ASIGNADO\s*:\s*([^\n\r*`#]+)/i.exec(replyText);
  if (explicitMatch?.[1]) {
    const targetRaw = explicitMatch[1].trim().toLowerCase();
    const exact = nonDirector.find((r) => r.title.toLowerCase() === targetRaw);
    if (exact) return exact;
    const partial = nonDirector.find(
      (r) =>
        targetRaw.includes(r.title.toLowerCase()) ||
        r.title.toLowerCase().includes(targetRaw),
    );
    if (partial) return partial;
  }

  const lowerReply = replyText.toLowerCase();
  const mentioned = nonDirector.find((r) => lowerReply.includes(r.title.toLowerCase()));
  if (mentioned) return mentioned;

  return fallbackRole && fallbackRole.id !== directorId ? fallbackRole : nonDirector[0];
}
