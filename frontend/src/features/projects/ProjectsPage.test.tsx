import { cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { login } from '../../api/authApi';
import { createProject, getProject } from '../../api/projectApi';
import { authSession, logout, queryClient, workspaceBufferRegistry } from '../../app/appRuntime';
import type { ProjectListResponse, ProjectSummary } from '../../contracts/project';
import { server } from '../../mocks/node';
import {
  ALICE_SEED_PROJECT_ID,
  BOB_SEED_PROJECT_ID,
  MOCK_FAILURE_REASON,
  getFileRequestCount,
} from '../../mocks/state';
import {
  advanceFakeTimersUntil,
  renderApp as renderBaseApp,
  resetAppRuntime,
  simulateWindowRefocus,
} from '../../test/renderApp';
import { AppProviders } from '../../app/AppProviders';
import { useWorkspaceSession } from '../editor/workspaceSession';
import { parseProjectRelativePath } from '../files/pathPolicy';
import {
  projectDetailRefetchInterval,
  projectKeys,
  projectsRefetchInterval,
  useCheckProjectCreation,
  useCreateProject,
  useProjectQuery,
  useProjectsQuery,
} from './projectQueries';

const ALICE = { username: 'alice', password: 'demo-pass' };
function renderApp(options: Parameters<typeof renderBaseApp>[0] = {}) {
  const view = renderBaseApp(options);
  const createButton = screen.queryAllByRole('button', { name: '新建项目' })[0];
  if (createButton) {
    fireEvent.click(createButton);
    fireEvent.click(screen.getByRole('button', { name: '所有配置' }));
  }
  return view;
}
const ACCESS_DENIED_LEAK = /not found|does not exist|bob|prj-bob|exist/i;

async function authenticateAsAlice(): Promise<void> {
  const response = await login(ALICE);
  authSession.authenticate(response);
}

function expectNoFileApi(projectId: string): void {
  expect(getFileRequestCount('tree', projectId, '')).toBe(0);
  expect(getFileRequestCount('tree', projectId, 'src')).toBe(0);
  expect(getFileRequestCount('meta', projectId, 'pom.xml')).toBe(0);
  expect(getFileRequestCount('content', projectId, 'pom.xml')).toBe(0);
}

function expectNoWorkbench(): void {
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: "代码" })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: "运行记录" })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: "终端" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("代码编辑器")).not.toBeInTheDocument();
}

async function waitForWorkbench(): Promise<void> {
  expect(await screen.findByRole('tree', { name: "文件列表" }, { timeout: 10_000 })).toBeInTheDocument();
}

function readyProject(overrides: Partial<ProjectSummary>): ProjectSummary {
  return {
    id: 'prj-x',
    name: 'Demo',
    state: 'READY',
    createdAt: '2026-08-21T00:00:00.000Z',
    failureReason: null,
    ...overrides,
  };
}

const EIGHT_PROJECTS: ProjectListResponse = {
  limit: 8,
  items: Array.from({ length: 8 }, (_, index) => readyProject({
    id: `prj-${index + 1}`,
    name: `Workspace ${index + 1}`,
  })),
};

function queryState<T>(data: T | undefined): { state: { data: T | undefined } } {
  return { state: { data } };
}

beforeEach(() => {
  resetAppRuntime();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  resetAppRuntime();
});

describe('projectKeys and polling', () => {
  it('uses stable list and detail keys', () => {
    expect(projectKeys.all).toEqual(['projects']);
    expect(projectKeys.detail('prj-1')).toEqual(['projects', 'prj-1']);
  });

  it('polls every 1000ms only while a visible project is CREATING', () => {
    expect(projectsRefetchInterval(queryState(undefined))).toBe(false);
    expect(
      projectsRefetchInterval(
        queryState({ items: [readyProject({ id: 'prj-1' })], limit: 8 }),
      ),
    ).toBe(false);
    expect(
      projectsRefetchInterval(
        queryState({
          items: [
            readyProject({ id: 'prj-1' }),
            readyProject({ id: 'prj-2', name: 'Booting', state: 'CREATING' }),
          ],
          limit: 8,
        }),
      ),
    ).toBe(1000);
    expect(projectDetailRefetchInterval(queryState(undefined))).toBe(false);
    expect(
      projectDetailRefetchInterval(queryState(readyProject({ id: 'prj-1' }))),
    ).toBe(false);
    expect(
      projectDetailRefetchInterval(
        queryState(readyProject({ id: 'prj-1', state: 'CREATING' })),
      ),
    ).toBe(1000);
  });

  it('keeps polling a deleting project without opening a workbench', () => {
    const project = readyProject({
      id: 'p1',
      name: 'Deleting project',
      state: 'DELETING',
    });
    expect(projectDetailRefetchInterval({ state: { data: project } })).toBe(1000);
    expect(
      projectsRefetchInterval({ state: { data: { items: [project], limit: 8 } } }),
    ).toBe(1000);
  });
});

