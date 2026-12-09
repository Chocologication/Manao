import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/AppProviders';
import { authSession, queryClient } from '@/app/appRuntime';
import { server } from '@/mocks/node';
import { TeamMemberProjectStatusPage } from './TeamMemberProjectStatusPage';

const path = '/teams/team-1/tasks/task-1/projects/project-1/status';
const apiPath = '/api/v1/teams/team-1/tasks/task-1/projects/project-1';
const createdAt = '2026-12-09T10:00:00Z';
const startedAt = '2026-12-09T10:00:01Z';
const finishedAt = '2026-12-09T10:01:00Z';
const endpointUrl = 'https://app.example.test:30123';
const project = {
  id: 'project-1',
  name: '队员项目示例',
  state: 'READY',
  createdAt,
  failureReason: null,
  runtime: {
    templateId: 'java-spring-boot-web',
    mysql: true,
    redis: true,
    publicPorts: [{ name: 'http', targetPort: 8080, publicPort: 30123 }],
  },
  endpointState: 'ASSIGNED',
  endpoints: [{ name: 'http', targetPort: 8080, publicPort: 30123, url: endpointUrl }],
  dependencies: { mysql: 'READY', redis: 'PROVISIONING' },
};
const member = { userId: 'member-1', username: 'member', role: 'MEMBER', state: 'ACTIVE', joinedAt: createdAt };
const resources = { cpuMillis: 2000, memoryBytes: 2_147_483_648, ephemeralStorageBytes: 1_073_741_824 };
const activeRun = {
  id: 'run-active',
  state: 'RUNNING',
  requestedWorkspaceRevision: 'revision-1',
  policy: {
    command: 'mvn -q -DskipTests compile exec:java',
    runtime: { javaMajor: 17, mavenMajor: 3 },
    timeoutSeconds: 1800,
    resources: { requests: resources, limits: resources },
  },
  createdAt,
  startedAt,
  finishedAt: null,
  terminationReason: null,
  exitCode: null,
  logTruncated: false,
  logEvictedBytes: 0,
  lastLogSeq: 1,
};
const settledRun = { ...activeRun, state: 'SUCCEEDED', finishedAt, terminationReason: 'BUILD_SUCCEEDED', exitCode: 0 };
const pastRun = { ...settledRun, id: 'run-past' };

class TestLogSocket extends EventTarget {
  static sockets: TestLogSocket[] = [];
  readonly url: string;
  readonly send = vi.fn();
  readonly close = vi.fn(() => { this.readyState = 3; });
  readyState = 0;

  constructor(url: string) {
    super();
    this.url = url;
    TestLogSocket.sockets.push(this);
  }

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  receive(payload: object) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }));
  }

  deny() {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code: 4403 }));
  }
}

function unavailable() {
  return HttpResponse.json({ code: 'ENTRY_NOT_FOUND', message: 'internal response', traceId: 'test-id' }, { status: 404 });
}

function replay(socket: TestLogSocket, text: string) {
  const byteLength = new TextEncoder().encode(text).byteLength;
  socket.receive({
    type: 'log.replay',
    chunks: [{ seq: 1, text, byteLength, persistedAt: startedAt }],
    window: {
      firstAvailableSeq: 1, lastAvailableSeq: 1, retainedBytes: byteLength, truncated: false, evictedBytes: 0,
    },
  });
}

