import type { CreateProjectRequest, ProjectSummary } from '../contracts/project';
import {
  parseActiveRunResponse,
  parseLogTicketResponse,
  parseRunListResponse,
  parseRunSummary,
  parseRunSummaryForId,
  type ActiveRunResponse,
  type LogTicketResponse,
  type RunId,
  type RunListResponse,
  type RunSummary,
} from '../contracts/run';
import {
  validateTeamMaterialFile,
  type CreateTeamRequest,
  type CreateTeamTaskRequest,
  type DisbandProgress,
  type TaskMemberBoardItem,
  type TeamDetail,
  type TeamInvitationView,
  type TeamMaterialValidationCode,
  parseTeamMaterialStructuredPreview,
  type TeamMaterialStructuredPreview,
  type TeamMaterialView,
  type TeamMemberProjectView,
  type TeamSummary,
  type TeamTaskDetail,
  type TeamTaskView,
  type UpdateTeamRequest,
  type UpdateTeamTaskRequest,
} from '../contracts/team';
import { getHttpClient, type BlobResponse } from './httpClient';

const TEAMS_URL = '/api/v1/teams';
const MY_INVITATIONS_URL = '/api/v1/team-invitations';

function teamUrl(teamId: string): string {
  return `${TEAMS_URL}/${encodeURIComponent(teamId)}`;
}

function taskUrl(teamId: string, taskId: string): string {
  return `${teamUrl(teamId)}/tasks/${encodeURIComponent(taskId)}`;
}

function materialUrl(teamId: string, materialId: string): string {
  return `${teamUrl(teamId)}/materials/${encodeURIComponent(materialId)}`;
}

function memberProjectUrl(teamId: string, taskId: string, projectId: string): string {
  return `${taskUrl(teamId, taskId)}/projects/${encodeURIComponent(projectId)}`;
}

export function listTeams(signal?: AbortSignal): Promise<TeamSummary[]> {
  return getHttpClient().request(TEAMS_URL, { signal });
}

export function createTeam(request: CreateTeamRequest): Promise<TeamSummary> {
  return getHttpClient().request(TEAMS_URL, { method: 'POST', body: request });
}

export function getTeam(teamId: string, signal?: AbortSignal): Promise<TeamDetail> {
  return getHttpClient().request(teamUrl(teamId), { signal });
}

export function updateTeam(teamId: string, request: UpdateTeamRequest): Promise<TeamSummary> {
  return getHttpClient().request(teamUrl(teamId), { method: 'PATCH', body: request });
}

export function disbandTeam(teamId: string, confirmName: string): Promise<DisbandProgress> {
  return getHttpClient().request(`${teamUrl(teamId)}/disband`, { method: 'POST', body: { confirmName } });
}

export function inviteTeamMember(teamId: string, identifier: string): Promise<TeamInvitationView> {
  return getHttpClient().request(`${teamUrl(teamId)}/invitations`, { method: 'POST', body: { identifier } });
}

export function listTeamInvitations(teamId: string, signal?: AbortSignal): Promise<TeamInvitationView[]> {
  return getHttpClient().request(`${teamUrl(teamId)}/invitations`, { signal });
}

export function cancelTeamInvitation(teamId: string, invitationId: string): Promise<void> {
  return getHttpClient().request(`${teamUrl(teamId)}/invitations/${encodeURIComponent(invitationId)}`, {
    method: 'DELETE',
  });
}

export function listMyPendingInvitations(signal?: AbortSignal): Promise<TeamInvitationView[]> {
  return getHttpClient().request(MY_INVITATIONS_URL, { signal });
}

export function acceptTeamInvitation(invitationId: string): Promise<TeamSummary> {
  return getHttpClient().request(`${MY_INVITATIONS_URL}/${encodeURIComponent(invitationId)}/accept`, { method: 'POST' });
}

export function declineTeamInvitation(invitationId: string): Promise<void> {
  return getHttpClient().request(`${MY_INVITATIONS_URL}/${encodeURIComponent(invitationId)}/decline`, { method: 'POST' });
}

