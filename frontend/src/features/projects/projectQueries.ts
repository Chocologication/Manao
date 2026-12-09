import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createProject,
  deleteProject,
  getProject,
  getProjectCreation,
  listProjects,
} from '../../api/projectApi';
import {
  projectBusyReadRetryDelay,
  retryProjectBusyRead,
} from '../../api/projectBusyRetry';
import { DEFAULT_PROJECT_LIMIT, type ProjectListResponse, type ProjectScope, type ProjectSummary } from '../../contracts/project';
import { createTeamTaskProject } from '../../api/teamApi';

import { ApiRequestError } from '../../api/ApiRequestError';
import { authSession, workspaceBufferRegistry } from '../../app/appRuntime';

export const projectKeys = {
  all: ['projects'] as const,
  list: (scope: ProjectScope) => scope === 'personal'
    ? ['projects'] as const : ['projects', 'list', scope] as const,
  detail: (projectId: string) => ['projects', projectId] as const,
};

type QueryDataState<T> = { state: { data: T | undefined } };

export function projectsRefetchInterval(
  query: QueryDataState<ProjectListResponse>,
): number | false {
  const data = query.state.data;
  if (data === undefined) {
    return false;
  }
  return data.items.some((project) => project.state === 'CREATING' || project.state === 'DELETING')
    ? 1000
    : false;
}

export function projectDetailRefetchInterval(
  query: QueryDataState<ProjectSummary>,
): number | false {
  const data = query.state.data;
  return data?.state === 'CREATING' || data?.state === 'DELETING' ? 1000 : false;
}

export function useProjectsQuery(scope: ProjectScope = 'personal') {
  return useQuery({
    queryKey: projectKeys.list(scope),
    queryFn: ({ signal }) => listProjects(scope === 'personal' ? undefined : scope, signal),
    retry: retryProjectBusyRead,
    retryDelay: projectBusyReadRetryDelay,
    refetchOnWindowFocus: false,
    refetchInterval: projectsRefetchInterval,
  });
}

export function useProjectQuery(projectId: string) {
  return useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId),
    retry: retryProjectBusyRead,
    retryDelay: projectBusyReadRetryDelay,
    refetchOnWindowFocus: false,
    refetchInterval: projectDetailRefetchInterval,
    enabled: projectId.length > 0,
  });
}

export function useCreateProject(teamTask?: { teamId: string; taskId: string }) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: Parameters<typeof createProject>[0]) => teamTask
      ? createTeamTaskProject(teamTask.teamId, teamTask.taskId, request)
      : createProject(request),
    // This request's own session identity; a component ref would be overwritten
    // by the next request before a late response arrives.
    onMutate: () => ({ session: authSession.getSnapshot() }),
    onSuccess: (created, _variables, context) => {
      if (
        !context ||
        context.session.status !== 'authenticated' ||
        context.session !== authSession.getSnapshot()
      ) {
        return;
      }
      if (!teamTask) queryClient.setQueryData<ProjectListResponse>(projectKeys.all, (current) => {
        if (current === undefined) {
          return { items: [created], limit: DEFAULT_PROJECT_LIMIT };
        }
        if (current.items.some((item) => item.id === created.id)) {
          return current;
        }
        return {
          ...current,
          items: [...current.items, created],
          personalCount: current.personalCount === undefined ? undefined : current.personalCount + 1,
        };
      });
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
      if (teamTask) void queryClient.invalidateQueries({ queryKey: ['teams'] });
    },
  });
}

/**
 * Confirms the outcome of a creation whose response was lost: the same creation key is
 * queried and a found project is merged into the list. No automatic retry and no new key.
 */
export function useCheckProjectCreation() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (creationKey: string) => getProjectCreation(creationKey),
    onMutate: () => ({ session: authSession.getSnapshot() }),
    onSuccess: (project, _creationKey, context) => {
      if (
        !context ||
        context.session.status !== 'authenticated' ||
        context.session !== authSession.getSnapshot()
      ) {
        return;
      }
      if (!project.teamContext) queryClient.setQueryData<ProjectListResponse>(projectKeys.all, (current) => {
        if (current === undefined) {
          return { items: [project], limit: DEFAULT_PROJECT_LIMIT };
        }
        if (current.items.some((item) => item.id === project.id)) {
          return current;
        }
        return {
          ...current,
          items: [...current.items, project],
          personalCount: current.personalCount === undefined ? undefined : current.personalCount + 1,
        };
      });
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
      if (project.teamContext) void queryClient.invalidateQueries({ queryKey: ['teams'] });
    },
  });
}

/** No optimistic removal and no automatic DELETE retry: read the owner list after every attempt. */
export function useDeleteProject(scope: ProjectScope = 'personal') {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (projectId: string) => {
      const token = authSession.getAccessToken();
      let deletionError: unknown;
      try {
        await deleteProject(projectId);
      } catch (error) {
        if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) {
          throw error;
        }
        deletionError = error;
      }
      if (token === null || token !== authSession.getAccessToken()) {
        throw new Error('Session changed. Sign in again to check the project.');
      }
      const listKey = projectKeys.list(scope);
      await queryClient.cancelQueries({ queryKey: listKey, exact: true });
      let result: ProjectListResponse;
      try {
        result = await queryClient.fetchQuery({
          queryKey: listKey,
          staleTime: 0,
          retry: false,
          queryFn: async () => {
            const fresh = await listProjects(scope === 'personal' ? undefined : scope);
            if (token !== authSession.getAccessToken()) {
              throw new Error('Session changed');
            }
            return fresh;
          },
        });
      } catch {
        throw new Error('Unable to confirm deletion. Refresh the project list before trying again.');
      }
      if (result.items.some((project) => project.id === projectId)) {
        throw deletionError ?? new Error('Deletion has not completed. Refresh the list to check its status.');
      }
      // Only dispose this project's cached state after an authenticated read confirms absence.
      const filters = {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          ['projects', 'project-files', 'project-runs', 'terminal-audits'].includes(String(query.queryKey[0]))
          && query.queryKey[1] === projectId,
      };
      await queryClient.cancelQueries(filters);
      queryClient.removeQueries(filters);
      workspaceBufferRegistry.disposeProject(projectId);
      if (scope !== 'personal') {
        void queryClient.invalidateQueries({ queryKey: ['teams'] });
      }
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'projects'
          && (query.queryKey.length === 1 || query.queryKey[1] === 'list')
          && (query.queryKey[2] ?? 'personal') !== scope,
      });
    },
  });
}