function show({
  denied = null,
  hasRuns = true,
}: { denied?: 'project' | 'ticket' | null; hasRuns?: boolean } = {}) {
  let active: object | null = hasRuns ? activeRun : null;
  let currentRun = activeRun as typeof activeRun | typeof settledRun;
  const historyCursors: Array<string | null> = [];
  const tickets: Array<{ runId: string; authorization: string | null }> = [];
  const unauthorizedPaths: string[] = [];
  server.use(
    http.get('/api/v1/team-invitations', ({ request }) => {
      unauthorizedPaths.push(new URL(request.url).pathname);
      return HttpResponse.json([]);
    }),
    http.get(apiPath, () => denied === 'project' ? unavailable() : HttpResponse.json({ member, project })),
    http.get(`${apiPath}/runs`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      expect(params.get('limit')).toBe('20');
      const cursor = params.get('cursor');
      historyCursors.push(cursor);
      return HttpResponse.json({
        items: hasRuns ? [cursor ? pastRun : currentRun] : [],
        nextCursor: hasRuns && !cursor ? 'next-page' : null,
      });
    }),
    http.get(`${apiPath}/runs/active`, () => HttpResponse.json({ run: active })),
    http.get(`${apiPath}/runs/:runId`, ({ params }) => HttpResponse.json(params.runId === pastRun.id ? pastRun : currentRun)),
    http.post(`${apiPath}/runs/:runId/log-ticket`, ({ params, request }) => {
      tickets.push({ runId: String(params.runId), authorization: request.headers.get('Authorization') });
      return denied === 'ticket' ? unavailable() : HttpResponse.json({ ticket: 'captain-ticket', expiresAt: finishedAt });
    }),
    http.all('/api/v1/projects/*', ({ request }) => {
      unauthorizedPaths.push(new URL(request.url).pathname);
      return unavailable();
    }),
  );
  vi.stubGlobal('WebSocket', TestLogSocket);
  authSession.authenticate({
    accessToken: 'test-captain-token',
    expiresAt: '2099-01-01T00:00:00Z',
    user: { id: 'captain', username: 'captain', email: null, emailVerified: false },
  });
  const router = createMemoryRouter([
    { path: '/teams/:teamId/tasks/:taskId/projects/:projectId/status', element: <TeamMemberProjectStatusPage /> },
    { path: '/teams/team-1/tasks/task-1', element: <p>已返回任务</p> },
  ], { initialEntries: [path] });
  render(<AppProviders><RouterProvider router={router} /></AppProviders>);
  return {
    router, historyCursors, tickets, unauthorizedPaths,
    settle() { active = null; currentRun = settledRun; },
  };
}

afterEach(() => {
  cleanup();
  authSession.clear('logout');
  queryClient.clear();
  vi.unstubAllGlobals();
  TestLogSocket.sockets = [];
});

it('shows the project and live logs through captain endpoints and keeps run state in the team cache', async () => {
  const view = show();

  expect(await screen.findByText(project.name)).toBeVisible();
  expect(screen.getByText(member.username)).toBeVisible();
  expect(screen.getByText('正在准备')).toBeVisible();
  expect(screen.getByRole('link', { name: endpointUrl })).toHaveAttribute('href', endpointUrl);
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(1));
  const socket = TestLogSocket.sockets[0]!;
  expect(new URL(socket.url).pathname).toBe('/api/v1/ws/run-logs');
  expect(new URL(socket.url).searchParams.get('ticket')).toBe('captain-ticket');
  act(() => {
    socket.open();
    replay(socket, 'current log output');
  });

  const main = screen.getByRole('main');
  for (const label of [/文件树/, /编辑器/, /工作台/, /保存/, /终端/, /启动运行/, /停止运行/, /修改依赖/, /分享/, /Studio/i, /模型配置/]) {
    expect(within(main).queryByRole('button', { name: label })).toBeNull();
    expect(within(main).queryByRole('link', { name: label })).toBeNull();
  }
  expect(screen.queryByRole('button', { name: '账户与偏好' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /待处理团队邀请/ })).not.toBeInTheDocument();
  expect(await screen.findByText('current log output')).toBeVisible();
  expect(view.tickets).toEqual([{ runId: activeRun.id, authorization: 'Bearer test-captain-token' }]);
  expect(view.unauthorizedPaths).toEqual([]);

  view.settle();
  act(() => socket.receive({ type: 'run.state', run: settledRun }));
  const detail = screen.getByRole('region', { name: '运行详情' });
  expect(await within(detail).findByText('运行成功')).toBeVisible();
  expect(queryClient.getQueriesData({ queryKey: ['project-runs'] })).toEqual([]);
  expect(queryClient.getQueriesData({ queryKey: ['teams'] })).toEqual(expect.arrayContaining([
    [expect.any(Array), expect.objectContaining({ id: activeRun.id, state: 'SUCCEEDED' })],
  ]));
});

