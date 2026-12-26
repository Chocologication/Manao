import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkspaceRevision } from '@/contracts/file';
import { parseProjectDirectoryPath, parseProjectRelativePath } from '@/features/files/pathPolicy';
import type { Turn } from './types';
import { TurnRollback } from './TurnRollback.tsx';
import { deleteEntry, getFileContent, listDirectory, saveFileContent } from '@/api/fileApi';
import { ApiRequestError } from '@/api/ApiRequestError';

vi.mock('@/api/fileApi', () => ({
  getFileContent: vi.fn(),
  saveFileContent: vi.fn(),
  deleteEntry: vi.fn(),
  listDirectory: vi.fn(),
}));

const path = parseProjectRelativePath('src/App.tsx');
const addedPath = parseProjectRelativePath('src/New.tsx');
const revision = parseWorkspaceRevision('4');
const updatedRevision = parseWorkspaceRevision('5');
const baseTurn = (overrides: Partial<Turn> = {}): Turn => ({
  id: 'turn', conversationId: 'conversation', version: 1, mode: 'TASK', applyPolicy: 'REVIEW', modelId: 'model',
  prompt: 'change file', reply: 'done', state: 'REVIEW', expectedRevision: '1', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [{
    path, before: 'old', after: 'new', beforeSha256: 'before',
    hunks: [{ id: 'replace', start: 0, before: ['old'], after: ['new'] }],
  }],
  task: { taskId: 'task', state: 'COMPLETED', workspaceRevision: '3', writesLocked: false,
    progress: [], changedPaths: [path], summary: 'done', failureCode: null },
  application: { state: 'COMPLETED', requestId: 'apply', hunkIds: ['replace'], workspaceRevision: revision },
  ...overrides,
});
const addedFile = {
  path: addedPath, before: null, after: 'added', beforeSha256: null,
  hunks: [{ id: 'new-file', start: 0, before: [], after: ['added'] }],
};

function show(turn = baseTurn(), disabled = false, currentRevision: string | null = revision) {
  const onRolledBack = vi.fn();
  const view = render(<TurnRollback projectId="project" turn={turn} currentRevision={currentRevision} disabled={disabled} onRolledBack={onRolledBack} />);
  return { onRolledBack, ...view };
}
function expand() { fireEvent.click(screen.getByText('逐文件回退已应用修改')); }

function rememberProgress(turn: Turn, done: string[], userId?: string) {
  const key = 'manao.studio.rollback.v1.' + JSON.stringify([
    userId, 'project', turn.conversationId, turn.id, turn.application?.requestId,
    turn.application?.workspaceRevision, turn.application?.hunkIds?.slice().sort(),
  ]);
  sessionStorage.setItem(key, JSON.stringify({ revision: updatedRevision, done }));
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(getFileContent).mockResolvedValue({ path, content: 'new', workspaceRevision: revision });
  vi.mocked(saveFileContent).mockResolvedValue({ file: {
    path, name: 'App.tsx', sizeBytes: 3, mediaType: 'text/plain', encoding: 'UTF-8',
    language: 'typescript', renderMode: 'MONACO_TEXT', blockReason: null,
  }, workspaceRevision: updatedRevision });
  vi.mocked(deleteEntry).mockResolvedValue({ path: addedPath, workspaceRevision: updatedRevision });
});
afterEach(cleanup);

