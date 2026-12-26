import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const project = 'prj-alice-web';

test('Edge Web demo reviews an element change, exports a replay bundle and rolls it back', async ({ page }, info) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  test.skip(info.project.name !== 'visual-workbench-edge', 'Requires the Web demo fixture in playwright.edge.config.ts');
  await page.goto(`/projects/${project}`);
  await expect(page.getByRole('main')).toHaveAttribute('data-entry-phase', 'ready');
  await page.getByLabel('Username', { exact: true }).fill('alice');
  await page.getByLabel('Password', { exact: true }).fill('demo-pass');
  const login = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/login'));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const token = (await (await login).json() as { accessToken: string }).accessToken;

  await page.getByRole('button', { name: '项目结构', exact: true }).click();
  const entry = page.locator('.project-structure-file').filter({ hasText: 'src/main.js' });
  await entry.getByRole('button', { name: '相对依赖 → src/app.js', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: '代码编辑器' })).toContainText('app.js');
  await page.getByRole('tab', { name: 'AI', exact: true }).click();
  await page.getByRole('button', { name: '点选网页中的元素', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '点选网页中的元素' });
  const preview = picker.frameLocator('iframe[title="独立来源的项目预览"]');
  await picker.getByRole('button', { name: '开始选取', exact: true }).click();
  await expect(preview.locator('#start')).toHaveCSS('background-color', 'rgb(49, 95, 174)');
  await expect(preview.locator('#start')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('blue-button.png') });
  await preview.locator('#start').click();
  await expect(page.getByLabel('消息输入', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('变更应用方式')).toBeDisabled();
  await expect(page.locator('.studio-picked-target')).toContainText('开始学习');
  await expect(page.locator('.studio-picked-target')).toContainText('src/index.html');
  await expect(page.getByLabel('变更应用方式')).toHaveValue('REVIEW');
  await page.screenshot({ path: info.outputPath('element-selected.png'), fullPage: true });

  const readHtml = () => page.evaluate(async ({ token, project }) => {
    const file = await fetch('/api/v1/projects/' + project + '/files/content?path=src/index.html',
      { headers: { Authorization: 'Bearer ' + token } });
    if (!file.ok) throw new Error('Cannot read the example HTML');
    return file.json() as Promise<{ content: string; workspaceRevision: string }>;
  }, { token, project });
  const original = await readHtml();
  expect(original.content).toContain('background:#315fae');

  const submitted = page.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname.endsWith('/turns'));
  await page.getByLabel('消息输入', { exact: true }).fill('把这个按钮改成绿色');
  await page.getByRole('button', { name: '发送消息', exact: true }).click();
  const submit = await submitted;
  expect(submit.ok()).toBe(true);
  const request = submit.request().postDataJSON() as {
    prompt: string; references: { kind: string; path: string }[]; applyPolicy: string; expectedRevision: string;
  };
  expect(request.prompt).toContain('选择器：button#start');
  expect(request.references).toContainEqual(expect.objectContaining({ kind: 'file', path: 'src/index.html' }));
  expect(request.applyPolicy).toBe('REVIEW');
  expect(request.expectedRevision).toBe(original.workspaceRevision);
  const turn = await submit.json() as { id: string };
  const article = page.locator(`[data-turn-id="${turn.id}"]`);
  await article.getByRole('button', { name: '接受文件 src/index.html', exact: true }).click();
  await expect(article.getByRole('region', { name: '任务成果' })).toContainText('文件还没改动');
  const beforeReview = await readHtml();
  expect(beforeReview.content).toContain('background:#315fae');
  const apply = page.waitForResponse(response => response.request().method() === 'POST'
    && response.url().endsWith(`/turns/${turn.id}/apply`));
  await article.getByRole('button', { name: '确认修改', exact: true }).click();
  expect((await apply).ok()).toBe(true);
  const applied = await readHtml();
  expect(applied.content).toContain('background:#19754d');
  await page.screenshot({ path: info.outputPath('change-applied-after-review.png'), fullPage: true });

  await page.getByRole('button', { name: '点选网页中的元素', exact: true }).click();
  await expect(preview.locator('#start')).toHaveCSS('background-color', 'rgb(25, 117, 77)');
  await page.screenshot({ path: info.outputPath('green-button.png') });
  await picker.getByRole('button', { name: '关闭网页点选' }).click();
  await article.locator('.studio-outcome-details > summary').click();
  const exportButton = article.getByRole('button', { name: '导出复现材料', exact: true });
  const defaultDownload = page.waitForEvent('download');
  await exportButton.click();
  const report = JSON.parse(await readFile(await (await defaultDownload).path(), 'utf8'));
  expect(report).toMatchObject({ workspaceRevision: applied.workspaceRevision, changedPaths: ['src/index.html'] });
  expect(report).not.toHaveProperty('sourceFiles');
  expect(JSON.stringify(report)).not.toContain(token);
  await article.getByLabel('附带脱敏源码').check();
  await exportButton.click();
  await expect(article.getByRole('group', { name: '确认附带脱敏源码' })).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await article.getByRole('button', { name: '确认导出源码', exact: true }).click();
  const download = await downloadEvent;
  const bundlePath = info.outputPath(download.suggestedFilename());
  await download.saveAs(bundlePath);
  const bundle = JSON.parse(await readFile(bundlePath, 'utf8')) as {
    status: string; sourceFiles?: { path: string; content: string }[];
  };
  expect(bundle.status).toBeTruthy();
  expect(JSON.stringify(bundle)).not.toContain(token);
  expect(bundle.sourceFiles?.find(file => file.path === 'src/index.html')?.content).toContain('background:#19754d');

  await page.getByRole('button', { name: '打开复现包', exact: true }).click();
  const reader = page.getByRole('dialog', { name: '查看复现包' });
  await reader.getByLabel('选择复现包').setInputFiles(bundlePath);
  await expect(reader.getByRole('heading', { name: '源码文件' })).toBeVisible();
  await reader.getByRole('button', { name: /src\/index\.html/ }).click();
  await expect(reader.getByTitle('源码静态预览')).toHaveAttribute('sandbox', '');
  await expect(reader.frameLocator('iframe').locator('#start')).toHaveCSS('background-color', 'rgb(25, 117, 77)');
  await page.screenshot({ path: info.outputPath('replay-read-only.png'), fullPage: true });
  await reader.getByRole('button', { name: '关闭复现包' }).click();

  await article.getByText('逐文件回退已应用修改', { exact: true }).click();
  await article.getByRole('button', { name: '回退 src/index.html', exact: true }).click();
  const rollback = page.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname.endsWith('/files/content'));
  await article.getByRole('button', { name: '确认回退 src/index.html', exact: true }).click();
  expect((await rollback).ok()).toBe(true);
  await expect(article.getByRole('status').filter({ hasText: '已回退' })).toBeVisible();
  const restored = await readHtml();
  expect(restored.content).toBe(original.content);
  await page.getByRole('button', { name: '点选网页中的元素', exact: true }).click();
  await expect(preview.locator('#start')).toHaveCSS('background-color', 'rgb(49, 95, 174)');
  expect(restored.content).not.toContain('background:#19754d');
  expect(pageErrors).toEqual([]);
});