describe('ProjectsPage', () => {
  it('keeps the personal quota independent of team and combined project counts', async () => {
    const user = userEvent.setup();
    const personal = readyProject({ id: 'prj-personal', name: 'Personal workspace' });
    const teamProjects = EIGHT_PROJECTS.items.map((project) => ({
      ...project,
      teamContext: { teamId: 'tm-1', teamName: '演示团队', teamTaskId: 'task-1', teamTaskTitle: '演示任务' },
    }));
    server.use(http.get('/api/v1/projects', ({ request }) => {
      const scope = new URL(request.url).searchParams.get('scope');
      const items = scope === 'team' ? teamProjects : scope === 'all' ? [personal, ...teamProjects] : [personal];
      return HttpResponse.json({ items, limit: 8, personalCount: 1 });
    }));
    await authenticateAsAlice();
    renderApp();

    expect(await screen.findByRole('article', { name: personal.name })).toBeVisible();
    expect(screen.queryByRole('article', { name: 'Workspace 1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '团队项目' }));
    const teamCard = await screen.findByRole('article', { name: 'Workspace 1' });
    expect(within(teamCard).getByText('演示团队 · 演示任务')).toBeVisible();
    expect(screen.queryByRole('article', { name: personal.name })).toBeNull();

    await user.click(screen.getByRole('button', { name: '全部' }));
    expect(await screen.findByText('9 个项目')).toBeVisible();
    expect(screen.getByText('个人项目数')).toHaveTextContent(/1\s*\/\s*8/);
    await user.type(screen.getByLabelText('Project name'), 'Room left for a personal project');
    expect(screen.getByRole('button', { name: /create project/i })).toBeEnabled();
  });

  it('shows a loading skeleton with stable dimensions', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('/api/v1/projects', async () => {
        await gate;
        return HttpResponse.json({ items: [], limit: 8 });
      }),
    );
    await authenticateAsAlice();
    renderApp();

    const skeleton = await screen.findByTestId('loading-state');
    const placeholders = skeleton.querySelectorAll(':scope > div');
    expect(placeholders.length).toBeGreaterThanOrEqual(2);
    for (const placeholder of placeholders) {
      expect(placeholder).toHaveClass('h-24');
      expect(placeholder).toHaveClass('w-full');
    }

    release();
  });

  it('shows an empty state and the create form', async () => {
    server.use(
      http.get('/api/v1/projects', () => HttpResponse.json({ items: [], limit: 8 })),
    );
    await authenticateAsAlice();
    renderApp();

    expect(await screen.findByText('还没有项目')).toBeInTheDocument();
    expect(screen.getByLabelText('Project name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create project/i })).toBeDisabled();
  });

  it('shows a CREATING card with a spinner and a disabled open action', async () => {
    const user = userEvent.setup();
    await authenticateAsAlice();
    renderApp();
    expect(await screen.findByRole('article', { name: 'Alice Notebook' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Project name'), 'Workspace Alpha');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    const card = await screen.findByRole('article', { name: 'Workspace Alpha' });
    expect(within(card).getByText('正在创建')).toBeInTheDocument();
    expect(within(card).getByTestId('spinner')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '进入工作台' })).toBeDisabled();
    expect(card.parentElement?.closest('article')).toBeNull();
  });

  it('shows a READY card with an enabled open action', async () => {
    await authenticateAsAlice();
    renderApp();

    const card = await screen.findByRole('article', { name: 'Alice Notebook' });
    expect(within(card).getByText('已就绪')).toBeInTheDocument();
    const open = within(card).getByRole('link', { name: '进入工作台' });
    expect(open).toBeEnabled();
    expect(open).toHaveAttribute('href', `/projects/${ALICE_SEED_PROJECT_ID}`);
    expect(card.parentElement?.closest('article')).toBeNull();
  });

  it('renders the runtime view with assigned endpoints and ready dependencies', async () => {
    server.use(
      http.get('/api/v1/projects', () =>
        HttpResponse.json({
          items: [
            readyProject({
              id: 'p-runtime-view',
              name: 'Runtime view',
              runtime: {
                templateId: 'java-spring-boot-web',
                mysql: true,
                redis: false,
                publicPorts: [{ name: 'port-1', targetPort: 8080, publicPort: 30081 }],
              },
              endpointState: 'ASSIGNED',
              dependencies: { mysql: 'READY', redis: 'ABSENT' },
              endpoints: [
                {
                  name: 'port-1',
                  targetPort: 8080,
                  publicPort: 30081,
                  url: 'http://entry.example:30081',
                },
              ],
            }),
          ],
          limit: 8,
        }),
      ),
    );
    await authenticateAsAlice();
    renderApp();

    const card = await screen.findByRole('article', { name: 'Runtime view' });
    expect(within(card).getByText(/Spring Boot 网站/)).toHaveTextContent('8080→30081');
    expect(within(card).getByText('MySQL 已就绪')).toBeInTheDocument();
    expect(within(card).getByText('30081: http://entry.example:30081')).toBeInTheDocument();
  });

  it('shows a FAILED card with the backend reason and no open action', async () => {
    const user = userEvent.setup();
    await authenticateAsAlice();
    renderApp();
    expect(await screen.findByRole('article', { name: 'Alice Notebook' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Project name'), 'fail-demo');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    const card = await screen.findByRole('article', { name: 'fail-demo' });
    await waitFor(
      () => {
        expect(within(card).getByText(MOCK_FAILURE_REASON)).toBeInTheDocument();
      },
      { timeout: 4000 },
    );
    expect(within(card).getByText('项目异常')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: '进入工作台' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: '进入工作台' })).not.toBeInTheDocument();
  });

  it('shows a DELETING card without an open action', async () => {
    await authenticateAsAlice();
    server.use(
      http.get('/api/v1/projects', () =>
        HttpResponse.json({
          items: [readyProject({ id: 'p-deleting', name: 'Deleting project', state: 'DELETING' })],
          limit: 8,
        }),
      ),
    );
    renderApp();

    const card = await screen.findByRole('article', { name: 'Deleting project' });
    expect(within(card).getByText('正在删除')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: '进入工作台' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: '进入工作台' })).not.toBeInTheDocument();
  });

  it('allows creating the eighth project while seven are already listed', async () => {
    const user = userEvent.setup();
    server.use(http.get('/api/v1/projects', () => HttpResponse.json({
      ...EIGHT_PROJECTS,
      items: EIGHT_PROJECTS.items.slice(0, 7),
    })));
    await authenticateAsAlice();
    renderApp();
    expect(await screen.findByRole('article', { name: 'Workspace 7' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Project name'), 'Workspace 8');
    expect(screen.getByRole('button', { name: /create project/i })).toBeEnabled();
    expect(screen.queryByText('Project limit reached')).not.toBeInTheDocument();
  });

  it('disables creation before submit when the list already has 8 projects', async () => {
    const user = userEvent.setup();
    server.use(http.get('/api/v1/projects', () => HttpResponse.json(EIGHT_PROJECTS)));
    await authenticateAsAlice();
    renderApp();

    expect(await screen.findByRole('article', { name: 'Workspace 1' })).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: /create project/i });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('Project name'), 'Workspace 9');
    expect(submit).toBeDisabled();
  });

  it('handles 409 PROJECT_LIMIT_REACHED when creation is submitted anyway', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('/api/v1/projects', () =>
        HttpResponse.json(
          {
            code: 'PROJECT_LIMIT_REACHED',
            message: 'Project limit reached',
            traceId: 'mock-trace-project-limit',
          },
          { status: 409 },
        ),
      ),
    );
    await authenticateAsAlice();
    renderApp();
    expect(await screen.findByRole('article', { name: 'Alice Notebook' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Project name'), 'Bypass');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/project limit reached/i);
    expect(authSession.getSnapshot().status).toBe('authenticated');
  });

  it('retries a list network failure without discarding auth', async () => {
    const user = userEvent.setup();
    server.use(http.get('/api/v1/projects', () => HttpResponse.error()));
    await authenticateAsAlice();
    renderApp();

    expect(await screen.findByRole('alert')).toHaveTextContent(/network request failed/i);
    expect(screen.getByText('alice')).toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByRole('article', { name: 'Alice Notebook' })).toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');
    expect(screen.getByText('alice')).toBeInTheDocument();
  });

  it('retries a list 5xx without calling it a network failure', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v1/projects', () =>
        HttpResponse.json(
          {
            code: 'INTERNAL_ERROR',
            message: 'stack-trace-should-not-leak',
            traceId: 'mock-trace-list-internal',
          },
          { status: 500 },
        ),
      ),
    );
    await authenticateAsAlice();
    renderApp();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/unable to load projects/i);
    expect(alert).not.toHaveTextContent(/network request failed/i);
    expect(alert).not.toHaveTextContent('stack-trace-should-not-leak');
    expect(alert).not.toHaveTextContent('mock-trace-list-internal');
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByText('alice')).toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByRole('article', { name: 'Alice Notebook' })).toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');
  });
});