it('loads the next history page, switches to its run and closes the socket when returning to the task', async () => {
  const user = userEvent.setup();
  const view = show();
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(1));
  const activeSocket = TestLogSocket.sockets[0]!;
  act(() => {
    activeSocket.open();
    replay(activeSocket, 'active output');
  });
  expect(await screen.findByText('active output')).toBeVisible();

  await user.click(screen.getByRole('button', { name: '加载更多' }));
  await user.click(await screen.findByRole('button', { name: `${createdAt} 运行成功` }));
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(2));
  expect(view.historyCursors).toEqual([null, 'next-page']);
  expect(view.tickets.map(({ runId }) => runId)).toEqual([activeRun.id, pastRun.id]);
  expect(activeSocket.close).toHaveBeenCalledOnce();
  expect(screen.queryByText('active output')).toBeNull();

  const pastSocket = TestLogSocket.sockets[1]!;
  act(() => {
    pastSocket.open();
    replay(pastSocket, 'historical output');
  });
  expect(await screen.findByText('historical output')).toBeVisible();

  await user.click(screen.getByRole('link', { name: '返回任务' }));
  expect(await screen.findByText('已返回任务')).toBeVisible();
  expect(pastSocket.close).toHaveBeenCalledOnce();
});

it('shows the empty history when there is no active or previous run and requests no ticket', async () => {
  const view = show({ hasRuns: false });
  expect(await screen.findByText('暂无运行记录')).toBeVisible();
  expect(screen.getByText('当前没有运行')).toBeVisible();
  expect(view.tickets).toEqual([]);
});

it('shows an opaque message on project refusal and requests neither runs nor log tickets', async () => {
  const view = show({ denied: 'project' });
  expect(await screen.findByText('无法访问此成员项目')).toBeVisible();
  expect(screen.queryByText('internal response')).toBeNull();
  expect(view.historyCursors).toEqual([]);
  expect(view.tickets).toEqual([]);
});

it('stops on a ticket 404 and hides project and run data even after coming back online', async () => {
  const view = show({ denied: 'ticket' });
  expect(await screen.findByText('无法访问此成员项目')).toBeVisible();
  act(() => window.dispatchEvent(new Event('online')));
  expect(screen.queryByText(project.name)).toBeNull();
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
  expect(view.tickets).toHaveLength(1);
  expect(TestLogSocket.sockets).toEqual([]);
});

it('clears previously displayed logs on stream 4403 and never reconnects that view', async () => {
  const view = show();
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(1));
  const socket = TestLogSocket.sockets[0]!;
  act(() => {
    socket.open();
    replay(socket, 'private log output');
  });
  expect(await screen.findByText('private log output')).toBeVisible();

  act(() => socket.deny());
  expect(await screen.findByText('无法访问此成员项目')).toBeVisible();
  act(() => window.dispatchEvent(new Event('online')));
  expect(screen.queryByText('private log output')).toBeNull();
  expect(screen.queryByText(project.name)).toBeNull();
  expect(view.tickets).toHaveLength(1);
});

it('unmounts the stream and releases monitored query data when a status refresh is refused', async () => {
  show();
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(1));
  const socket = TestLogSocket.sockets[0]!;
  act(() => socket.open());
  server.use(http.get(apiPath, unavailable));

  await act(() => queryClient.invalidateQueries({ queryKey: ['teams', 'team-1'] }));

  expect(await screen.findByText('无法访问此成员项目')).toBeVisible();
  expect(socket.close).toHaveBeenCalledOnce();
  await waitFor(() => expect(queryClient.getQueriesData({ queryKey: ['teams', 'team-1'] })).toEqual([]));
});

it('closes the registered stream and clears the team query cache on logout', async () => {
  show();
  await waitFor(() => expect(TestLogSocket.sockets).toHaveLength(1));
  const socket = TestLogSocket.sockets[0]!;
  act(() => socket.open());
  expect(queryClient.getQueriesData({ queryKey: ['teams', 'team-1'] }).length).toBeGreaterThan(0);

  act(() => authSession.clear('logout'));

  expect(socket.close).toHaveBeenCalledOnce();
  expect(queryClient.getQueriesData({ queryKey: ['teams', 'team-1'] })).toEqual([]);
  expect(screen.queryByText(project.name)).toBeNull();
});
