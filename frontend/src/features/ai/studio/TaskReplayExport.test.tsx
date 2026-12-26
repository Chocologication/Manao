import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Turn } from './types';
import { TaskReplayExport } from './TaskReplayExport';
import * as bundle from './taskReplayBundle';

afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });

const turn = {
  id: 'task-123', conversationId: 'conv-1', version: 1, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'm',
  prompt: 'fix', reply: 'done', state: 'COMPLETED', expectedRevision: 'r1', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [],
  task: { taskId: 'task-123', state: 'COMPLETED', workspaceRevision: 'r1', writesLocked: false, progress: [], changedPaths: [], summary: null, failureCode: null },
} as Turn;

describe('TaskReplayExport', () => {
  it('downloads evidence by default and allows an explicit source confirmation', async () => {
    const createUrl = vi.fn(() => 'blob:case');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const collect = vi.spyOn(bundle, 'collectTaskReplaySources').mockResolvedValue({ files: [], skipped: 0 });
    render(<TaskReplayExport projectId="project-1" turn={turn} runtimeTemplate="node-typescript-web" />);
    fireEvent.click(screen.getByRole('button', { name: '导出复现材料' }));
    expect(createUrl).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByLabelText('附带脱敏源码'));
    fireEvent.click(screen.getByRole('button', { name: '导出复现材料' }));
    expect(screen.getByRole('group', { name: '确认附带脱敏源码' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认导出源码' }));
    await waitFor(() => expect(collect).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已附带 0 个文件'));
  });

  it('clears an in-flight source request when cancelled', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:case') });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    let rejectRequest: ((error: Error) => void) | undefined;
    vi.spyOn(bundle, 'collectTaskReplaySources').mockImplementation(() => new Promise((_, reject) => { rejectRequest = reject; }));
    render(<TaskReplayExport projectId="project-1" turn={turn} />);
    fireEvent.click(screen.getByLabelText('附带脱敏源码'));
    fireEvent.click(screen.getByRole('button', { name: '导出复现材料' }));
    fireEvent.click(screen.getByRole('button', { name: '确认导出源码' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    rejectRequest?.(new Error('cancelled'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
