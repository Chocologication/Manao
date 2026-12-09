import { useQuery, type QueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/api/ApiRequestError';
import {
  getTeam, getTeamTask, getTeamTaskBoard, listMyPendingInvitations, listTeamInvitations,
  listTeamMaterials, listTeamTasks, listTeams,
} from '@/api/teamApi';
import { projectKeys } from '@/features/projects/projectQueries';

export const teamKeys = {
  list: ['teams', 'list'] as const,
  myInvitations: ['teams', 'my-invitations'] as const,
  detail: (teamId: string) => ['teams', 'detail', teamId] as const,
  invitations: (teamId: string) => [...teamKeys.detail(teamId), 'invitations'] as const,
  materials: (teamId: string) => [...teamKeys.detail(teamId), 'materials'] as const,
  tasks: (teamId: string) => [...teamKeys.detail(teamId), 'tasks'] as const,
  task: (teamId: string, taskId: string) => [...teamKeys.tasks(teamId), taskId] as const,
  board: (teamId: string, taskId: string) => [...teamKeys.task(teamId, taskId), 'board'] as const,
};

export function isTeamNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

function isAccessLost(error: unknown): boolean {
  return error instanceof ApiRequestError && [401, 403, 404].includes(error.status);
}

export function useTeams() {
  return useQuery({
    queryKey: teamKeys.list,
    queryFn: ({ signal }) => listTeams(signal),
    retry: false,
    refetchInterval: ({ state }) => state.data?.some((team) => team.state === 'DISBANDING') ? 2000 : false,
  });
}

export function useMyPendingInvitations(enabled = true) {
  return useQuery({
    queryKey: teamKeys.myInvitations,
    queryFn: ({ signal }) => listMyPendingInvitations(signal),
    enabled,
    retry: false,
  });
}

export function useTeam(teamId: string) {
  return useQuery({
    queryKey: teamKeys.detail(teamId),
    queryFn: ({ signal }) => getTeam(teamId, signal),
    enabled: Boolean(teamId),
    retry: false,
    refetchInterval: ({ state: { error, data } }) => {
      if (isAccessLost(error)) return false;
      if (data?.team.state === 'DISBANDING' || data?.members.some((member) => member.state === 'REMOVING')) {
        return 1000;
      }
      return false;
    },
  });
}

export function useTeamInvitations(teamId: string, enabled: boolean) {
  return useQuery({
    queryKey: teamKeys.invitations(teamId),
    queryFn: ({ signal }) => listTeamInvitations(teamId, signal),
    enabled,
    retry: false,
  });
}

export function useTeamMaterials(teamId: string, enabled: boolean) {
  return useQuery({
    queryKey: teamKeys.materials(teamId),
    queryFn: ({ signal }) => listTeamMaterials(teamId, undefined, signal),
    enabled,
    retry: false,
  });
}

export function useTeamTasks(teamId: string, enabled: boolean) {
  return useQuery({
    queryKey: teamKeys.tasks(teamId),
    queryFn: ({ signal }) => listTeamTasks(teamId, signal),
    enabled,
    retry: false,
  });
}

export function useTeamTask(teamId: string, taskId: string, enabled = true) {
  return useQuery({
    queryKey: teamKeys.task(teamId, taskId),
    queryFn: ({ signal }) => getTeamTask(teamId, taskId, signal),
    enabled: enabled && Boolean(teamId && taskId),
    retry: false,
    refetchInterval: ({ state }) => {
      if (isAccessLost(state.error)) return false;
      const projectState = state.data?.myProject?.state;
      return projectState === 'CREATING' || projectState === 'DELETING' ? 1000 : false;
    },
  });
}

export function useTeamTaskBoard(teamId: string, taskId: string, enabled: boolean) {
  return useQuery({
    queryKey: teamKeys.board(teamId, taskId),
    queryFn: ({ signal }) => getTeamTaskBoard(teamId, taskId, signal),
    enabled,
    retry: false,
    refetchInterval: ({ state }) => !isAccessLost(state.error) && enabled ? 3000 : false,
  });
}

export function refreshTeamProjectLists(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: projectKeys.list('team'), exact: true }),
    client.invalidateQueries({ queryKey: projectKeys.list('all'), exact: true }),
  ]);
}