describe('ProjectRoutePage', () => {
  beforeAll(async () => {
    await import('./WorkbenchPage');
  }, 30_000);

  it('lazy-loads WorkbenchPage and does not statically import Monaco', () => {
    const route = readFileSync('src/features/projects/ProjectRoutePage.tsx', 'utf8');
    expect(route).toMatch(/lazy\(\(\) => import\(['"]\.\/WorkbenchPage['"]\)\)/);
    expect(route).not.toMatch(/from ['"]\.\/WorkbenchPage['"]/);
    expect(route).not.toMatch(/ReadonlyWorkbenchPage/);
    expect(route).not.toMatch(/from ['"]monaco-editor['"]/);
    expect(route).not.toMatch(/from ['"]@monaco-editor\/react['"]/);
  });

  it('shows provisioning while CREATING', async () => {
    await authenticateAsAlice();
    const created = await createProject({ name: 'Pending shell' });
    server.use(
      http.get('/api/v1/projects/:projectId', () =>
        HttpResponse.json({
          ...created,
          state: 'CREATING',
          failureReason: null,
        }),
      ),
    );
    renderApp({ initialEntries: [`/projects/${created.id}`] });

    expect(await screen.findByText(/正在准备工作区/i)).toBeInTheDocument();
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expectNoFileApi(created.id);
    expectNoWorkbench();
  });

  it('shows the backend reason and a back action when FAILED', async () => {
    await authenticateAsAlice();
    const created = await createProject({ name: 'fail-route' });
    await getProject(created.id);
    const failed = await getProject(created.id);
    expect(failed.state).toBe('FAILED');

    renderApp({ initialEntries: [`/projects/${created.id}`] });

    expect(await screen.findByText(MOCK_FAILURE_REASON)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /返回项目列表/i })).toHaveAttribute(
      'href',
      '/projects',
    );
    expectNoFileApi(created.id);
    expectNoWorkbench();
  });

  it('shows deleting status without a workbench', async () => {
    await authenticateAsAlice();
    const created = await createProject({ name: 'Deleting shell' });
    server.use(
      http.get('/api/v1/projects/:projectId', () =>
        HttpResponse.json({
          ...created,
          state: 'DELETING',
          failureReason: null,
        }),
      ),
    );
    renderApp({ initialEntries: [`/projects/${created.id}`] });

    expect(await screen.findByText(/项目尚未删除完成/i)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/项目尚未删除完成/i);
    expect(screen.getByRole('link', { name: /返回项目列表/i })).toHaveAttribute(
      'href',
      '/projects',
    );
    expectNoFileApi(created.id);
    expectNoWorkbench();
  });

  it('shows a quiet READY workbench without Stage 0 terminal or files', async () => {
    await authenticateAsAlice();
    renderApp({ initialEntries: [`/projects/${encodeURIComponent(ALICE_SEED_PROJECT_ID)}`] });

    await waitForWorkbench();
    expect(await screen.findByRole('heading', { name: 'Alice Notebook' })).toBeInTheDocument();
    expect(screen.getByText('无未保存修改')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: "代码" })).toHaveAttribute('aria-selected', 'true');
    expect(getFileRequestCount('tree', ALICE_SEED_PROJECT_ID, '')).toBeGreaterThan(0);
    expect(screen.queryByTestId('terminal-spike-panel')).not.toBeInTheDocument();
    expect(screen.queryByText(/mock file tree/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-editor')).not.toBeInTheDocument();
  }, 15_000);

  it('shows the same generic access denied for another owner id and an unknown id', async () => {
    await authenticateAsAlice();
    renderApp({ initialEntries: [`/projects/${BOB_SEED_PROJECT_ID}`] });

    const foreignAlert = await screen.findByRole('alert');
    expect(foreignAlert).toHaveTextContent(/无权访问/i);
    expect(foreignAlert).not.toHaveTextContent(ACCESS_DENIED_LEAK);
    expect(screen.getByRole('link', { name: /返回项目列表/i })).toBeInTheDocument();
    expectNoFileApi(BOB_SEED_PROJECT_ID);
    expectNoWorkbench();
    const foreignCopy = foreignAlert.textContent;

    cleanup();
    resetAppRuntime();
    await authenticateAsAlice();
    renderApp({ initialEntries: ['/projects/prj-does-not-exist'] });

    const unknownAlert = await screen.findByRole('alert');
    expect(unknownAlert).toHaveTextContent(/无权访问/i);
    expect(unknownAlert).not.toHaveTextContent(ACCESS_DENIED_LEAK);
    expect(unknownAlert.textContent).toBe(foreignCopy);
    expectNoFileApi('prj-does-not-exist');
    expectNoWorkbench();
  });

  it('shows a retryable local error for network failure on the project route', async () => {
    const user = userEvent.setup();
    await authenticateAsAlice();
    server.use(http.get('/api/v1/projects/:projectId', () => HttpResponse.error()));
    renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/网络请求失败，请检查连接后重试/i);
    expect(alert).not.toHaveTextContent(/无权访问/i);
    expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /页面出现异常/i })).not.toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');
    expectNoFileApi(ALICE_SEED_PROJECT_ID);
    expectNoWorkbench();

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: /重试/i }));

    await waitForWorkbench();
    expect(await screen.findByRole('heading', { name: 'Alice Notebook' })).toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');
  }, 15_000);

  it('shows a retryable local error for 5xx on the project route, not access denied', async () => {
    await authenticateAsAlice();
    server.use(
      http.get('/api/v1/projects/:projectId', () =>
        HttpResponse.json(
          {
            code: 'INTERNAL_ERROR',
            message: 'stack-trace-should-not-leak',
            traceId: 'mock-trace-internal',
          },
          { status: 500 },
        ),
      ),
    );
    renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent(/无权访问/i);
    expect(alert).not.toHaveTextContent('stack-trace-should-not-leak');
    expect(alert).not.toHaveTextContent('mock-trace-internal');
    expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /页面出现异常/i })).not.toBeInTheDocument();
    expect(authSession.getSnapshot().status).toBe('authenticated');
    expectNoFileApi(ALICE_SEED_PROJECT_ID);
    expectNoWorkbench();
  });
});

