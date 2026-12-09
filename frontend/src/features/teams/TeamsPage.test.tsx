import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it } from 'vitest';
import { server } from '@/mocks/node';
import { resetAppRuntime } from '@/test/renderApp';
import { TeamsPage } from './TeamsPage';
import { renderTeamRoute, team } from './teamTestSupport';

afterEach(() => {
  cleanup();
  resetAppRuntime();
});

it('shows the accepted invitation in the team list after refreshing both queries', async () => {
  const user = userEvent.setup();
  let accepted = false;
  server.use(
    http.get('/api/v1/teams', () => HttpResponse.json(accepted ? [{ ...team, role: 'MEMBER' }] : [])),
    http.get('/api/v1/team-invitations', () => HttpResponse.json(accepted ? [] : [{
      id: 'invite-1', teamId: team.id, teamName: team.name, inviterUsername: 'captain',
      inviteeId: 'user-alice', inviteeUsername: 'alice', state: 'PENDING', respondedAt: null, createdAt: team.createdAt,
    }])),
    http.post('/api/v1/team-invitations/invite-1/accept', () => {
      accepted = true;
      return HttpResponse.json({ ...team, role: 'MEMBER' });
    }),
  );
  await renderTeamRoute([{ path: '/teams', element: <TeamsPage /> }], '/teams');
  await user.click(await screen.findByRole('button', { name: '接受' }));
  expect(await screen.findByRole('link', { name: team.name })).toHaveAttribute('href', '/teams/team-1');
  expect(screen.queryByRole('button', { name: '接受' })).toBeNull();
});
