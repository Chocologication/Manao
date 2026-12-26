import { test, expect, type Page } from '@playwright/test';
import type { Turn } from '../../src/features/ai/studio/types';

async function enter(page: Page) {
  await page.goto('/projects/prj-alice-notebook');
  await expect(page.getByRole('main')).toHaveAttribute('data-entry-phase', 'ready');
  await page.getByLabel('Username', { exact: true }).fill('alice'); await page.getByLabel('Password', { exact: true }).fill('demo-pass');
  const login = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click(); const token = (await (await login).json() as { accessToken: string }).accessToken;
  await expect(page).toHaveURL(/\/projects\/prj-alice-notebook$/);
  await page.getByRole('tab', { name: 'AI', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Manao AI 对话' })).toBeVisible();
  await expect(page.getByLabel('选择模型')).toHaveValue('c91f47f0-173b-4c54-b7a7-c93b6a4339cc');
  return token;
}
async function send(page: Page, text: string): Promise<Turn> {
  await page.getByLabel('消息输入', { exact: true }).fill(text);
  const response = page.waitForResponse(r => r.url().includes('/assistant/conversations/') && r.url().endsWith('/turns') && r.request().method() === 'POST');
  await expect(page.getByRole('button', { name: '发送消息', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '发送消息', exact: true }).click();
  const result = await response; expect(result.ok()).toBeTruthy(); return result.json() as Promise<Turn>;
}
for (const nativeUuid of [true, false]) {
  test(`Studio identities work with randomUUID ${nativeUuid ? 'available' : 'unavailable (HTTP)'}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    if (!nativeUuid) await page.addInitScript(() => {
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    });
    await enter(page);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    await page.getByRole('button', { name: '模型设置', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    await dialog.getByRole('button', { name: '添加模型', exact: true }).click();
    await dialog.getByLabel('显示名称', { exact: true }).fill('UUID regression model');
    await dialog.getByLabel('API 密钥', { exact: true }).fill('test-only-not-a-real-key');
    const saved = page.waitForResponse(r => r.url().endsWith('/assistant/models') && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: '保存配置' }).click();
    expect((await saved).request().postDataJSON().id).toMatch(uuid);
    await expect(dialog).not.toBeVisible();

    // The first message creates its conversation implicitly.
    const chat = await send(page, '帮我了解项目结构');
    expect(chat.id).toMatch(uuid);
    expect(chat.conversationId).toMatch(uuid);
    await expect(page.locator(`[data-turn-id="${chat.id}"]`).getByRole('heading', { name: '项目概览' })).toBeVisible();
    await expect(page.locator(`[data-turn-id="${chat.id}"]`).locator('.studio-assistant-meta').getByText('已完成', { exact: true })).toBeVisible();

    const created = page.waitForResponse(r => /\/assistant\/conversations\/[^/]+$/.test(r.url()) && r.request().method() === 'POST');
    await page.getByRole('region', { name: 'Manao AI 对话' }).getByRole('button', { name: '新建会话', exact: true }).click();
    const conversation = await (await created).json() as { id: string };
    expect(conversation.id).toMatch(uuid);
    expect(conversation.id).not.toBe(chat.conversationId);
    await expect(page.locator('.studio-turn')).toHaveCount(0);
    await page.getByRole('button', { name: '任务', exact: true }).click();
    const task = await send(page, '更新项目说明并运行测试');
    expect(task.id).toMatch(uuid);
    expect(task.conversationId).toBe(conversation.id);
    const article = page.locator(`[data-turn-id="${task.id}"]`);
    await article.getByRole('button', { name: '接受文件 README.md', exact: true }).click();
    await expect(article.getByRole('button', { name: '确认修改', exact: true })).toBeVisible();
    const applied = page.waitForResponse(r => r.url().endsWith(`/turns/${task.id}/apply`) && r.request().method() === 'POST');
    await article.getByRole('button', { name: '确认修改', exact: true }).click();
    const response = await applied;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON().requestId).toMatch(uuid);
    const outcome = article.getByRole('region', { name: '任务成果' });
    await expect(outcome.locator('.studio-outcome-plain')).toContainText('4 项测试通过');
    const details = article.locator('.studio-outcome-details');
    await expect(details).not.toHaveAttribute('open', '');
    await details.locator(':scope > summary').focus();
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    await expect(details.locator('.studio-original-reply')).toBeVisible();
    await expect(details.getByRole('region', { name: '代码审阅' })).toBeVisible();
    await expect(details.locator('.studio-validation').filter({ hasText: '应用后验证' })).toBeVisible();
    await expect(details.locator('.studio-progress')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

for (const [status, expected] of [
  ['FAILED', '未通过'], ['UNKNOWN', '验证证据不完整'], ['SKIPPED', '全部测试跳过'], ['NO_TESTS', '未发现测试'],
] as const) {
  test(`Python ${status} never displays a passing validation when the process exits zero`, async ({ page }, info) => {
    await enter(page);
    // Substitute only the build evidence; exercise the actual workspace, task and renderer.
    await page.evaluate(verificationStatus => {
      const fetch = window.fetch.bind(window);
      window.fetch = async (...args: Parameters<typeof window.fetch>) => {
        const input = args[0];
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (/\/agent-tasks\/[^/]+\/tools\/[^/]+-build$/.test(url.pathname)) {
          return Response.json({ toolCallId: url.pathname.split('/').at(-1), toolName: 'build', data: {
            goal: 'test', language: 'python', checkKind: 'pytest', verificationStatus,
            exitCode: 0, cleanupConfirmed: true, sourceRevision: '7', filesChecked: null, errors: [],
            testSummary: verificationStatus === 'UNKNOWN' ? null : {
              tests: verificationStatus === 'NO_TESTS' ? 0 : 3, failures: verificationStatus === 'FAILED' ? 1 : 0,
              errors: 0, skipped: verificationStatus === 'SKIPPED' ? 3 : 0, reportComplete: true,
            }, output: '[Controlled browser fixture] Python verification evidence',
          } });
        }
        return fetch(...args);
      };
    }, status);
    await page.getByRole('button', { name: '任务', exact: true }).click();
    const turn = await send(page, '检查 Python 验证结果');
    const article = page.locator(`[data-turn-id="${turn.id}"]`);
    await article.locator('.studio-outcome-details > summary').click();
    const validation = article.locator('.studio-validation').filter({ hasText: '应用前验证' }).first();
    await expect(validation).toBeVisible();
    await expect(validation.locator('summary > span')).toHaveText(expected);
    await expect(validation).not.toHaveClass(/is-pass/);
    if (status === 'FAILED') {
      await validation.locator('summary').click();
      await expect(validation.getByText('测试：3 · 失败：1 · 错误：0 · 跳过：0')).toBeVisible();
      await page.screenshot({ path: info.outputPath('python-failed-validation.png'), fullPage: true });
    }
  });
}

test('chat streams incrementally, keeps draft through both layouts and renders markdown', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message)); await enter(page);
  await page.getByLabel('消息输入').fill('切换布局时保留的草稿');
  await page.getByRole('button', { name: '切换到右侧面板' }).click();
  await expect(page.getByLabel('消息输入')).toHaveValue('切换布局时保留的草稿');
  await expect(page.getByRole('tabpanel', { name: '代码编辑器' })).toBeVisible();
  await expect(page.getByRole('separator', { name: '调整 AI 面板宽度' })).toBeVisible();
  await page.getByRole('separator', { name: '调整 AI 面板宽度' }).focus(); await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: '切换到主区域' }).click();
  await expect(page.getByLabel('消息输入')).toHaveValue('切换布局时保留的草稿');
  const turn = await send(page, '帮我了解项目结构'); const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await expect(article.getByText('正在处理', { exact: true })).toBeVisible();
  await expect(article.locator('.studio-markdown')).toContainText('我会结合当前项目');
  await expect(article.locator('.studio-assistant-meta').getByText('已完成', { exact: true })).toBeVisible();
  await expect(article.getByRole('heading', { name: '项目概览' })).toBeVisible();
  await expect(article.getByRole('button', { name: '复制代码' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('studio-main.png'), fullPage: true });
  await page.getByRole('button', { name: '切换到右侧面板' }).click();
  await expect(article).toBeVisible(); await page.screenshot({ path: info.outputPath('studio-side.png'), fullPage: true });
  expect(errors).toEqual([]);
});
test('review accepts and rejects separate hunks in one file and verifies accepted source', async ({ page }) => {
  const token = await enter(page); await page.getByRole('button', { name: '任务', exact: true }).click();
  await expect(page.getByLabel('变更应用方式')).toHaveValue('REVIEW');
  const turn = await send(page, '更新项目说明并运行测试'); const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await expect(article.getByRole('region', { name: '代码审阅' })).toBeVisible();
  await expect(article.locator('.studio-assistant-meta')).toHaveText('Manao');
  await expect(article.getByRole('region', { name: '任务成果' }).locator('.studio-outcome-plain')).toHaveText('README.md 的修改方案已准备好，文件还没改动。');
  const original = await page.evaluate(async token => (await (await fetch('/api/v1/projects/prj-alice-notebook/files/content?path=README.md', { headers: { Authorization: `Bearer ${token}` } })).json()) as { content: string }, token);
  expect(original.content).not.toContain('# Manao 项目说明');
  await expect(article.getByLabel('代码块 1 diff')).toBeHidden();
  await expect(article.getByRole('button', { name: '接受代码块 1', exact: true })).toHaveCount(0);
  await article.getByRole('button', { name: '查看 README.md 的修改', exact: true }).click();
  await expect(article.getByLabel('代码块 1 diff')).toBeVisible();
  await expect(article.getByRole('button', { name: '接受代码块 1', exact: true })).toHaveCount(0);
  await article.getByRole('button', { name: '按代码块审阅', exact: true }).click();
  // Diff lines must stack vertically; inline spans inside pre used to hide additions offscreen.
  const firstHunk = article.locator('.studio-hunk').first();
  const removed = await firstHunk.locator('.studio-diff-remove').boundingBox();
  const added = await firstHunk.locator('.studio-diff-add').boundingBox();
  expect(removed).not.toBeNull(); expect(added).not.toBeNull();
  expect(added!.y).toBeGreaterThanOrEqual(removed!.y + removed!.height - 1);
  expect(Math.abs(added!.x - removed!.x)).toBeLessThan(1);
  // Capture application selection at the HTTP boundary, including stable UUID/revision.
  await article.getByRole('button', { name: '接受代码块 1', exact: true }).click();
  await article.getByRole('button', { name: '拒绝代码块 2', exact: true }).click();
  const applied = page.waitForResponse(r => r.url().endsWith(`/turns/${turn.id}/apply`) && r.request().method() === 'POST');
  await expect(article.locator('.studio-file-name')).toContainText('部分接受');
  await expect(article.getByRole('button', { name: '确认修改', exact: true })).toBeVisible();
  await article.getByRole('button', { name: '确认修改', exact: true }).click();
  const response = await applied; expect(response.ok()).toBeTruthy(); expect(response.request().postDataJSON().hunkIds).toHaveLength(1);
  expect(response.request().postDataJSON().expectedRevision).toBe(turn.expectedRevision);
  const outcome = article.getByRole('region', { name: '任务成果' });
  await expect(outcome.locator('.studio-outcome-plain')).toContainText('4 项测试通过');
  const details = article.locator('.studio-outcome-details');
  await expect(details.locator('.studio-original-reply')).toBeHidden();
  await details.locator(':scope > summary').click();
  await expect(details.getByRole('region', { name: '代码审阅' })).toBeVisible();
  await expect(details.locator('.studio-validation').filter({ hasText: '应用后验证' })).toBeVisible();
  await expect(details.locator('.studio-original-reply')).toBeVisible();
  const actual = await page.evaluate(async token => (await (await fetch('/api/v1/projects/prj-alice-notebook/files/content?path=README.md', { headers: { Authorization: `Bearer ${token}` } })).json()) as { content: string }, token);
  expect(actual.content).toContain('# Manao 项目说明'); expect(actual.content).not.toContain('运行 mvn test 检查项目。');
});

test('file review applies all file changes while diff stays collapsed in the side panel', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const token = await enter(page);
  await page.getByRole('button', { name: '任务', exact: true }).click();
  const turn = await send(page, '更新项目说明并运行测试');
  const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await expect(article.getByRole('region', { name: '代码审阅' })).toBeVisible();
  await expect(article.getByLabel('代码块 1 diff')).toBeHidden();
  await page.screenshot({ path: info.outputPath('studio-file-review.png'), fullPage: true });
  await page.getByRole('button', { name: '切换到右侧面板', exact: true }).click();
  const resizer = page.getByRole('separator', { name: '调整 AI 面板宽度', exact: true });
  // Verify the smallest supported panel width using its public keyboard control.
  for (let step = 0; step < 8; step++) await resizer.press('ArrowRight');
  await expect(resizer).toHaveAttribute('aria-valuenow', '360');
  await expect(article.getByRole('button', { name: '查看 README.md 的修改', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await article.getByRole('button', { name: '接受文件 README.md', exact: true }).click();
  await expect(article.getByRole('button', { name: '接受文件 README.md', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(article.locator('.studio-review-toolbar')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('studio-file-review-side.png'), fullPage: true });
  const applied = page.waitForResponse(r => r.url().endsWith(`/turns/${turn.id}/apply`) && r.request().method() === 'POST');
  await article.getByRole('button', { name: '确认修改', exact: true }).click();
  const response = await applied;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON().hunkIds).toHaveLength(2);
  expect(response.request().postDataJSON().expectedRevision).toBe(turn.expectedRevision);
  const outcome = article.getByRole('region', { name: '任务成果' });
  await expect(outcome.locator('.studio-outcome-plain')).toHaveText('已修改 README.md，4 项测试通过。');
  await expect(outcome.locator('.studio-outcome-plain')).toBeVisible();
  await expect(outcome.locator('.studio-original-reply')).toBeHidden();
  await expect(outcome.locator('.studio-validation').filter({ hasText: '应用后验证' })).toBeHidden();
  await expect(outcome.locator('.studio-validation').filter({ hasText: '应用前验证' })).toBeHidden();
  await expect(outcome.locator('.studio-progress')).toBeHidden();
  await expect(outcome.getByText('起始版本', { exact: false })).toBeHidden();
  await expect(outcome.getByLabel('成果单文本')).toBeHidden();
  expect(await outcome.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  const details = article.locator('.studio-outcome-details');
  await details.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');
  await expect(details.getByRole('region', { name: '代码审阅' })).toBeVisible();
  await expect(details.locator('.studio-validation').filter({ hasText: '应用后验证' })).toBeVisible();
  await expect(details.locator('.studio-original-reply')).toBeVisible();
  await expect(details.getByRole('button', { name: '复制成果单' })).toBeVisible();
  const validation = details.locator('.studio-validation').filter({ hasText: '应用后验证' });
  await validation.locator(':scope > summary').focus();
  await page.keyboard.press('Space');
  await expect(validation).toHaveAttribute('open', '');
  await expect(validation.getByText('demo.AppTest：4 项，失败 0，跳过 0')).toBeVisible();
  await page.screenshot({ path: info.outputPath('studio-readable-narrow-details.png'), fullPage: true });
  const actual = await page.evaluate(async token => (await (await fetch('/api/v1/projects/prj-alice-notebook/files/content?path=README.md', { headers: { Authorization: `Bearer ${token}` } })).json()) as { content: string }, token);
  expect(actual.content).toContain('# Manao 项目说明');
  expect(actual.content).toContain('运行 mvn test 检查项目。');
});

test('rejecting a file overrides earlier block choices and leaves its source unchanged', async ({ page }) => {
  const token = await enter(page);
  const source = () => page.evaluate(async token => (await (await fetch('/api/v1/projects/prj-alice-notebook/files/content?path=README.md', { headers: { Authorization: `Bearer ${token}` } })).json()) as { content: string }, token);
  const original = await source();
  await page.getByRole('button', { name: '任务', exact: true }).click();
  const turn = await send(page, '更新项目说明并运行测试');
  const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await expect(article.getByRole('region', { name: '代码审阅' })).toBeVisible();
  await article.getByRole('button', { name: '查看 README.md 的修改', exact: true }).click();
  await article.getByRole('button', { name: '按代码块审阅', exact: true }).click();
  await article.getByRole('button', { name: '接受代码块 1', exact: true }).click();
  await expect(article.locator('.studio-file-name')).toContainText('部分接受');
  await article.getByRole('button', { name: '拒绝文件 README.md', exact: true }).click();
  await expect(article.getByRole('button', { name: '接受代码块 1', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const applied = page.waitForResponse(r => r.url().endsWith(`/turns/${turn.id}/apply`) && r.request().method() === 'POST');
  await article.getByRole('button', { name: '确认拒绝修改', exact: true }).click();
  const response = await applied;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON().hunkIds).toEqual([]);
  await expect(article.getByRole('region', { name: '任务成果' }).locator('.studio-outcome-plain')).toHaveText('已拒绝修改，项目文件未改变。');
  await expect(article.getByRole('region', { name: '验收清单' })).toHaveCount(0);
  await expect(article.getByRole('button', { name: '运行项目' })).toHaveCount(0);
  expect((await source()).content).toBe(original.content);
});
test('stop retains partial content and does not resume after switching layouts', async ({ page }) => {
  await enter(page); const turn = await send(page, '[slow] 详细解释当前项目');
  const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await expect(article.locator('.studio-markdown')).toContainText('我会');
  await page.getByRole('button', { name: '停止生成', exact: true }).click();
  await expect(article.getByText('已停止', { exact: true })).toBeVisible();
  const content = await article.locator('.studio-markdown').innerText();
  await page.getByRole('button', { name: '切换到右侧面板' }).click();
  await expect(article.locator('.studio-markdown')).toHaveText(content);
});
test('model settings keep keys out of responses and attachment chips reach the turn', async ({ page }) => {
  await enter(page); await page.getByRole('button', { name: '模型设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  await dialog.getByRole('button', { name: '添加模型', exact: true }).click();
  await dialog.getByLabel('显示名称', { exact: true }).fill('本地测试模型'); await dialog.getByLabel('API 密钥', { exact: true }).fill('test-only-not-a-real-key');
  const saved = page.waitForResponse(r => r.url().endsWith('/assistant/models') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: '保存配置' }).click(); expect(await (await saved).text()).not.toContain('test-only-not-a-real-key');
  await expect(dialog).not.toBeVisible();
  await page.getByLabel('选择附件', { exact: true }).setInputFiles({ name: 'debug.log', mimeType: 'text/plain', buffer: Buffer.from('sample log line') });
  await expect(page.getByRole('button', { name: '移除附件 debug.log' })).toBeVisible();
  await page.getByRole('button', { name: '添加代码引用' }).click(); await page.getByLabel('引用内容').fill('const x = 1;'); await page.getByRole('button', { name: '添加引用', exact: true }).click();
  const turn = await send(page, '结合附件和代码分析'); expect(turn.attachmentIds).toHaveLength(1); expect(turn.references).toHaveLength(1);
  expect(turn.references[0]?.text).toBe('const x = 1;');
});

test('automatic application writes the project and continues chat in the same conversation', async ({ page }) => {
  const token = await enter(page);
  await page.getByRole('button', { name: '任务', exact: true }).click();
  await page.getByLabel('变更应用方式').selectOption('AUTO');
  const task = await send(page, '自动更新项目说明并运行验证');
  const taskArticle = page.locator(`[data-turn-id="${task.id}"]`);
  await expect(taskArticle.getByRole('region', { name: '任务成果' }).locator('.studio-outcome-plain')).toHaveText('已修改 README.md，4 项测试通过。');
  await expect(taskArticle.locator('.studio-original-reply')).toBeHidden();
  await taskArticle.locator('.studio-outcome-details > summary').click();
  await expect(taskArticle.getByRole('region', { name: '代码变更' })).toBeVisible();
  await expect(taskArticle.locator('.studio-assistant-meta')).toHaveText('Manao');
  const actual = await page.evaluate(async token => (await (await fetch('/api/v1/projects/prj-alice-notebook/files/content?path=README.md', { headers: { Authorization: `Bearer ${token}` } })).json()) as { content: string }, token);
  expect(actual.content).toContain('# Manao 项目说明');
  expect(actual.content).toContain('运行 mvn test 检查项目。');
  await page.getByRole('button', { name: '聊天', exact: true }).click();
  const chat = await send(page, '解释刚才的改动');
  expect(chat.id).not.toBe(task.id);
  expect(chat.conversationId).toBe(task.conversationId);
  await expect(page.locator(`[data-turn-id="${chat.id}"]`).getByRole('heading', { name: '项目概览' })).toBeVisible();
  await expect(page.locator('.studio-turn')).toHaveCount(2);
});

test('a student reviews the result, practises and prepares a repair without losing a draft', async ({ page }, info) => {
  await enter(page);
  await page.getByRole('button', { name: '任务', exact: true }).click();
  const turn = await send(page, '补充说明文档并检查测试结果');
  const article = page.locator(`[data-turn-id="${turn.id}"]`);
  const outcome = article.getByRole('region', { name: '任务成果' });
  const checklist = article.getByRole('region', { name: '验收清单' });
  await expect(checklist).toContainText('审阅 README.md 的修改方案');
  await expect(checklist.locator('.studio-acceptance-head')).toContainText('人工验收（可选）');
  await expect(checklist.locator('.studio-acceptance-panel')).not.toHaveAttribute('open', '');
  await expect(outcome).not.toHaveClass(/is-pass/);
  await article.getByRole('button', { name: '接受文件 README.md' }).click();
  await article.getByRole('button', { name: '确认修改', exact: true }).click();
  await expect(outcome).toHaveClass(/is-pass/);
  await checklist.locator('.studio-acceptance-head').click();
  await expect(checklist.locator('.studio-acceptance-panel')).toHaveAttribute('open', '');
  await outcome.getByRole('button', { name: '针对练习' }).click();
  await expect(outcome.getByLabel('练习要求文本')).toHaveValue(/补充说明文档[\s\S]*README\.md/);
  await outcome.getByRole('button', { name: '针对练习' }).click();
  await checklist.getByText('核对测试 demo.AppTest', { exact: true }).click();
  await expect(checklist.getByText('测试通过 · demo.AppTest · 4 项')).toBeVisible();
  const composer = page.getByLabel('消息输入', { exact: true });
  await composer.fill('保留这段补充说明');
  await checklist.getByRole('textbox', { name: /实际观察 核对测试/ }).fill('还缺少边界情况');
  await checklist.getByRole('button', { name: '需修复', exact: true }).click();
  await checklist.getByRole('button', { name: '继续修复此项' }).click();
  await expect(composer).toHaveValue(/^保留这段补充说明[\s\S]*demo\.AppTest[\s\S]*还缺少边界情况/);
  await expect(page.locator('.studio-turn')).toHaveCount(1);
  await expect(checklist.getByText(/本地记录空间不足/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('studio-acceptance.png') });
});

test('prior results expire when a later task changes the workspace', async ({ page }) => {
  await enter(page);
  await page.getByRole('button', { name: '任务', exact: true }).click();
  const initial = await send(page, '先审阅并验证说明文档');
  const first = page.locator('[data-turn-id="' + initial.id + '"]');
  await first.getByRole('button', { name: '接受文件 README.md' }).click();
  await first.getByRole('button', { name: '确认修改', exact: true }).click();
  const result = first.getByRole('region', { name: '任务成果' });
  const receipt = first.locator('.studio-validation').filter({ hasText: '应用后验证' });
  await expect(result).toHaveClass(/is-pass/);
  await expect(receipt).toHaveClass(/is-pass/);
  await first.locator('.studio-outcome-details > summary').click();
  const checklist = first.getByRole('region', { name: '验收清单' });
  await expect(checklist.locator('.studio-acceptance-head')).toContainText('人工验收（可选）');
  await checklist.locator('.studio-acceptance-head').click();
  await checklist.getByText('核对测试 demo.AppTest', { exact: true }).click();
  await checklist.getByRole('button', { name: '已符合', exact: true }).click();
  await expect(checklist).toContainText('1/2');

  await page.getByLabel('变更应用方式').selectOption('AUTO');
  const next = await send(page, '再更新一次项目说明并验证');
  const latest = page.locator('[data-turn-id="' + next.id + '"]');
  await expect(latest.getByRole('region', { name: '任务成果' })).toHaveClass(/is-pass/);
  await expect(result).toContainText('验证版本不匹配');
  await expect(receipt).toContainText('验证版本已过期');
  await expect(first.locator('.studio-validation.is-pass')).toHaveCount(0);
  await expect(result.locator('.studio-outcome-plain')).toContainText('验证版本已过期，当前结果无法确认。');
  await expect(checklist).toContainText('旧验收记录未沿用');
  await expect(checklist.locator('.studio-acceptance-head')).toContainText('人工验收（可选）');
  await expect(checklist).not.toContainText('0/2');
  await expect(checklist).not.toContainText('测试通过 · demo.AppTest');
});