function busyError() {
  return HttpResponse.json(
    { code: 'PROJECT_BUSY', message: 'Project is busy', traceId: 'trace-busy' },
    { status: 409 },
  );
}

function lockedError() {
  return HttpResponse.json(
    { code: 'PROJECT_LOCKED', message: 'Project is locked', traceId: 'trace-locked' },
    { status: 409 },
  );
}

describe('project query focus and PROJECT_BUSY reads', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not refetch project list or detail queries on simulated window refocus', async () => {
    await authenticateAsAlice();
    let listCount = 0;
    let detailCount = 0;
    const alice = readyProject({ id: ALICE_SEED_PROJECT_ID, name: 'Alice Notebook' });
    server.use(
      http.get('/api/v1/projects', () => {
        listCount += 1;
        return HttpResponse.json({ items: [alice], limit: 8 });
      }),
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return HttpResponse.json(alice);
      }),
    );

    const list = renderHook(() => useProjectsQuery(), { wrapper: AppProviders });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    const detail = renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), { wrapper: AppProviders });
    await waitFor(() => expect(detail.result.current.isSuccess).toBe(true));
    expect(listCount).toBe(1);
    expect(detailCount).toBe(1);

    await simulateWindowRefocus();
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(listCount).toBe(1);
    expect(detailCount).toBe(1);
  });

  it('retries a PROJECT_BUSY project read and loads when the workspace frees', async () => {
    await authenticateAsAlice();
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        if (detailCount <= 3) {
          return busyError();
        }
        return HttpResponse.json(
          readyProject({ id: ALICE_SEED_PROJECT_ID, name: 'Alice Notebook' }),
        );
      }),
    );

    vi.useFakeTimers();
    try {
      const detail = renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), {
        wrapper: AppProviders,
      });
      await advanceFakeTimersUntil(() => detail.result.current.isSuccess);

      expect(detail.result.current.data?.name).toBe('Alice Notebook');
      expect(detailCount).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops retrying a project read that stays busy after the bounded attempts', async () => {
    await authenticateAsAlice();
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return busyError();
      }),
    );

    vi.useFakeTimers();
    try {
      const detail = renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), {
        wrapper: AppProviders,
      });
      await advanceFakeTimersUntil(() => detail.result.current.isError);
      await vi.advanceTimersByTimeAsync(3_000);

      expect(detailCount).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops sending retry requests once the query is cancelled', async () => {
    await authenticateAsAlice();
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return busyError();
      }),
    );

    vi.useFakeTimers();
    try {
      renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), {
        wrapper: AppProviders,
      });
      await advanceFakeTimersUntil(() => detailCount >= 2);
      await queryClient.cancelQueries({ queryKey: projectKeys.detail(ALICE_SEED_PROJECT_ID) });
      await vi.advanceTimersByTimeAsync(3_000);

      expect(detailCount).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry FORBIDDEN project reads', async () => {
    await authenticateAsAlice();
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return HttpResponse.json(
          { code: 'FORBIDDEN', message: 'denied', traceId: 'trace-forbidden' },
          { status: 403 },
        );
      }),
    );

    const detail = renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), { wrapper: AppProviders });
    await waitFor(() => expect(detail.result.current.isError).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(detailCount).toBe(1);
  });

  it('does not retry other 409 business codes such as PROJECT_LOCKED', async () => {
    await authenticateAsAlice();
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return lockedError();
      }),
    );

    const detail = renderHook(() => useProjectQuery(ALICE_SEED_PROJECT_ID), { wrapper: AppProviders });
    await waitFor(() => expect(detail.result.current.isError).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(detailCount).toBe(1);
  });

  it('keeps the workbench and unsaved content when a background refresh fails busy and retries exhaust', async () => {
    await authenticateAsAlice();
    useWorkspaceSession.getState().activateProject(ALICE_SEED_PROJECT_ID);
    useWorkspaceSession.getState().toggleDirectory(parseProjectRelativePath('src'));
    renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });
    await waitForWorkbench();

    const pom = parseProjectRelativePath('pom.xml');
    const buffer = workspaceBufferRegistry.register({
      projectId: ALICE_SEED_PROJECT_ID,
      path: pom,
      kind: 'plain-text',
      content: '<project />',
    });
    const plain = buffer as typeof buffer & { replace(content: string): void };
    plain.replace('<project edited />');
    const dirtySnapshot = buffer.snapshot();
    const expandedBefore = [...useWorkspaceSession.getState().expandedPaths];

    server.use(http.get('/api/v1/projects/:projectId', () => busyError()));
    vi.useFakeTimers();
    try {
      const refetch = queryClient.refetchQueries({
        queryKey: projectKeys.detail(ALICE_SEED_PROJECT_ID),
      });
      await vi.advanceTimersByTimeAsync(400);
      await vi.advanceTimersByTimeAsync(650);
      await vi.advanceTimersByTimeAsync(1_200);
      await refetch;
      await vi.advanceTimersByTimeAsync(0);

      expect(screen.getByRole('heading', { name: 'Alice Notebook' })).toBeInTheDocument();
      expect(screen.getByRole('tree', { name: "文件列表" })).toBeInTheDocument();
      expect(screen.getByText("项目状态更新失败")).toBeVisible();
      expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
      expect(screen.queryByText("无法加载项目")).not.toBeInTheDocument();
      expect(buffer.isDirty()).toBe(true);
      expect(buffer.snapshot()).toEqual(dirtySnapshot);
      expect(useWorkspaceSession.getState().openPaths).toEqual([]);
      expect([...useWorkspaceSession.getState().expandedPaths]).toEqual(expandedBefore);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it('shows the deleted-project error when a refresh returns 404 with cached data', async () => {
    await authenticateAsAlice();
    renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });
    await waitForWorkbench();

    let notFoundCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        notFoundCount += 1;
        return new HttpResponse(null, { status: 404 });
      }),
    );
    await queryClient.refetchQueries({ queryKey: projectKeys.detail(ALICE_SEED_PROJECT_ID) });

    expect(await screen.findByText("项目已不可用")).toBeVisible();
    expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /返回项目列表/i })).toBeInTheDocument();
    expect(screen.queryByRole('tree', { name: "文件列表" })).not.toBeInTheDocument();
    expect(notFoundCount).toBe(1);
  }, 15_000);

  it('shows the deleted-project error on a first-load 404 without cached data', async () => {
    let notFoundCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        notFoundCount += 1;
        return new HttpResponse(null, { status: 404 });
      }),
    );
    await authenticateAsAlice();
    renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });

    expect(await screen.findByText("项目已不可用")).toBeVisible();
    expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /返回项目列表/i })).toBeInTheDocument();
    expectNoWorkbench();
    expect(notFoundCount).toBe(1);
  }, 15_000);

  it('shows the full-page retry error when the first load fails busy', async () => {
    let detailCount = 0;
    server.use(
      http.get('/api/v1/projects/:projectId', () => {
        detailCount += 1;
        return busyError();
      }),
    );
    await authenticateAsAlice();

    vi.useFakeTimers();
    try {
      renderApp({ initialEntries: [`/projects/${ALICE_SEED_PROJECT_ID}`] });
      // The final handler starts before its response and React Query's render settle.
      await advanceFakeTimersUntil(() => screen.queryByRole('alert') !== null);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent("无法加载项目");
      expect(screen.getByRole('button', { name: /重试/i })).toBeInTheDocument();
      expectNoWorkbench();
      expect(detailCount).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);
});
function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function authenticateAsBob(): Promise<void> {
  const response = await login({ username: 'bob', password: 'demo-pass' });
  authSession.authenticate(response);
}

