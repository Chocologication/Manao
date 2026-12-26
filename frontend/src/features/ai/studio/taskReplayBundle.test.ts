import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFileContent, listDirectory } from '@/api/fileApi';
import { createTaskReplayBundle, collectTaskReplaySources, parseTaskReplayBundle, taskReplayFilename } from './taskReplayBundle';
import type { Turn, Validation } from './types';

vi.mock('@/api/fileApi', () => ({ getFileContent: vi.fn(), listDirectory: vi.fn() }));

const makeTurn = (overrides: Partial<Turn> = {}): Turn => ({
  id: 'task-123', conversationId: 'conv-1', version: 2, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'model',
  prompt: 'private prompt with TOKEN=verysecret', reply: 'private model output', state: 'COMPLETED',
  expectedRevision: 'rev-1', createdAt: '2026-12-25T00:00:00.000Z', attachmentIds: [], references: [], tools: [], files: [],
  task: { taskId: 'task-123', state: 'COMPLETED', workspaceRevision: 'rev-1', writesLocked: false, progress: [], changedPaths: ['src/index.html'], summary: 'May include secret token=hidden', failureCode: null },
  ...overrides,
});

const tree = (directory: string, entries: { path: string; kind: 'file' | 'directory'; name: string; sizeBytes: number | null }[]) => ({
  directory, entries: entries.map(entry => ({ ...entry, hidden: false, hasChildren: entry.kind === 'directory' })),
  workspaceRevision: 'rev-1',
});

beforeEach(() => vi.resetAllMocks());

