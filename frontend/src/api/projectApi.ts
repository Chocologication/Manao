import type {
  CreateProjectRequest,
  ProjectListResponse,
  ProjectScope,
  ProjectSummary,
} from '../contracts/project';
import { getHttpClient } from './httpClient';

export function listProjects(): Promise<ProjectListResponse>;
export function listProjects(scope: ProjectScope | undefined, signal?: AbortSignal): Promise<ProjectListResponse>;
export function listProjects(scope?: ProjectScope, signal?: AbortSignal): Promise<ProjectListResponse> {
  // Older query callbacks pass their context to the original zero-argument API.
  const url = typeof scope === 'string' ? `/api/v1/projects?scope=${scope}` : '/api/v1/projects';
  return getHttpClient().request<ProjectListResponse>(url, { signal });
}

export function createProject(request: CreateProjectRequest): Promise<ProjectSummary> {
  return getHttpClient().request<ProjectSummary>('/api/v1/projects', {
    method: 'POST',
    body: request,
  });
}

export function getProject(projectId: string): Promise<ProjectSummary> {
  return getHttpClient().request<ProjectSummary>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
  );
}

/** Owner-scoped creation lookup for a possibly lost create response. */
export function getProjectCreation(creationKey: string): Promise<ProjectSummary> {
  return getHttpClient().request<ProjectSummary>(
    `/api/v1/projects/creation/${encodeURIComponent(creationKey)}`,
  );
}

export function deleteProject(projectId: string): Promise<void> {
  return getHttpClient().request<void>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    { method: 'DELETE' },
  );
}
