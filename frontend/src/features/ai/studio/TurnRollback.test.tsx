import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkspaceRevision } from '@/contracts/file';
import { parseProjectRelativePath } from '@/features/files/pathPolicy';
import type { Turn } from './types';
import { TurnRollback } from './TurnRollback.tsx';
import { deleteEntry, getFileContent, saveFileContent } from '@/api/fileApi';

vi.mock('@/api/fileApi', () => ({
  getFileContent: vi.fn(),
  saveFileContent: vi.fn(),
  deleteEntry: vi.fn(),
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

beforeEach(() => {
  vi.clearAllMocks();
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
    expand();
    fireEvent.click(screen.getByRole('button', { name: '回退 src/App.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/App.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(1));
    view.rerender(<TurnRollback projectId="project" turn={turn} currentRevision={updatedRevision} disabled={false} onRolledBack={view.onRolledBack} />);
    vi.mocked(getFileContent).mockResolvedValueOnce({ path: secondPath, content: 'after second', workspaceRevision: updatedRevision });
    fireEvent.click(screen.getByRole('button', { name: '回退 src/Second.tsx' }));
    fireEvent.click(screen.getByRole('button', { name: '确认回退 src/Second.tsx' }));
    await waitFor(() => expect(saveFileContent).toHaveBeenCalledTimes(2));
    expect(saveFileContent).toHaveBeenLastCalledWith('project', secondPath, {
      content: 'before second', expectedWorkspaceRevision: updatedRevision,
    });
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
