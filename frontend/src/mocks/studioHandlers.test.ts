import { afterEach, describe, expect, it } from 'vitest';
import { getTurnRollbackFiles, canRollbackTurn } from '../features/ai/studio/turnRollback';
import { resetMockState, setMockWebDemoEnabled } from './state';
import { resetStudioMock } from './studioHandlers';
import { saveMockFile } from './fileFixtures';

const PROJECT = 'prj-alice-web';
const MODEL = 'c91f47f0-173b-4c54-b7a7-c93b6a4339cc';
const INITIAL_WEB_DEMO_ENABLED = import.meta.env?.VITE_MANAO_WEB_DEMO === 'true';
let taskSequence = 0;

async function login(): Promise<string> {
  const response = await fetch('/api/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice', password: 'demo-pass' }),
  });
  expect(response.status).toBe(200);
  return (await response.json() as { accessToken: string }).accessToken;
}

function auth(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function createVisualTask(token: string, selector: string, options: { applyPolicy?: 'REVIEW' | 'AUTO'; referencePath?: string } = {}) {
  taskSequence += 1;
  const conversationId = `visual-${selector.replace(/[^a-z0-9]/gi, '-')}-${taskSequence}`;
  const conversation = await fetch(`/api/v1/projects/${PROJECT}/assistant/conversations/${conversationId}`, {
    method: 'POST', headers: auth(token),
  });
  expect(conversation.status).toBe(200);
  const prompt = `把这个按钮改成绿色\n\n[页面定位]\n选择器：${selector}\n元素：button\n页面路径：/\n显示文本：开始学习\n当前项目源码：src/index.html`;
  const response = await fetch(`/api/v1/projects/${PROJECT}/assistant/conversations/${conversationId}/turns`, {
    method: 'POST', headers: auth(token),
    body: JSON.stringify({
      id: `turn-${conversationId}`, prompt, mode: 'TASK', applyPolicy: options.applyPolicy ?? 'REVIEW', modelId: MODEL,
      expectedRevision: 'mock-rev-0001', attachmentIds: [], references: [{ kind: 'file', path: options.referencePath ?? 'src/index.html' }],
    }),
  });
  expect(response.status).toBe(200);
  return { conversationId, turnId: `turn-${conversationId}` };
}

describe('visual selection Mock demo', () => {
  afterEach(() => {
    taskSequence = 0;
    setMockWebDemoEnabled(INITIAL_WEB_DEMO_ENABLED);
    resetMockState();
    resetStudioMock();
  });

  it('keeps the added web project behind the explicit demo flag', async () => {
    setMockWebDemoEnabled(false);
    const token = await login();
    const response = await fetch('/api/v1/projects', { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json() as { items: Array<{ id: string }> };
    expect(result.items.map(project => project.id)).toEqual(['prj-alice-notebook']);
    const hiddenProject = await fetch(`/api/v1/projects/${PROJECT}`, { headers: { Authorization: `Bearer ${token}` } });
    expect(hiddenProject.status).toBe(403);
  });

  it('seeds a separate Node web project without changing Alice Notebook', async () => {
    setMockWebDemoEnabled(true);
    const token = await login();
    const response = await fetch('/api/v1/projects', { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json() as { items: Array<{ id: string; runtime?: { templateId: string } }> };
    expect(result.items.map(project => project.id)).toEqual(['prj-alice-notebook', PROJECT]);
    expect(result.items[0]?.runtime).toBeUndefined();
    expect(result.items[1]?.runtime?.templateId).toBe('node-javascript-web');
    const javaSource = await fetch(`/api/v1/projects/prj-alice-notebook/files/content?path=src%2Fmain%2Fjava%2Fdemo%2FApp.java`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await javaSource.text()).toContain('Hello, POC4');
    const html = await fetch(`/api/v1/projects/${PROJECT}/files/content?path=src%2Findex.html`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await html.text()).toContain('background:#315fae');
  });

  it('generates only the requested HTML color hunk and applies it through the normal review API', async () => {
    setMockWebDemoEnabled(true);
    const token = await login();
    const { conversationId, turnId } = await createVisualTask(token, 'button#start');
    await new Promise(resolve => setTimeout(resolve, 1850));
    const turnResponse = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const turn = await turnResponse.json() as { state: string; files: Array<{ path: string; before: string; after: string; hunks: Array<{ id: string }> }>; task?: { progress: Array<{ text: string }> } };
    expect(turn.state).toBe('REVIEW');
    expect(turn.files).toHaveLength(1);
    expect(turn.files[0]?.path).toBe('src/index.html');
    expect(turn.files[0]?.before).toContain('background:#315fae');
    expect(turn.files[0]?.after).toContain('background:#19754d');
    expect(turn.files[0]?.after).not.toContain('background:#315fae');
    expect(turn.files[0]?.hunks).toHaveLength(1);
    expect(turn.task?.progress.some((step: { text: string }) => step.text.startsWith('write_file ') || step.text.startsWith('build '))).toBe(false);

    const apply = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${turnId}/apply`, {
      method: 'POST', headers: auth(token),
      body: JSON.stringify({ requestId: 'apply-green', hunkIds: [turn.files[0]!.hunks[0]!.id], expectedRevision: 'mock-rev-0001' }),
    });
    expect(apply.status).toBe(200);
    const application = await apply.json() as { workspaceRevision: string; validation?: { sourceRevision?: string } };
    expect(application.workspaceRevision).toBe('mock-rev-0002');
    expect(application.validation?.sourceRevision).toBe('mock-rev-0002');
    const content = await fetch(`/api/v1/projects/${PROJECT}/files/content?path=src%2Findex.html`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const changedHtml = await content.text();
    expect(changedHtml).toContain('background:#19754d');
    expect(changedHtml).not.toContain('background:#315fae');
    const appliedResponse = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const appliedTurn = await appliedResponse.json();
    expect(canRollbackTurn(appliedTurn)).toBe(true);
    expect(getTurnRollbackFiles(appliedTurn)[0]?.rollbackContent).toBe(turn.files[0]?.before);
    expect(conversationId).toMatch(/^visual-/);
  });

  it('creates a missing README for a Python template through the review API', async () => {
    const token = await login();
    const projectResponse = await fetch('/api/v1/projects', {
      method: 'POST', headers: auth(token),
      body: JSON.stringify({ name: 'Alice Python empty workspace', templateId: 'python-console' }),
    });
    expect(projectResponse.status).toBe(201);
    const project = await projectResponse.json() as { id: string };
    const conversationId = 'python-readme-review';
    expect((await fetch(`/api/v1/projects/${project.id}/assistant/conversations/${conversationId}`, {
      method: 'POST', headers: auth(token),
    })).status).toBe(200);
    const turnResponse = await fetch(`/api/v1/projects/${project.id}/assistant/conversations/${conversationId}/turns`, {
      method: 'POST', headers: auth(token),
      body: JSON.stringify({
        id: 'python-readme-turn', prompt: '检查团队项目并补充验证', mode: 'TASK', applyPolicy: 'REVIEW', modelId: MODEL,
        expectedRevision: 'mock-rev-0001', attachmentIds: [], references: [],
      }),
    });
    expect(turnResponse.status).toBe(200);
    await new Promise(resolve => setTimeout(resolve, 1850));
    const turn = await (await fetch(`/api/v1/projects/${project.id}/assistant/turns/python-readme-turn`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json() as { state: string; files: Array<{ path: string; before: string | null; hunks: Array<{ id: string }> }> };
    expect(turn.state).toBe('REVIEW');
    expect(turn.files[0]).toMatchObject({ path: 'README.md', before: null });
    const applyResponse = await fetch(`/api/v1/projects/${project.id}/assistant/turns/python-readme-turn/apply`, {
      method: 'POST', headers: auth(token),
      body: JSON.stringify({ requestId: 'python-readme-apply', hunkIds: [turn.files[0]!.hunks[0]!.id], expectedRevision: 'mock-rev-0001' }),
    });
    expect(applyResponse.status).toBe(200);
    const readme = await fetch(`/api/v1/projects/${project.id}/files/content?path=README.md`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(readme.status).toBe(200);
    expect(await readme.text()).toContain('# Manao 项目说明');
  });

  it('rejects unsupported selected elements without proposing an unrelated file change', async () => {
    setMockWebDemoEnabled(true);
    const token = await login();
    const { turnId } = await createVisualTask(token, 'h1:nth-of-type(1)');
    await new Promise(resolve => setTimeout(resolve, 1850));
    const response = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const turn = await response.json() as { state: string; files: unknown[]; error: string };
    expect(turn.state).toBe('FAILED');
    expect(turn.error).toBe('PREVIEW_TARGET_UNSUPPORTED');
    expect(turn.files).toEqual([]);
  });

  it('requires the source-file reference and REVIEW policy for visual changes', async () => {
    setMockWebDemoEnabled(true);
    const token = await login();
    const wrongReference = await createVisualTask(token, 'button#start', { referencePath: 'README.md' });
    await new Promise(resolve => setTimeout(resolve, 1850));
    const first = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${wrongReference.turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const rejectedReference = await first.json() as { state: string; files: unknown[]; task: { summary: string | null } };
    expect(rejectedReference.state).toBe('FAILED');
    expect(rejectedReference.files).toEqual([]);
    expect(rejectedReference.task.summary).toContain('文件还没改动');

    const autoPolicy = await createVisualTask(token, 'button#start', { applyPolicy: 'AUTO' });
    await new Promise(resolve => setTimeout(resolve, 1850));
    const second = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${autoPolicy.turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const rejectedPolicy = await second.json() as { state: string; files: unknown[] };
    expect(rejectedPolicy.state).toBe('FAILED');
    expect(rejectedPolicy.files).toEqual([]);
    expect((await (await fetch(`/api/v1/projects/${PROJECT}/files/content?path=src%2Findex.html`, {
      headers: { Authorization: `Bearer ${token}` },
    })).text())).toContain('background:#315fae');
  });

  it('does not apply a visual change after a stop or a workspace revision conflict', async () => {
    setMockWebDemoEnabled(true);
    const token = await login();
    const stopped = await createVisualTask(token, 'button#start');
    const stopResponse = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${stopped.turnId}/stop`, {
      method: 'POST', headers: auth(token),
    });
    expect(stopResponse.status).toBe(200);
    expect((await stopResponse.json() as { state: string }).state).toBe('STOPPED');

    const conflicted = await createVisualTask(token, 'button#start');
    await new Promise(resolve => setTimeout(resolve, 1850));
    const reviewResponse = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${conflicted.turnId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const review = await reviewResponse.json() as { files: Array<{ hunks: Array<{ id: string }> }> };
    const externalEdit = saveMockFile(PROJECT, 'src/index.html', '<!doctype html>\n<!-- External edit -->');
    expect(externalEdit.ok).toBe(true);
    const apply = await fetch(`/api/v1/projects/${PROJECT}/assistant/turns/${conflicted.turnId}/apply`, {
      method: 'POST', headers: auth(token),
      body: JSON.stringify({ requestId: 'apply-conflict', hunkIds: [review.files[0]!.hunks[0]!.id], expectedRevision: 'mock-rev-0001' }),
    });
    expect(apply.status).toBe(409);
    expect((await apply.json() as { code: string }).code).toBe('WORKSPACE_REVISION_CONFLICT');
    expect((await (await fetch(`/api/v1/projects/${PROJECT}/files/content?path=src%2Findex.html`, {
      headers: { Authorization: `Bearer ${token}` },
    })).text())).toContain('External edit');
  });
});
