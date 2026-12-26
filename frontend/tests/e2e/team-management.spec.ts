import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { expect, test, type BrowserContext, type Page, type Request as BrowserRequest } from '@playwright/test';
import { getResponse } from 'msw';
import { parseLogClientFrame, type LogServerFrame } from '../../src/contracts/log';
import { isRunTerminalState } from '../../src/contracts/run';
import { handlers } from '../../src/mocks/handlers';
import { SEED_LOG_MARKER } from '../../src/mocks/runFixtures';
import { getMockLogTicketRecords } from '../../src/mocks/runSocket';
import { getLogWindow, getRun, subscribeMockRunEvents } from '../../src/mocks/runState';
import { ALICE_SEED_PROJECT_ID, BOB_SEED_PROJECT_ID, resetMockState } from '../../src/mocks/state';

const files = [
  { name: 'sample.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/AI//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AE//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAgE/AE//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/Al//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/IT//2Q==', 'base64') },
  { name: 'sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Contents 4 0 R >> endobj\n4 0 obj << /Length 0 >> stream\n\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'ascii') },
  { name: 'sample.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: undefined },
  { name: 'sample.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: undefined },
].map((file) => ({ ...file, buffer: file.buffer ?? Buffer.from(`Opaque team mock test bytes for ${file.name}\0\xff`, 'latin1') }));
const sharedFile = {
  name: 'shared-guide.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'ascii'),
};

function mockRequests() {
  const consumedTickets = new Set<string>();
  const unexpected: string[] = [];
  const deferred = new Map<string, Promise<void>>();
  return {
    unexpected,
    pause(path: string) {
      let resume!: () => void;
      const pending = new Promise<void>(resolve => { resume = resolve; });
      deferred.set(path, pending);
      return () => {
        deferred.delete(path);
        resume();
      };
    },
    async install(context: BrowserContext) {
      // Both contexts resolve handlers in the same worker process. Their browser sessions stay isolated.
      await context.route((url) => url.pathname.startsWith('/api/v1/'), async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const pending = deferred.get(url.pathname);
        if (pending) {
          deferred.delete(url.pathname);
          await pending;
        }
        const body = request.postDataBuffer();
        const response = await getResponse(handlers, new Request(url, {
          method: request.method(),
          headers: await request.allHeaders(),
          body: body && new Uint8Array(body),
        }), { baseUrl: url.origin });
        if (!response) {
          unexpected.push(`${request.method()} ${url.pathname}`);
          await route.fulfill({ status: 501 });
          return;
        }
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      await context.routeWebSocket(/\/api\/v1\/ws\//, (socket) => {
        const url = new URL(socket.url());
        const ticket = getMockLogTicketRecords().find((item) => item.ticket === url.searchParams.get('ticket'));
        if (url.pathname !== '/api/v1/ws/run-logs' || !ticket || consumedTickets.has(ticket.ticket)) {
          void socket.close({ code: 4403 });
          return;
        }
        consumedTickets.add(ticket.ticket);
        const send = (frame: LogServerFrame) => socket.send(JSON.stringify(frame));
        let unsubscribe: (() => void) | undefined;
        socket.onClose(() => unsubscribe?.());
        socket.onMessage((message) => {
          const { lastSeq } = parseLogClientFrame(JSON.parse(String(message)));
          const run = getRun(ticket.projectId, ticket.runId);
          const window = getLogWindow(ticket.projectId, ticket.runId);
          if (!run || !window) {
            void socket.close({ code: 4403 });
            return;
          }
          send({ type: 'log.replay', chunks: window.chunks.filter((chunk) => lastSeq === null || chunk.seq > lastSeq), window: window.window });
          send({ type: 'run.state', run });
          if (isRunTerminalState(run.state)) {
            send({ type: 'log.complete', lastSeq: run.lastLogSeq });
            return;
          }
          unsubscribe?.();
          unsubscribe = subscribeMockRunEvents((event) => {
            if (event.projectId !== ticket.projectId) return;
            if (event.type === 'stream.heartbeat') {
              if (event.runId === ticket.runId) send({ type: event.type, serverTime: event.serverTime });
              return;
            }
            if (event.run.id !== ticket.runId) return;
            if (event.type === 'log.append') send({ type: event.type, chunk: event.chunk, window: event.window });
            else if (event.type === 'run.state') send({ type: event.type, run: event.run });
            else send({ type: event.type, lastSeq: event.lastSeq });
          });
        });
      });
    },
  };
}

function apiResponse(page: Page, method: string, path: string) {
  return page.waitForResponse((response) => response.request().method() === method && new URL(response.url()).pathname === path);
}

async function signIn(page: Page, username: 'alice' | 'bob') {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill('demo-pass');
  const login = apiResponse(page, 'POST', '/api/v1/auth/login');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const response = await login;
  expect(response.status()).toBe(200);
  await expect(page).toHaveURL(/\/projects$/);
  return (await response.json() as { accessToken: string }).accessToken;
}

function apiStatus(page: Page, token: string, path: string, method = 'GET') {
  return page.evaluate(async ({ token, path, method }) => {
    const response = await fetch(path, { method, headers: { Authorization: `Bearer ${token}` } });
    return response.status;
  }, { token, path, method });
}

async function createTeamProject(page: Page, taskApi: string, name: string) {
  const form = page.getByRole('region', { name: '创建我的团队项目', exact: true });
  await expect(form.getByLabel('Template', { exact: true })).toHaveValue('python-console');
  await expect(form.getByLabel('Template', { exact: true })).toBeDisabled();
  await expect(form.getByText('由队长指定，不可修改')).toBeVisible();
  await form.getByLabel('Project name', { exact: true }).fill(name);
  const creation = apiResponse(page, 'POST', `${taskApi}/projects`);
  await form.getByRole('button', { name: 'Create project', exact: true }).click();
  const response = await creation;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({ name, templateId: 'python-console' });
  return (await response.json() as { id: string }).id;
}

async function expectMaterialPreview(page: Page, file: (typeof files)[number], closeWithEscape = false) {
  await page.getByRole('button', { name: `预览 ${file.name}`, exact: true }).click();
  const preview = page.getByRole('dialog', { name: `预览 ${file.name}`, exact: true });
  await expect(preview).toBeVisible();

  if (file.name.endsWith('.jpg')) {
    const image = preview.getByRole('img', { name: file.name, exact: true });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(preview.getByText('100%', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: '放大图片', exact: true }).click();
    await expect(preview.getByText('125%', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: '重置缩放', exact: true }).click();
    await expect(preview.getByText('100%', { exact: true })).toBeVisible();
  } else if (file.name.endsWith('.pdf')) {
    const region = preview.getByRole('region', { name: `PDF 预览：${file.name}`, exact: true });
    await expect(region).toBeVisible();
    await expect(preview.locator('iframe')).toHaveCount(0);
    await expect(region.getByText('第 1 / 1 页', { exact: true })).toBeVisible();
    const canvas = region.locator('canvas').first();
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute('data-rendered', 'true');
    const bounds = await canvas.boundingBox();
    expect(bounds?.width ?? 0).toBeGreaterThan(0);
    expect(bounds?.height ?? 0).toBeGreaterThan(0);
    await preview.getByRole('button', { name: '放大 PDF', exact: true }).click();
    await expect(preview.getByText('125%', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: '重置缩放', exact: true }).click();
    await expect(preview.getByText('100%', { exact: true })).toBeVisible();
    await expect(preview.getByRole('button', { name: '下载资料', exact: true })).toBeVisible();
  } else if (file.name.endsWith('.docx')) {
    await expect(preview.locator('p.whitespace-pre-wrap')).toHaveCount(1);
    await expect(preview.getByRole('table')).toHaveCount(1);
    await expect(preview.getByText('部分内容未显示', { exact: true })).toBeVisible();
  } else {
    const tabs = preview.getByRole('tablist', { name: '工作表', exact: true }).getByRole('tab');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(preview.getByRole('tabpanel').getByRole('table')).toBeVisible();
    await expect(preview.getByRole('status').filter({ hasText: '截断' })).toBeVisible();
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'false');
    await expect(preview.getByRole('tabpanel').getByRole('table')).toBeVisible();
  }

  if (closeWithEscape) {
    await preview.press('Escape');
    await expect(preview).toHaveCount(0);
  } else {
    await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
    await expect(preview).toHaveCount(0);
  }
}

test('team lifecycle in two Chromium sessions (Mock API and WebSocket)', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'team-management-mock-chromium', 'Run with playwright.team-management.config.ts');
  resetMockState();
  const mock = mockRequests();
  const contextOptions = { baseURL, serviceWorkers: 'block' as const, reducedMotion: 'reduce' as const, viewport: { width: 1440, height: 980 } };
  const captainContext = await browser.newContext(contextOptions);
  const memberContext = await browser.newContext(contextOptions);
  try {
    await Promise.all([mock.install(captainContext), mock.install(memberContext)]);
    const captain = await captainContext.newPage();
    const member = await memberContext.newPage();
    const teamName = 'Chromium mock team';
    const taskTitle = 'Mock Python task';
    const taskDescription = 'Run the team Python program.';

    const captainToken = await test.step('Captain creates a team and invites the member by username', async () => {
      const token = await signIn(captain, 'alice');
      await expect(captain.getByRole('article', { name: 'Alice Notebook' })).toBeVisible();
      await captain.getByRole('link', { name: '我的团队', exact: true }).click();
      await captain.getByRole('button', { name: '创建团队', exact: true }).click();
      const dialog = captain.getByRole('dialog', { name: '创建团队' });
      await dialog.getByLabel('团队名称').fill(teamName);
      await dialog.getByLabel('团队简介').fill('Browser-only fixture');
      await dialog.getByRole('button', { name: '创建', exact: true }).click();
      await captain.getByRole('link', { name: teamName, exact: true }).click();
      await captain.getByLabel('用户名或邮箱').fill('bob');
      await captain.getByRole('button', { name: '发送邀请', exact: true }).click();
      await expect(captain.getByText('邀请已发送。')).toBeVisible();
      return token;
    });
    const teamPagePath = new URL(captain.url()).pathname;
    const teamApi = `/api/v1${teamPagePath}`;

    const memberToken = await test.step('Member accepts from the invitation badge and keeps the personal project', async () => {
      const token = await signIn(member, 'bob');
      await expect(member.getByRole('article', { name: 'Bob Lab' })).toBeVisible();
      await member.getByRole('link', { name: '待处理团队邀请 1', exact: true }).click();
      await member.getByRole('button', { name: '接受', exact: true }).click();
      await expect(member.getByRole('link', { name: '待处理团队邀请 1', exact: true })).toHaveCount(0);
      await expect(member.getByRole('link', { name: teamName, exact: true })).toBeVisible();
      expect(await apiStatus(member, token, `/api/v1/projects/${BOB_SEED_PROJECT_ID}`)).toBe(200);
      return token;
    });

    const { taskId, materialIds, sharedMaterialId } = await test.step('Captain publishes a Python task and uploads all four file types', async () => {
      await captain.getByRole('button', { name: '发布任务', exact: true }).click();
      await captain.getByLabel('任务标题').fill(taskTitle);
      await captain.getByLabel('任务描述').fill(taskDescription);
      await captain.getByLabel('项目模板').selectOption('python-console');
      const creation = apiResponse(captain, 'POST', `${teamApi}/tasks`);
      await captain.getByRole('button', { name: '发布', exact: true }).click();
      const response = await creation;
      expect(response.status()).toBe(201);
      const { id: taskId } = await response.json() as { id: string };
      await captain.getByLabel('关联任务').selectOption(taskId);
      const materialIds: string[] = [];
      for (const file of files) {
        await captain.getByLabel('选择资料文件').setInputFiles(file);
        const upload = apiResponse(captain, 'POST', `${teamApi}/materials`);
        await captain.getByRole('button', { name: '上传资料', exact: true }).click();
        const uploaded = await upload;
        expect(uploaded.status()).toBe(201);
        expect(uploaded.request().headers()['content-type']).toMatch(/^multipart\/form-data;\s*boundary=/);
        const material = await uploaded.json() as { id: string };
        expect(material).toMatchObject({
          teamTaskId: taskId,
          filename: file.name,
          sha256: createHash('sha256').update(file.buffer).digest('hex'),
          sizeBytes: file.buffer.length,
        });
        materialIds.push(material.id);
        await expect(captain.getByRole('button', { name: `下载 ${file.name}`, exact: true })).toBeVisible();
      }
      await captain.getByLabel('关联任务').selectOption('');
      await captain.getByLabel('选择资料文件').setInputFiles(sharedFile);
      const sharedUpload = apiResponse(captain, 'POST', `${teamApi}/materials`);
      await captain.getByRole('button', { name: '上传资料', exact: true }).click();
      const sharedResponse = await sharedUpload;
      expect(sharedResponse.status()).toBe(201);
      const sharedMaterial = await sharedResponse.json() as { id: string; teamTaskId: string | null; filename: string };
      expect(sharedMaterial).toMatchObject({ teamTaskId: null, filename: sharedFile.name });
      const sharedMaterialId = sharedMaterial.id;
      for (const file of files) await expectMaterialPreview(captain, file);
      return { taskId, materialIds, sharedMaterialId };
    });
    const taskApi = `${teamApi}/tasks/${taskId}`;

    const memberProjectId = await test.step('Member downloads exact bytes and runs the locked-template project', async () => {
      await member.getByRole('link', { name: teamName, exact: true }).click();
      await member.getByRole('link', { name: taskTitle, exact: true }).click();
      const materialRegion = member.getByRole('region', { name: '关联资料', exact: true });
      for (const file of files) {
        await expectMaterialPreview(member, file);
        const downloadEvent = member.waitForEvent('download');
        await materialRegion.getByRole('button', { name: `下载 ${file.name}`, exact: true }).click();
        const download = await downloadEvent;
        expect(download.suggestedFilename()).toBe(file.name);
        expect(await readFile(await download.path())).toEqual(file.buffer);
      }
      const id = await createTeamProject(member, taskApi, 'Member Python project');
      await member.getByRole('link', { name: '打开我的团队项目', exact: true }).click();
      await expect(member).toHaveURL(new RegExp(`/projects/${id}$`));
      await member.getByRole('tab', { name: 'AI', exact: true }).click();
      const teamMaterialPicker = member.getByLabel('从团队资料添加');
      await expect(teamMaterialPicker).toBeEnabled();
      await expect(teamMaterialPicker.getByRole('option', { name: sharedFile.name, exact: true })).toBeAttached();
      await expect(teamMaterialPicker.getByRole('option', { name: 'sample.docx', exact: true })).toBeAttached();
      const importPath = `/api/v1/projects/${id}/assistant/attachments/from-team-material`;
      const importAttachment = member.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname === importPath, { timeout: 15_000 });
      await teamMaterialPicker.selectOption(sharedMaterialId);
      const importedAttachment = await importAttachment;
      const importedAttachmentBody = await importedAttachment.json();
      expect(importedAttachment.status(), JSON.stringify(importedAttachmentBody)).toBe(201);
      expect(importedAttachmentBody).toMatchObject({ name: sharedFile.name });
      const removeShared = member.getByRole('button', { name: `移除附件 ${sharedFile.name}`, exact: true });
      await expect(removeShared).toBeVisible();

      await test.step('Member completes a Studio task and keeps the learning and team-material actions available', async () => {
        await member.getByRole('button', { name: '任务', exact: true }).click();
        await expect(member.getByLabel('变更应用方式', { exact: true })).toHaveValue('REVIEW');
        const composer = member.getByLabel('消息输入', { exact: true });
        const send = member.getByRole('button', { name: '发送消息', exact: true });
        await composer.fill('检查团队项目并补充验证');
        const submissions: string[] = [];
        const turnsPath = /\/assistant\/conversations\/[^/]+\/turns$/;
        const recordSubmission = (request: BrowserRequest) => {
          const path = new URL(request.url()).pathname;
          if (request.method() === 'POST' && (turnsPath.test(path) || path.endsWith('/runs'))) submissions.push(path);
        };
        member.on('request', recordSubmission);
        const taskResponse = member.waitForResponse(response => response.request().method() === 'POST'
          && turnsPath.test(new URL(response.url()).pathname));
        await send.click();
        const response = await taskResponse;
        expect(response.ok()).toBe(true);
        expect(response.request().postDataJSON()).toMatchObject({
          mode: 'TASK', applyPolicy: 'REVIEW', attachmentIds: [importedAttachmentBody.id],
        });
        const task = await response.json() as { id: string; conversationId: string };
        const article = member.locator(`[data-turn-id="${task.id}"]`);
        const outcome = article.getByRole('region', { name: '任务成果' });
        await expect(outcome).toContainText(taskTitle);
        await expect(article.getByRole('button', { name: '运行项目', exact: true })).toHaveCount(0);
        await article.getByRole('button', { name: '接受文件 README.md', exact: true }).click();
        const applyResponse = apiResponse(member, 'POST', `/api/v1/projects/${id}/assistant/turns/${task.id}/apply`);
        await article.getByRole('button', { name: '确认修改', exact: true }).click();
        expect((await applyResponse).status()).toBe(200);
        await expect(article.getByRole('button', { name: '运行项目', exact: true })).toBeEnabled();
        await expect(outcome).toContainText(taskTitle);
        await outcome.getByRole('button', { name: '理解自测', exact: true }).click();
        await expect(article.getByRole('region', { name: '理解自测' })).toBeVisible();
        await composer.fill('待发送的补充说明');
        await expect(send).toBeEnabled();
        // Sending a task clears its attachments. Add a fresh one to the next draft.
        await teamMaterialPicker.selectOption(sharedMaterialId);
        await expect(removeShared).toBeEnabled();
        const resumeImport = mock.pause(importPath);
        const importedDoc = apiResponse(member, 'POST', importPath);
        try {
          await teamMaterialPicker.selectOption({ label: 'sample.docx' });
          await expect(teamMaterialPicker).toBeDisabled();
          await expect(removeShared).toBeDisabled();
          await expect(send).toBeDisabled();
          await composer.press('Enter');
        } finally {
          resumeImport();
        }
        expect((await importedDoc).status()).toBe(201);
        await expect(member.getByRole('button', { name: '移除附件 sample.docx', exact: true })).toBeVisible();
        await expect(teamMaterialPicker).toBeEnabled();
        await expect(removeShared).toBeEnabled();
        await expect(send).toBeEnabled();
        await expect(composer).toHaveValue('待发送的补充说明');
        member.off('request', recordSubmission);
        expect(submissions).toEqual([`/api/v1/projects/${id}/assistant/conversations/${task.conversationId}/turns`]);
      });

      const personalWorkbench = await memberContext.newPage();
      await signIn(personalWorkbench, 'bob');
      const personalProject = personalWorkbench.getByRole('article', { name: 'Bob Lab' });
      await expect(personalProject).toBeVisible();
      await personalProject.getByRole('link', { name: '进入工作台', exact: true }).click({ timeout: 10_000 });
      await expect(personalWorkbench).toHaveURL(new RegExp(`/projects/${BOB_SEED_PROJECT_ID}$`));
      await personalWorkbench.getByRole('tab', { name: 'AI', exact: true }).click();
      await expect(personalWorkbench.getByLabel('从团队资料添加')).toHaveCount(0);
      await personalWorkbench.close();

      await member.getByRole('button', { name: '任务要求与团队资料' }).click();
      const drawer = member.getByRole('dialog', { name: '任务要求与团队资料' });
      await expect(drawer.getByText(taskDescription, { exact: true })).toBeVisible();
      await expect(drawer.getByRole('button', { name: '下载 sample.pdf', exact: true })).toBeVisible();
      const drawerMaterialRegion = drawer.getByRole('region', { name: '关联团队资料', exact: true });
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]!;
        await drawerMaterialRegion.getByRole('button', { name: `预览 ${file.name}`, exact: true }).click();
        const preview = member.getByRole('dialog', { name: `预览 ${file.name}`, exact: true });
        await expect(preview).toBeVisible();
        if (file.name.endsWith('.docx') || file.name.endsWith('.xlsx')) {
          await expect(preview.getByRole('status').filter({ hasText: /显示|截断/ })).toBeVisible();
        } else if (file.name.endsWith('.jpg')) {
          await expect.poll(() => preview.getByRole('img', { name: file.name }).evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
        } else {
          const region = preview.getByRole('region', { name: `PDF 预览：${file.name}`, exact: true });
          await expect(region).toBeVisible();
          await expect(preview.locator('iframe')).toHaveCount(0);
          const canvas = region.locator('canvas').first();
          await expect(canvas).toHaveAttribute('data-rendered', 'true');
          await expect(preview.getByRole('button', { name: '下载资料', exact: true })).toBeVisible();
        }
        if (index === files.length - 1) {
          await preview.press('Escape');
          await expect(preview).toHaveCount(0);
          await expect(drawer).toBeVisible();
        } else {
          await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
          await expect(preview).toHaveCount(0);
          await expect(drawer).toBeVisible();
        }
      }
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await member.getByRole('tab', { name: '运行记录', exact: true }).click();
      const runStarted = apiResponse(member, 'POST', `/api/v1/projects/${id}/runs`);
      await member.getByRole('button', { name: '启动运行', exact: true }).click();
      expect((await runStarted).status()).toBe(202);
      await expect(member.getByRole('region', { name: '运行日志' })).toContainText(SEED_LOG_MARKER);
      return id;
    });

    const captainProjectId = await test.step('Captain creates a separate project and reads the member run', async () => {
      await captain.getByRole('link', { name: taskTitle, exact: true }).click();
      const id = await createTeamProject(captain, taskApi, 'Captain Python project');
      expect(id).not.toBe(memberProjectId);
      await captain.getByRole('link', { name: '查看 bob 的运行情况', exact: true }).click();
      await expect(captain).toHaveURL(new RegExp(`/projects/${memberProjectId}/status$`));
      await expect(captain.getByText('Member Python project', { exact: true })).toBeVisible();
      await expect(captain.getByText(/就绪/).first()).toBeVisible();
      await expect(captain.getByRole('list', { name: '最近运行' }).getByRole('button')).toHaveCount(1);
      await expect(captain.getByRole('region', { name: '运行日志' })).toContainText(SEED_LOG_MARKER);
      await expect(captain.locator('.monaco-editor, .xterm')).toHaveCount(0);
      await expect(captain.getByRole('button', { name: /保存|启动运行|停止运行|删除|安装|分享|AI/ })).toHaveCount(0);
      expect(await apiStatus(captain, captainToken, `${taskApi}/projects/${BOB_SEED_PROJECT_ID}`)).toBe(404);
      expect(await apiStatus(member, memberToken, `${taskApi}/projects/${memberProjectId}`)).toBe(404);
      return id;
    });

    await test.step('Disbandment requires the exact name and clears only team data', async () => {
      await captain.getByRole('link', { name: '我的团队', exact: true }).click();
      await captain.getByRole('link', { name: teamName, exact: true }).click();
      await captain.getByRole('button', { name: '解散团队', exact: true }).click();
      const dialog = captain.getByRole('dialog', { name: '解散团队' });
      const confirm = dialog.getByRole('button', { name: '确认解散', exact: true });
      await dialog.getByLabel('确认团队名称').fill(teamName.toUpperCase());
      await expect(confirm).toBeDisabled();
      await dialog.getByLabel('确认团队名称').fill(teamName);
      const disband = apiResponse(captain, 'POST', `${teamApi}/disband`);
      await confirm.click();
      const response = await disband;
      expect(response.status()).toBe(202);
      expect(await response.json()).toMatchObject({ state: 'DISBANDING', remainingProjects: 2, remainingMaterials: files.length + 1 });
      await expect(captain.getByRole('heading', { name: '正在解散团队' })).toBeVisible();
      await expect(captain).toHaveURL(/\/teams$/);
      await expect(captain.getByRole('link', { name: teamName, exact: true })).toHaveCount(0);
      expect(await apiStatus(captain, captainToken, teamApi)).toBe(404);
      expect(await apiStatus(captain, captainToken, taskApi)).toBe(404);
      for (const materialId of materialIds) {
        expect(await apiStatus(member, memberToken, `${teamApi}/materials/${materialId}/download`)).toBe(404);
      }
      for (const [page, token, personalId, teamProjectId, personalName, projectLink] of [
        [captain, captainToken, ALICE_SEED_PROJECT_ID, captainProjectId, 'Alice Notebook', '我的项目'],
        [member, memberToken, BOB_SEED_PROJECT_ID, memberProjectId, 'Bob Lab', '返回项目列表'],
      ] as const) {
        expect(await apiStatus(page, token, `/api/v1/projects/${teamProjectId}`)).toBe(403);
        expect(await apiStatus(page, token, `/api/v1/projects/${personalId}`)).toBe(200);
        await page.getByRole('link', { name: projectLink, exact: true }).click();
        await expect(page.getByRole('article', { name: personalName, exact: true })).toBeVisible();
        await page.getByRole('button', { name: '团队项目', exact: true }).click();
        await expect(page.getByRole('heading', { name: '还没有团队项目', exact: true })).toBeVisible();
      }
    });
    expect(mock.unexpected).toEqual([]);
  } finally {
    await Promise.all([captainContext.close(), memberContext.close()]);
    resetMockState();
  }
});
