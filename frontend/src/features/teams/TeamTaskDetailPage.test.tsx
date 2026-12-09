import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it } from 'vitest';
import { server } from '@/mocks/node';
import { resetAppRuntime } from '@/test/renderApp';
import { TeamTaskDetailPage } from './TeamTaskDetailPage';
import { renderTeamRoute, taskPath, team, teamPath } from './teamTestSupport';

afterEach(() => {
  cleanup();
  resetAppRuntime();
});

it.each(['CAPTAIN', 'MEMBER'] as const)('lets a %s create their own project with the locked template', async (role) => {
  const user = userEvent.setup();
  const requests: unknown[] = [];
  let boardReads = 0;
  const project = {
    id: 'team-project', name: '我的项目', state: 'CREATING', failureReason: null, createdAt: team.createdAt,
  };
  const task = {
    id: 'task-1', teamId: team.id, title: '运行示例', description: '完成任务要求。',
    templateId: 'python-console', createdBy: team.captainId, projectCount: 0, myProjectId: null,
    createdAt: team.createdAt, updatedAt: team.updatedAt,
  };
  server.use(
    http.get('/api/v1/team-invitations', () => HttpResponse.json([])),
    http.get(teamPath, () => HttpResponse.json({ team: { ...team, role }, members: [], pendingInvitationCount: 0 })),
    http.get(taskPath, () => HttpResponse.json({
      task,
      template: { id: task.templateId, language: 'PYTHON', service: false, defaultPort: 8000, displayCommand: 'python main.py' },
      materials: [],
      myProject: requests.length > 0 ? project : null,
    })),
    http.get(`${taskPath}/projects`, () => {
      boardReads++;
      return HttpResponse.json([{
        member: { userId: 'user-bob', username: 'bob', role: 'MEMBER', state: 'ACTIVE', joinedAt: team.createdAt },
        state: 'READY', project: { ...project, id: 'bobs-project', name: 'Bob 的项目', state: 'READY' }, latestRun: null,
      }]);
    }),
    http.post(`${taskPath}/projects`, async ({ request }) => {
      requests.push(await request.json());
      return HttpResponse.json(project, { status: 201 });
    }),
  );

  await renderTeamRoute([{ path: '/teams/:teamId/tasks/:taskId', element: <TeamTaskDetailPage /> }], '/teams/team-1/tasks/task-1');

  expect(await screen.findByText('完成任务要求。')).toBeVisible();
  const template = await screen.findByLabelText('Template');
  expect(template).toBeDisabled();
  expect(template).toHaveValue('python-console');
  await user.type(screen.getByLabelText('Project name'), project.name);
  await user.click(screen.getByRole('button', { name: 'Create project' }));
  expect(await screen.findByRole('link', { name: '打开我的团队项目' })).toHaveAttribute('href', '/projects/team-project');
  expect(requests).toEqual([expect.objectContaining({ name: project.name, templateId: 'python-console' })]);
  if (role === 'CAPTAIN') {
    expect(screen.getByRole('heading', { name: '成员运行情况看板' })).toBeVisible();
    expect(await screen.findByRole('link', { name: '查看 bob 的运行情况' }))
      .toHaveAttribute('href', '/teams/team-1/tasks/task-1/projects/bobs-project/status');
    expect(boardReads).toBeGreaterThan(0);
  } else {
    expect(screen.queryByRole('heading', { name: '成员运行情况看板' })).toBeNull();
    expect(boardReads).toBe(0);
  }
});