describe('TurnRollback', () => {
  it('requires explicit confirmation, re-reads the current file, then writes with the confirmed revision', async () => {
    const view = show();
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    expect(getFileContent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledWith('project', path, {
      content: 'old', expectedWorkspaceRevision: revision,
    }));
    expect(getFileContent).toHaveBeenCalledWith('project', path, expect.any(AbortSignal));
    expect(deleteEntry).not.toHaveBeenCalled();
    expect(view.onRolledBack).toHaveBeenCalledWith(path, updatedRevision);
    expect(await screen.findByText('已回退')).toBeVisible();
    expect(screen.queryByRole('button', { name: '回退 src/App.tsx' })).toBeNull();
  });

  it('never displays the raw exception from the preflight read', async () => {
    show();
    vi.mocked(getFileContent).mockRejectedValueOnce(new Error('Authorization: Bearer example-value'));
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取当前文件');
    expect(screen.queryByText(/example-value/)).toBeNull();
    expect(saveFileContent).not.toHaveBeenCalled();
  });

  it('disables rollback when busy or when the parent revision is missing or stale', () => {
    const view = show(baseTurn(), true);
    expand();
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    view.rerender(<TurnRollback projectId="project" turn={baseTurn()} disabled={false} currentRevision="other" />);
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('工作区版本已变化');
    view.rerender(<TurnRollback projectId="project" turn={baseTurn()} disabled={false} currentRevision={null} />);
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('无法确认工作区版本');
  });

  it('refuses changed content and a changed revision before mutation', async () => {
    show();
    expand();
    vi.mocked(getFileContent).mockResolvedValueOnce({ path, content: 'manual edit', workspaceRevision: revision });
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('当前文件内容与已应用结果不同');
    vi.mocked(getFileContent).mockResolvedValueOnce({ path, content: 'new', workspaceRevision: updatedRevision });
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('工作区版本发生变化'));
    expect(saveFileContent).not.toHaveBeenCalled();
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it('uses a separate deletion confirmation for a file created by the selected hunks', async () => {
    show(baseTurn({
      files: [addedFile],
      application: { state: 'COMPLETED', workspaceRevision: revision, hunkIds: ['new-file'] },
    }));
    vi.mocked(getFileContent).mockResolvedValueOnce({ path: addedPath, content: 'added', workspaceRevision: revision });
    expand();
    fireEvent.click(screen.getByRole('button', { name: '准备删除 src/New.tsx' }));
    expect(screen.getByText('请再次确认删除')).toBeVisible();
    expect(deleteEntry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认删除 src/New.tsx' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('project', addedPath, {
      expectedWorkspaceRevision: revision,
    }));
    expect(saveFileContent).not.toHaveBeenCalled();
  });

  it('continues a multi-file rollback only after the parent confirms the next revision', async () => {
    const secondPath = parseProjectRelativePath('src/Second.tsx');
    const secondFile = {
      path: secondPath, before: 'before second', after: 'after second', beforeSha256: 'hash',
      hunks: [{ id: 'second', start: 0, before: ['before second'], after: ['after second'] }],
    };
    const turn = baseTurn({
      files: [...baseTurn().files, secondFile],
      application: { state: 'COMPLETED', hunkIds: ['replace', 'second'], workspaceRevision: revision },
    });
    const view = show(turn);
    let readsOfFirstFile = 0;
    vi.mocked(getFileContent).mockImplementation((_project, file) => {
      if (file === path) {
        readsOfFirstFile += 1;
        return Promise.resolve(readsOfFirstFile === 1
          ? { path, content: 'new', workspaceRevision: revision }
          : { path, content: 'old', workspaceRevision: updatedRevision });
      }
      return Promise.resolve({ path: secondPath, content: 'after second', workspaceRevision: updatedRevision });
    });
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(1));
    view.rerender(<TurnRollback projectId="project" turn={turn} currentRevision={updatedRevision} disabled={false} onRolledBack={view.onRolledBack} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '回退 src/Second.tsx' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '回退 src/Second.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/Second.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(2));
    expect(saveFileContent).toHaveBeenLastCalledWith('project', secondPath, {
      content: 'before second', expectedWorkspaceRevision: updatedRevision,
    });
  });

  it('resumes a confirmed file rollback after remount and verifies it before rolling back the next file', async () => {
    const secondPath = parseProjectRelativePath('src/Second.tsx');
    const secondFile = {
      path: secondPath, before: 'before second', after: 'after second', beforeSha256: 'hash',
      hunks: [{ id: 'second', start: 0, before: ['before second'], after: ['after second'] }],
    };
    const turn = baseTurn({
      files: [...baseTurn().files, secondFile],
      application: { state: 'COMPLETED', requestId: 'apply', hunkIds: ['replace', 'second'], workspaceRevision: revision },
    });
    const first = show(turn);
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(1));
    const storageKey = 'manao.studio.rollback.v1.' + JSON.stringify([
      null, 'project', 'conversation', 'turn', 'apply', revision, ['replace', 'second'],
    ]);
    expect(sessionStorage.getItem(storageKey)).toContain('src/App.tsx');

    first.unmount();
    vi.mocked(getFileContent)
      .mockResolvedValueOnce({ path, content: 'old', workspaceRevision: updatedRevision })
      .mockResolvedValueOnce({ path: secondPath, content: 'after second', workspaceRevision: updatedRevision });
    show(turn, false, updatedRevision);
    expand();
    expect(await screen.findByText('已回退')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '回退 src/Second.tsx' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: '回退 src/Second.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/Second.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(2));
    expect(saveFileContent).toHaveBeenLastCalledWith('project', secondPath, {
      content: 'before second', expectedWorkspaceRevision: updatedRevision,
    });
  });

  it('verifies that a rolled-back new file is absent at the recorded workspace revision', async () => {
    const turn = baseTurn({
      files: [addedFile],
      application: { state: 'COMPLETED', requestId: 'create-file', workspaceRevision: revision, hunkIds: ['new-file'] },
    });
    vi.mocked(getFileContent).mockResolvedValueOnce({ path: addedPath, content: 'added', workspaceRevision: revision });
    const first = show(turn);
    expand();
    fireEvent.click(screen.getByRole('button', { name: '准备删除 src/New.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除 src/New.tsx' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('project', addedPath, {
      expectedWorkspaceRevision: revision,
    }));
    first.unmount();

    vi.mocked(listDirectory).mockResolvedValueOnce({
      directory: parseProjectDirectoryPath('src'),
      entries: [],
      workspaceRevision: updatedRevision,
    });
    show(turn, false, updatedRevision);
    expand();
    expect(await screen.findByText('已回退')).toBeInTheDocument();
    expect(listDirectory).toHaveBeenCalledWith('project', 'src', expect.any(AbortSignal));
    expect(screen.queryByRole('button', { name: '准备删除 src/New.tsx' })).toBeNull();
  });

  it.each(['src/New.tsx', 'New.tsx'])('stops restoration if deleted file %s reappeared', async restoredPath => {
    const filePath = parseProjectRelativePath(restoredPath);
    const turn = baseTurn({
      files: [{ ...addedFile, path: filePath }],
      application: { state: 'COMPLETED', requestId: 'create-file', workspaceRevision: revision, hunkIds: ['new-file'] },
    });
    rememberProgress(turn, [filePath]);
    vi.mocked(listDirectory).mockResolvedValueOnce({
      directory: parseProjectDirectoryPath(restoredPath.includes('/') ? 'src' : ''),
      entries: [{ path: filePath, name: 'New.tsx', kind: 'file', hidden: false, sizeBytes: 5, hasChildren: null }],
      workspaceRevision: updatedRevision,
    });
    show(turn, false, updatedRevision);
    expand();
    expect(await screen.findByRole('alert')).toHaveTextContent('已回退文件或工作区版本发生变化');
    expect(listDirectory).toHaveBeenCalledWith('project', restoredPath.includes('/') ? 'src' : '', expect.any(AbortSignal));
    expect(screen.queryByText('已回退')).toBeNull();
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it('retries transient lock contention and allows explicit retry after a failed restoration read', async () => {
    const turn = baseTurn();
    rememberProgress(turn, [path]);
    vi.mocked(getFileContent)
      .mockRejectedValueOnce(new ApiRequestError(409, { code: 'PROJECT_BUSY', message: 'busy', traceId: 'restore' }))
      .mockRejectedValueOnce(new Error('network failure'))
      .mockResolvedValueOnce({ path, content: 'old', workspaceRevision: updatedRevision });
    show(turn, false, updatedRevision);
    expand();
    expect(await screen.findByRole('alert')).toHaveTextContent('无法核对先前的回退结果');
    fireEvent.click(screen.getByRole('button', { name: '重新核对' }));
    expect(await screen.findByText('已回退')).toBeInTheDocument();
    expect(getFileContent).toHaveBeenCalledTimes(3);
    expect(saveFileContent).not.toHaveBeenCalled();
  });

  it('isolates restoration progress by user and ignores invalid recorded paths', () => {
    const turn = baseTurn();
    rememberProgress(turn, [path], 'user-a');
    const view = render(<TurnRollback userId="user-b" projectId="project" turn={turn} currentRevision={updatedRevision} disabled={false} />);
    expand();
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    expect(screen.queryByText('已回退')).toBeNull();
    expect(getFileContent).not.toHaveBeenCalled();
    view.unmount();

    rememberProgress(turn, ['src/Unexpected.tsx']);
    show(turn, false, updatedRevision);
    expand();
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    expect(getFileContent).not.toHaveBeenCalled();
  });

  it('aborts a restoration read on unmount without changing the recorded progress', async () => {
    const turn = baseTurn();
    rememberProgress(turn, [path]);
    const recorded = sessionStorage.getItem(sessionStorage.key(0)!);
    let resolveRead!: (value: Awaited<ReturnType<typeof getFileContent>>) => void;
    let signal: AbortSignal | undefined;
    vi.mocked(getFileContent).mockImplementationOnce((_project, _file, requestSignal) => {
      signal = requestSignal;
      return new Promise(resolve => { resolveRead = resolve; });
    });
    const view = show(turn, false, updatedRevision);
    await waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => { resolveRead({ path, content: 'old', workspaceRevision: updatedRevision }); });
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe(recorded);
    expect(saveFileContent).not.toHaveBeenCalled();
  });

  it('stops a resumed rollback when the workspace or an already rolled-back file changed', async () => {
    const secondPath = parseProjectRelativePath('src/Second.tsx');
    const secondFile = {
      path: secondPath, before: 'before second', after: 'after second', beforeSha256: 'hash',
      hunks: [{ id: 'second', start: 0, before: ['before second'], after: ['after second'] }],
    };
    const turn = baseTurn({
      files: [...baseTurn().files, secondFile],
      application: { state: 'COMPLETED', requestId: 'apply', hunkIds: ['replace', 'second'], workspaceRevision: revision },
    });
    const first = show(turn);
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(1));
    first.unmount();

    show(turn, false, parseWorkspaceRevision('6'));
    expand();
    expect(await screen.findByRole('alert')).toHaveTextContent('工作区版本已变化');
    expect(screen.getByRole('button', { name: '回退 src/Second.tsx' })).toBeDisabled();
    expect(saveFileContent).toHaveBeenCalledTimes(1);

    cleanup();
    vi.mocked(getFileContent).mockResolvedValueOnce({
      path, content: 'manual edit', workspaceRevision: updatedRevision,
    });
    show(turn, false, updatedRevision);
    expand();
    expect(await screen.findByRole('alert')).toHaveTextContent('已回退文件或工作区版本发生变化');
    expect(screen.getByRole('button', { name: '回退 src/Second.tsx' })).toBeDisabled();
    expect(saveFileContent).toHaveBeenCalledTimes(1);
  });

  it('blocks subsequent writes after an uncertain mutation response', async () => {
    const onBusy = vi.fn();
    render(<TurnRollback projectId="project" turn={baseTurn()} currentRevision={revision} disabled={false} onBusy={onBusy} />);
    vi.mocked(saveFileContent).mockRejectedValueOnce(new Error('network'));
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('写入结果尚未确认');
    expect(screen.getByRole('button', { name: '回退 src/App.tsx' })).toBeDisabled();
    expect(onBusy.mock.calls).toEqual([[true], [false, true]]);
  });

  it('aborts a pending content read when confirmation is cancelled without writing', async () => {
    let signal: AbortSignal | undefined;
    let resolveRead!: (value: Awaited<ReturnType<typeof getFileContent>>) => void;
    vi.mocked(getFileContent).mockImplementationOnce((_project, _file, requestSignal) => {
      signal = requestSignal;
      return new Promise(resolve => { resolveRead = resolve; });
    });
    show();
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(signal?.aborted).toBe(true);
    await act(async () => { resolveRead({ path, content: 'new', workspaceRevision: revision }); });
    expect(saveFileContent).not.toHaveBeenCalled();
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it('does not mutate after the project is switched while the fresh-content read is pending', async () => {
    let resolveRead!: (value: Awaited<ReturnType<typeof getFileContent>>) => void;
    vi.mocked(getFileContent).mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }));
    const view = show();
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    view.rerender(<TurnRollback projectId="other-project" turn={baseTurn()} currentRevision={revision} disabled={false} />);
    await act(async () => { resolveRead({ path, content: 'new', workspaceRevision: revision }); });
    expect(saveFileContent).not.toHaveBeenCalled();
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it('does not offer rollback without receipt-backed settlement', () => {
    const view = show(baseTurn({ application: undefined }));
    expect(view.container).toBeEmptyDOMElement();
  });
});