export function removeTeamMember(teamId: string, userId: string): Promise<void> {
  return getHttpClient().request(`${teamUrl(teamId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

export function leaveTeam(teamId: string): Promise<void> {
  return getHttpClient().request(`${teamUrl(teamId)}/leave`, { method: 'POST' });
}

export function listTeamTasks(teamId: string, signal?: AbortSignal): Promise<TeamTaskView[]> {
  return getHttpClient().request(`${teamUrl(teamId)}/tasks`, { signal });
}

export function createTeamTask(teamId: string, request: CreateTeamTaskRequest): Promise<TeamTaskView> {
  return getHttpClient().request(`${teamUrl(teamId)}/tasks`, { method: 'POST', body: request });
}

export function getTeamTask(teamId: string, taskId: string, signal?: AbortSignal): Promise<TeamTaskDetail> {
  return getHttpClient().request(taskUrl(teamId, taskId), { signal });
}

export function updateTeamTask(teamId: string, taskId: string, request: UpdateTeamTaskRequest): Promise<TeamTaskView> {
  return getHttpClient().request(taskUrl(teamId, taskId), { method: 'PATCH', body: request });
}

export function createTeamTaskProject(
  teamId: string,
  taskId: string,
  request: CreateProjectRequest,
): Promise<ProjectSummary> {
  return getHttpClient().request(`${taskUrl(teamId, taskId)}/projects`, { method: 'POST', body: request });
}

export function listTeamMaterials(teamId: string, taskId?: string, signal?: AbortSignal): Promise<TeamMaterialView[]> {
  const base = `${teamUrl(teamId)}/materials`;
  const url = taskId === undefined ? base : `${base}?${new URLSearchParams({ taskId })}`;
  return getHttpClient().request(url, { signal });
}

export class TeamMaterialValidationError extends Error {
  readonly code: TeamMaterialValidationCode;

  constructor(code: TeamMaterialValidationCode) {
    super(code === 'TEAM_MATERIAL_TOO_LARGE' ? '资料大小不能超过 8 MiB' : '请选择 JPG、JPEG、PDF、DOCX 或 XLSX 文件');
    this.name = 'TeamMaterialValidationError';
    this.code = code;
  }
}

export async function uploadTeamMaterial(
  teamId: string,
  file: File,
  teamTaskId?: string,
  signal?: AbortSignal,
): Promise<TeamMaterialView> {
  const error = validateTeamMaterialFile(file);
  if (error !== null) {
    throw new TeamMaterialValidationError(error);
  }
  const body = new FormData();
  body.append('file', file);
  if (teamTaskId !== undefined) {
    body.append('teamTaskId', teamTaskId);
  }
  return getHttpClient().request(`${teamUrl(teamId)}/materials`, { method: 'POST', body, signal });
}

export async function getTeamMaterialPreview(
  teamId: string,
  materialId: string,
  signal?: AbortSignal,
): Promise<TeamMaterialStructuredPreview> {
  const payload = await getHttpClient().request<unknown>(`${materialUrl(teamId, materialId)}/preview`, { signal });
  return parseTeamMaterialStructuredPreview(payload);
}

export const TEAM_MATERIAL_PREVIEW_CONTENT_TYPE = 'application/vnd.manao.material-preview';

export function fetchTeamMaterialPreviewBytes(
  teamId: string,
  materialId: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return getHttpClient().requestBinary(`${materialUrl(teamId, materialId)}/preview-content`, {
    accept: TEAM_MATERIAL_PREVIEW_CONTENT_TYPE,
    signal,
    requireCurrentSession: true,
  });
}

export function fetchTeamMaterialBlob(
  teamId: string,
  materialId: string,
  fallbackName: string,
  signal?: AbortSignal,
): Promise<BlobResponse> {
  return getHttpClient().requestBlob(`${materialUrl(teamId, materialId)}/download`, {
    fallbackName,
    signal,
    requireCurrentSession: true,
    rejectEmpty: true,
  });
}

export async function downloadTeamMaterial(
  teamId: string,
  materialId: string,
  fallbackName: string,
  signal?: AbortSignal,
): Promise<void> {
  const { blob, filename } = await getHttpClient().requestBlob(`${materialUrl(teamId, materialId)}/download`, {
    fallbackName,
    signal,
    requireCurrentSession: true,
  });
  signal?.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.addEventListener('click', (event) => event.stopPropagation());
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function deleteTeamMaterial(teamId: string, materialId: string): Promise<void> {
  return getHttpClient().request(materialUrl(teamId, materialId), { method: 'DELETE' });
}

export async function getTeamTaskBoard(teamId: string, taskId: string, signal?: AbortSignal): Promise<TaskMemberBoardItem[]> {
  const board = await getHttpClient().request<(Omit<TaskMemberBoardItem, 'latestRun'> & { latestRun: unknown })[]>(
    `${taskUrl(teamId, taskId)}/projects`,
    { signal },
  );
  return board.map((item) => ({
    ...item,
    latestRun: item.latestRun === null ? null : parseRunSummary(item.latestRun),
  }));
}

export function getCaptainMemberProject(
  teamId: string,
  taskId: string,
  projectId: string,
  signal?: AbortSignal,
): Promise<TeamMemberProjectView> {
  return getHttpClient().request(memberProjectUrl(teamId, taskId, projectId), { signal });
}

export async function listCaptainMemberRuns(
  teamId: string,
  taskId: string,
  projectId: string,
  cursor?: string | null,
  signal?: AbortSignal,
): Promise<RunListResponse> {
  const params = new URLSearchParams({ limit: '20' });
  if (cursor != null) {
    params.set('cursor', cursor);
  }
  const payload = await getHttpClient().request<unknown>(
    `${memberProjectUrl(teamId, taskId, projectId)}/runs?${params}`,
    { signal },
  );
  return parseRunListResponse(payload);
}

export async function getCaptainActiveRun(
  teamId: string,
  taskId: string,
  projectId: string,
  signal?: AbortSignal,
): Promise<ActiveRunResponse> {
  const payload = await getHttpClient().request<unknown>(
    `${memberProjectUrl(teamId, taskId, projectId)}/runs/active`,
    { signal },
  );
  return parseActiveRunResponse(payload);
}

export async function getCaptainMemberRun(
  teamId: string,
  taskId: string,
  projectId: string,
  runId: RunId,
  signal?: AbortSignal,
): Promise<RunSummary> {
  const payload = await getHttpClient().request<unknown>(
    `${memberProjectUrl(teamId, taskId, projectId)}/runs/${encodeURIComponent(runId)}`,
    { signal },
  );
  return parseRunSummaryForId(payload, runId);
}

export async function createTeamProjectLogTicket(
  teamId: string,
  taskId: string,
  projectId: string,
  runId: RunId,
  signal?: AbortSignal,
): Promise<LogTicketResponse> {
  const payload = await getHttpClient().request<unknown>(
    `${memberProjectUrl(teamId, taskId, projectId)}/runs/${encodeURIComponent(runId)}/log-ticket`,
    { method: 'POST', signal },
  );
  return parseLogTicketResponse(payload);
}
