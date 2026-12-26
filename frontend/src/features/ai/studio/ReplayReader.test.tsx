import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReplayReader } from './ReplayReader';
import { createTaskReplayBundle } from './taskReplayBundle';
import type { Turn } from './types';

vi.mock('@/features/preview/staticPreview', () => ({ staticPreview: vi.fn(() => '<!doctype html><p>safe preview</p>') }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });

const turn = {
  id: 'task-45', conversationId: 'conv-4', version: 1, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'm',
  prompt: 'private', reply: 'private', state: 'COMPLETED', expectedRevision: 'rev-3', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [],
  task: { taskId: 'task-45', state: 'COMPLETED', workspaceRevision: 'rev-3', writesLocked: false, progress: [], changedPaths: ['src/index.html'], summary: null, failureCode: null },
} as Turn;

function packageText() {
  return JSON.stringify({
    ...createTaskReplayBundle({ projectId: 'project-4', turn, runtimeTemplate: 'node-javascript-web' }),
    sourceFiles: [{ path: 'src/index.html', content: '<html><body><script>alert(1)</script><h1>Safe</h1></body></html>', redacted: false }],
    skippedSourceFiles: 0,
  });
}

async function openPackage(text: string) {
  render(<ReplayReader />);
  fireEvent.click(screen.getByRole('button', { name: /打开复现包/ }));
  const input = screen.getByLabelText('选择复现包');
  fireEvent.change(input, { target: { files: [new File([text], 'manao-task-task-45.json', { type: 'application/json' })] } });
  await waitFor(() => expect(screen.queryByRole('heading', { name: '任务记录' })).toBeInTheDocument());
}

describe('ReplayReader', () => {
  it('opens a bounded JSON package in a read-only viewer with restricted preview and download', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:source') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    await openPackage(packageText());
    expect(screen.getByRole('heading', { name: '查看复现包' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '启动步骤' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '源码文件' })).toBeInTheDocument();
    const iframe = screen.getByTitle('源码静态预览');
    expect(iframe).toHaveAttribute('sandbox', '');
    expect(iframe).not.toHaveAttribute('allow');
    fireEvent.click(screen.getByRole('button', { name: '下载当前文件' }));
    expect(click).toHaveBeenCalledOnce();
  });

  it('rejects malformed and oversized files without displaying their contents', async () => {
    render(<ReplayReader />);
    fireEvent.click(screen.getByRole('button', { name: /打开复现包/ }));
    const input = screen.getByLabelText('选择复现包');
    fireEvent.change(input, { target: { files: [new File(['{"schemaVersion":1,"secret":"hidden"}'], 'old.json', { type: 'application/json' })] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('未通过校验'));
    expect(screen.queryByText('hidden')).toBeNull();
  });

  it('rejects files above the JSON size cap before reading', async () => {
    render(<ReplayReader />);
    fireEvent.click(screen.getByRole('button', { name: /打开复现包/ }));
    const oversized = new File(['x'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(oversized, 'size', { value: 2 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByLabelText('选择复现包'), { target: { files: [oversized] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('超过 2 MiB');
  });
});