describe('taskReplayBundle', () => {
  it('keeps proposed paths separate and preserves the failed pre-application build', () => {
    const turn = makeTurn({ applyPolicy: 'REVIEW', state: 'REVIEW', files: [{
      path: 'src/new.ts', before: null, beforeSha256: null, after: 'ok',
      hunks: [{ id: 'h', start: 0, before: [], after: ['ok'] }],
    }] });
    const build = { goal: 'test', exitCode: 1, errors: [{ path: null, message: 'Example failure' }] };
    const roundTrip = () => parseTaskReplayBundle(JSON.parse(JSON.stringify(
      createTaskReplayBundle({ projectId: 'p', turn, build }))));
    const proposal = roundTrip();
    expect(proposal).toMatchObject({ changedPaths: [], proposedPaths: ['src/new.ts'], receiptId: null,
      validation: { exitCode: 1 }, validationErrors: ['Example failure'] });
    expect(proposal.summary).not.toContain('成果文件数');
    turn.application = { state: 'APPLYING', requestId: 'apply' };
    expect(roundTrip()).toMatchObject({ changedPaths: [], validation: null, validationErrors: [] });
    turn.application = { state: 'COMPLETED', requestId: 'apply', hunkIds: ['h'], validation: { exitCode: 0 } };
    expect(roundTrip()).toMatchObject({ changedPaths: ['src/new.ts'], receiptId: 'apply',
      validation: { exitCode: 0 }, validationErrors: [] });
  });

  it.each(['node-javascript-web', 'node-typescript-console', 'node-typescript-web'] as const)(
    'round-trips the build inputs of %s', async runtimeTemplate => {
      const root = '../backend/src/main/resources/workspace-template-' + runtimeTemplate + '/';
      vi.mocked(listDirectory).mockImplementation(async (_, directory) => tree(directory,
        readdirSync(root + directory, { withFileTypes: true }).map(entry => ({
          name: entry.name, path: [directory, entry.name].filter(Boolean).join('/'),
          kind: entry.isDirectory() ? 'directory' : 'file', sizeBytes: null,
        }))) as never);
      vi.mocked(getFileContent).mockImplementation(async (_, path) => ({
        path, content: readFileSync(root + path, 'utf8'), workspaceRevision: 'rev-1',
      }) as never);
      const bundle = createTaskReplayBundle({ projectId: 'p', turn: makeTurn(), runtimeTemplate });
      const { files } = await collectTaskReplaySources({ projectId: 'p', revision: 'rev-1', runtimeTemplate, changedPaths: [] });
      const parsed = parseTaskReplayBundle(JSON.parse(JSON.stringify({ ...bundle, sourceFiles: files })));
      const sources = new Map(parsed.sourceFiles?.map(file => [file.path, file.content]));
      expect(sources.has('tsconfig.json')).toBe(runtimeTemplate.includes('typescript'));
      for (const [path, content] of sources) {
        if (path.endsWith('.js')) {
          const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: content, encoding: 'utf8' });
          expect(check.status, path + ' ' + check.stderr).toBe(0);
        }
        if (/app\.[jt]s$/.test(path)) expect(content).toBe(readFileSync(root + path, 'utf8'));
      }
      if (runtimeTemplate === 'node-javascript-web') {
        expect(sources.get('src/element-picker.js')).toContain('sessionId: activeSession');
        expect(sources.get('src/element-picker.test.js')).not.toContain('token=secret');
      }
    });

  it('continues filtering literal credentials next to safe environment references', () => {
    const bundle = createTaskReplayBundle({ projectId: 'p', turn: makeTurn(), runtimeTemplate: 'node-javascript-web' });
    const content = [
      "password: process.env.DB_PASSWORD || 'fallback-value',",
      "password: process.env.DB_PASSWORD, token: 'inline-value',",
      "sessionId: 'private-value',",
    ].join('\n');
    const parsed = parseTaskReplayBundle({ ...bundle, sourceFiles: [{ path: 'src/app.js', content, redacted: false }] });
    expect(parsed.sourceFiles?.[0]?.content).not.toMatch(/fallback-value|inline-value|private-value/);
    expect(parsed.sourceFiles?.[0]?.redacted).toBe(true);
  });

  it('exports compact redacted evidence without prompts, replies, or arbitrary errors', () => {
    const turn = makeTurn({ error: 'Bearer abcdefghijklmnop\nsafe detail' });
    const bundle = createTaskReplayBundle({
      projectId: 'project-123', turn, runtimeTemplate: 'node-javascript-web', exportedAt: '2026-12-25T00:00:00.000Z',
      build: { goal: 'test', exitCode: 0, testReports: [{ testClass: 'AppTest', tests: 3, failures: 0, errors: 0, skipped: 0 }] } as Validation,
    });
    expect(bundle.summary).not.toContain('private prompt');
    expect(JSON.stringify(bundle)).not.toContain('private model output');
    expect(JSON.stringify(bundle)).not.toContain('abcdefghijklmnop');
    expect(bundle.runtimeLabel).toContain('Node.js 24');
    expect(taskReplayFilename(bundle)).toBe('manao-task-task-123.json');
  });

  it('rejects unsafe import paths and bounds source files', () => {
    const bundle = createTaskReplayBundle({ projectId: 'project-123', turn: makeTurn() });
    expect(() => parseTaskReplayBundle({ ...bundle, changedPaths: ['../secrets.txt'] })).toThrow();
    expect(() => parseTaskReplayBundle({ ...bundle, changedPaths: ['src/index.html', 'src/index.html'] })).toThrow(/paths/i);
    expect(() => parseTaskReplayBundle({
      ...bundle, sourceFiles: [{ path: 'src/index.html', content: 'x'.repeat(140 * 1024), redacted: false }],
    })).toThrow();
  });

  it('imports bounded Node web template source while rejecting paths outside its allowlist', () => {
    const bundle = createTaskReplayBundle({
      projectId: 'project-123', turn: makeTurn(), runtimeTemplate: 'node-javascript-web',
    });
    const parsed = parseTaskReplayBundle({
      ...bundle,
      sourceFiles: [
        { path: 'package.json', content: '{"scripts":{"start":"node src/app.js"}}', redacted: false },
        { path: 'src/index.html', content: '<button id="start">Start</button>', redacted: false },
        { path: 'src/app.js', content: 'export const greet = () => "Hello";', redacted: false },
      ],
      skippedSourceFiles: 0,
    });
    expect(parsed.sourceFiles?.map(file => file.path)).toEqual(['package.json', 'src/index.html', 'src/app.js']);
    expect(() => parseTaskReplayBundle({
      ...bundle,
      sourceFiles: [{ path: 'README.md', content: 'outside the Node source allowlist', redacted: false }],
    })).toThrow(/source file/i);
  });

  it('round-trips a path-prefixed validation error within the shared length limit', () => {
    const turn = makeTurn({
      applyPolicy: 'REVIEW', state: 'REVIEW',
      application: {
        state: 'COMPLETED', requestId: 'apply-1', hunkIds: [], workspaceRevision: 'rev-1',
        validation: { errors: [{ path: 'src/calculator/example.py', message: 'x'.repeat(500) }] },
      },
    });
    const bundle = createTaskReplayBundle({ projectId: 'project-123', turn });
    expect(bundle.validationErrors[0]).toHaveLength(520);
    expect(bundle.validationErrors[0]).toMatch(/^src\/calculator\/example\.py: x+…$/);
    const parsed = parseTaskReplayBundle(JSON.parse(JSON.stringify(bundle)));
    expect(parsed.validationErrors).toEqual(bundle.validationErrors);
    expect(() => parseTaskReplayBundle({ ...bundle, validationErrors: ['x'.repeat(521)] })).toThrow(/errors/);
  });

  it('reads source files only when every response matches the task revision and redacts credential lines', async () => {
    vi.mocked(listDirectory)
      .mockResolvedValueOnce(tree('', [{ path: 'src', kind: 'directory', name: 'src', sizeBytes: null }]) as never)
      .mockResolvedValueOnce(tree('src', [
        { path: 'src/index.html', kind: 'file', name: 'index.html', sizeBytes: 40 },
        { path: 'src/app.js', kind: 'file', name: 'app.js', sizeBytes: 30 },
      ]) as never)
      .mockResolvedValueOnce(tree('', [{ path: 'src', kind: 'directory', name: 'src', sizeBytes: null }]) as never);
    vi.mocked(getFileContent)
      .mockResolvedValueOnce({ path: 'src/index.html', content: '<h1>safe</h1>\nAPI_KEY=topsecret\n<p>visible</p>', workspaceRevision: 'rev-1' } as never)
      .mockResolvedValueOnce({ path: 'src/app.js', content: 'export const ok = true;', workspaceRevision: 'rev-1' } as never);
    const result = await collectTaskReplaySources({
      projectId: 'project-123', revision: 'rev-1', runtimeTemplate: 'node-javascript-web', changedPaths: [],
    });
    expect(result.files.map(file => file.path)).toEqual(['src/index.html', 'src/app.js']);
    expect(result.files[0]?.content).not.toContain('topsecret');
    expect(result.files[0]?.redacted).toBe(true);
    expect(listDirectory).toHaveBeenCalledTimes(3);
  });

  it('stops source collection when a directory revision changes', async () => {
    vi.mocked(listDirectory)
      .mockResolvedValueOnce(tree('', [{ path: 'src', kind: 'directory', name: 'src', sizeBytes: null }]) as never)
      .mockResolvedValueOnce({ ...tree('src', []), workspaceRevision: 'rev-2' } as never);
    await expect(collectTaskReplaySources({
      projectId: 'project-123', revision: 'rev-1', runtimeTemplate: 'node-typescript-web', changedPaths: [],
    })).rejects.toThrow(/version|Workspace/i);
    expect(getFileContent).not.toHaveBeenCalled();
  });
});