describe('project create/check mutations reject late cache effects after a session change', () => {
  const lateCreatedProject = readyProject({
    id: 'prj-created-late',
    name: 'Late Project',
    state: 'CREATING',
  });

  function holdCreateRequest(): { started: Promise<void>; release: () => void } {
    const started = createDeferred();
    const release = createDeferred();
    server.use(
      http.post('/api/v1/projects', async () => {
        started.resolve();
        await release.promise;
        return HttpResponse.json(lateCreatedProject, { status: 201 });
      }),
    );
    return { started: started.promise, release: release.resolve };
  }

  function holdCreationCheck(): { started: Promise<void>; release: () => void } {
    const started = createDeferred();
    const release = createDeferred();
    server.use(
      http.get('/api/v1/projects/creation/:creationKey', async () => {
        started.resolve();
        await release.promise;
        return HttpResponse.json(lateCreatedProject);
      }),
    );
    return { started: started.promise, release: release.resolve };
  }

  it('still writes the created project when the session is unchanged', async () => {
    await authenticateAsAlice();
    const { result } = renderHook(() => useCreateProject(), { wrapper: AppProviders });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const created = await result.current.mutateAsync({ name: 'Fresh', creationKey: 'fresh-key' });

    expect(created.name).toBe('Fresh');
    expect(
      queryClient.getQueryData<ProjectListResponse>(projectKeys.all)?.items.map((item) => item.id),
    ).toContain(created.id);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: projectKeys.all });
  });

  it('does not write a late create response into the cache after another account logs in', async () => {
    await authenticateAsAlice();
    const { result } = renderHook(() => useCreateProject(), { wrapper: AppProviders });
    const hold = holdCreateRequest();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const creating = result.current.mutateAsync({ name: 'Late', creationKey: 'late-key' });
    await hold.started;
    logout();
    await authenticateAsBob();
    hold.release();

    await expect(creating).resolves.toEqual(lateCreatedProject);
    expect(queryClient.getQueryData(projectKeys.all)).toBeUndefined();
    expect(invalidate).not.toHaveBeenCalled();
    expect(authSession.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: { username: 'bob' },
    });
  });

  it('does not write a late create response into the cache after the same account signs in again', async () => {
    await authenticateAsAlice();
    const { result } = renderHook(() => useCreateProject(), { wrapper: AppProviders });
    const hold = holdCreateRequest();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const creating = result.current.mutateAsync({ name: 'Late', creationKey: 'late-key-relogin' });
    await hold.started;
    logout();
    await authenticateAsAlice();
    hold.release();

    await expect(creating).resolves.toEqual(lateCreatedProject);
    expect(queryClient.getQueryData(projectKeys.all)).toBeUndefined();
    expect(invalidate).not.toHaveBeenCalled();
    expect(authSession.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: { username: 'alice' },
    });
  });

  it('does not write a late creation check into the cache after another account logs in', async () => {
    await authenticateAsAlice();
    const { result } = renderHook(() => useCheckProjectCreation(), { wrapper: AppProviders });
    const hold = holdCreationCheck();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const checking = result.current.mutateAsync('late-check-key');
    await hold.started;
    logout();
    await authenticateAsBob();
    hold.release();

    await expect(checking).resolves.toEqual(lateCreatedProject);
    expect(queryClient.getQueryData(projectKeys.all)).toBeUndefined();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('does not write a late creation check into the cache after the same account signs in again', async () => {
    await authenticateAsAlice();
    const { result } = renderHook(() => useCheckProjectCreation(), { wrapper: AppProviders });
    const hold = holdCreationCheck();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const checking = result.current.mutateAsync('late-check-key-relogin');
    await hold.started;
    logout();
    await authenticateAsAlice();
    hold.release();

    await expect(checking).resolves.toEqual(lateCreatedProject);
    expect(queryClient.getQueryData(projectKeys.all)).toBeUndefined();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('keeps each overlapping request identity across a session change', async () => {
    const holds = new Map<string, () => void>();
    const starts = new Map<string, Promise<void>>();
    const startResolvers = new Map<string, () => void>();
    for (const name of ['alpha', 'beta']) {
      const started = createDeferred();
      starts.set(name, started.promise);
      startResolvers.set(name, started.resolve);
    }
    server.use(
      http.post('/api/v1/projects', async ({ request }) => {
        const body = (await request.json()) as { name?: string };
        const name = body.name ?? '';
        startResolvers.get(name)?.();
        await new Promise<void>((resolve) => {
          holds.set(name, resolve);
        });
        return HttpResponse.json(
          readyProject({ id: 'prj-' + name, name, state: 'CREATING' }),
          { status: 201 },
        );
      }),
    );

    await authenticateAsAlice();
    const { result } = renderHook(() => useCreateProject(), { wrapper: AppProviders });
    const alpha = result.current.mutateAsync({ name: 'alpha', creationKey: 'alpha-key' });
    await starts.get('alpha');
    logout();
    await authenticateAsBob();
    const beta = result.current.mutateAsync({ name: 'beta', creationKey: 'beta-key' });
    await starts.get('beta');

    holds.get('beta')?.();
    await beta;
    expect(
      queryClient.getQueryData<ProjectListResponse>(projectKeys.all)?.items.map((item) => item.id),
    ).toEqual(['prj-beta']);

    holds.get('alpha')?.();
    await alpha;
    expect(
      queryClient.getQueryData<ProjectListResponse>(projectKeys.all)?.items.map((item) => item.id),
    ).toEqual(['prj-beta']);
  });
});
