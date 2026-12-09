import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it } from 'vitest';
import { queryClient } from '@/app/appRuntime';
import { server } from '@/mocks/node';
import { resetAppRuntime } from '@/test/renderApp';
import { TeamDetailPage } from './TeamDetailPage';
import { renderTeamRoute, team, teamPath } from './teamTestSupport';

afterEach(() => {
  cleanup();
  resetAppRuntime();
});

it('requires the exact team name and waits for confirmed removal while preserving personal project state', async () => {
  const user = userEvent.setup();
  const requests: unknown[] = [];
  let stage = 'active';
  const progress = { teamId: team.id, state: 'DISBANDING', remainingProjects: 2, remainingMaterials: 1 };
  server.use(
    http.get('/api/v1/team-invitations', () => HttpResponse.json([])),
    http.get(teamPath, () => stage === 'gone'
      ? HttpResponse.json({ code: 'TEAM_NOT_FOUND', message: 'Team not found' }, { status: 404 })
      : HttpResponse.json({
        team: { ...team, state: stage === 'active' ? 'ACTIVE' : 'DISBANDING' },
        members: [], pendingInvitationCount: 0, disbandProgress: stage === 'active' ? undefined : progress,
      })),
    http.get(`${teamPath}/tasks`, () => HttpResponse.json([])),
    http.get(`${teamPath}/materials`, () => HttpResponse.json([])),
    http.get(`${teamPath}/invitations`, () => HttpResponse.json([])),
    http.post(`${teamPath}/disband`, async ({ request }) => {
      requests.push(await request.json());
      stage = 'disbanding';
      return HttpResponse.json(progress, { status: 202 });
    }),
  );
  const personal = { items: [{ id: 'private-project' }], limit: 8 };
  queryClient.setQueryData(['projects'], personal);
  const router = await renderTeamRoute([
    { path: '/teams/:teamId', element: <TeamDetailPage /> },
    { path: '/teams', element: <h1>我的团队列表</h1> },
  ], '/teams/team-1');

  await user.click(await screen.findByRole('button', { name: '解散团队' }));
  const confirm = screen.getByRole('button', { name: '确认解散' });
  const name = screen.getByLabelText('确认团队名称');
  expect(confirm).toBeDisabled();
  await user.type(name, `${team.name} `);
  expect(confirm).toBeDisabled();
  await user.clear(name);
  await user.type(name, team.name);
  await user.click(confirm);

  expect(await screen.findByRole('progressbar', { name: '团队解散进度' })).toBeVisible();
  expect(screen.getByText('剩余项目 2 · 剩余资料 1')).toBeVisible();
  expect(router.state.location.pathname).toBe('/teams/team-1');
  expect(requests).toEqual([{ confirmName: team.name }]);
  stage = 'gone';
  await waitFor(() => expect(router.state.location.pathname).toBe('/teams'), { timeout: 4000 });
  expect(queryClient.getQueryData(['projects'])).toEqual(personal);
  expect(queryClient.getQueryState(['projects'])?.isInvalidated).toBe(false);
});
