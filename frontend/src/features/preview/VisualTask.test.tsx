import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFileContent, getFileMetadata } from '@/api/fileApi';
import { VisualTask } from './VisualTask';
import type { PreviewElementSelection } from './elementSelection';

vi.mock('@/api/fileApi', () => ({
  getFileContent: vi.fn(),
  getFileMetadata: vi.fn(),
}));

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(getFileMetadata).mockResolvedValue({
    path: 'src/index.html', name: 'index.html', sizeBytes: 180,
    mediaType: 'text/html', encoding: 'UTF-8', language: 'html',
    renderMode: 'MONACO_TEXT', blockReason: null,
  } as never);
  vi.mocked(getFileContent).mockResolvedValue({
    path: 'src/index.html', workspaceRevision: 'rev-1',
    content: '<!doctype html><html><head><style>button{color:#315fae}</style></head><body><main><button id="start">开始学习</button></main></body></html>',
  } as never);
});

const selection: PreviewElementSelection = {
  type: 'manao:element-selection', version: 1, sessionId: '0123456789abcdef0123456789abcdef',
  tag: 'button', selector: 'button#start', pathname: '/', text: '开始学习',
};

describe('VisualTask static preview', () => {
  it('keeps a same-host run isolated and reads saved HTML only after explicit selection', async () => {
    const onPrepare = vi.fn(() => null);
    const props = { projectId: 'p', revision: '7', activePath: 'about.html', disabled: false, onPrepare,
      run: { id: 'run', url: 'http://localhost:30123' } };
    vi.mocked(getFileContent).mockClear().mockResolvedValueOnce({
      path: 'about.html', workspaceRevision: '7', content: '<button>About</button>',
    } as never);
    const view = render(<VisualTask {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '点选网页中的元素' }));
    expect(screen.getByText(/共用主机/)).toBeInTheDocument();
    expect(screen.queryByTitle('独立来源的项目预览')).toBeNull();
    expect(getFileContent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /静态预览 about.html/ }));
    const frame = await screen.findByTitle('独立来源的项目预览') as HTMLIFrameElement;
    expect(frame.srcdoc).toContain('About');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(getFileContent).toHaveBeenCalledWith('p', 'about.html', expect.anything());
    view.rerender(<VisualTask {...props} revision="8" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onPrepare).not.toHaveBeenCalled();
  });

  it('reads saved HTML, selects an element, and prepares a version-bound review target', async () => {
    const onPrepare = vi.fn(() => null);
    render(<VisualTask projectId="prj-alice-web" revision="rev-1" runtimeTemplate="node-javascript-web"
      activePath={null} disabled={false} onPrepare={onPrepare} />);
    const open = screen.getByRole('button', { name: '点选网页中的元素' });
    expect(open).toBeEnabled();
    fireEvent.click(open);

    const frame = await screen.findByTitle('独立来源的项目预览') as HTMLIFrameElement;
    await waitFor(() => expect(getFileContent).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('静态预览')).toBeInTheDocument();
    expect(frame.srcdoc).toContain('id="start"');
    expect(frame.srcdoc).toContain('button{color:#315fae}');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');

    const start = screen.getByRole('button', { name: '开始选取' });
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(start);
    const message = post.mock.calls.at(-1)?.[0] as { sessionId: string };
    act(() => window.dispatchEvent(new MessageEvent('message', {
      source: frame.contentWindow, origin: 'null', data: { ...selection, sessionId: message.sessionId },
    })));

    await waitFor(() => expect(onPrepare).toHaveBeenCalledTimes(1));
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({
      revision: 'rev-1', path: 'src/index.html', label: '开始学习',
      context: expect.stringContaining('选择器：button#start'),
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('rejects stale file content and exposes retry without preparing a target', async () => {
    vi.mocked(getFileContent).mockResolvedValueOnce({
      path: 'src/index.html', workspaceRevision: 'rev-older', content: '<button>old</button>',
    } as never);
    const onPrepare = vi.fn(() => null);
    render(<VisualTask projectId="prj-alice-web" revision="rev-1" runtimeTemplate="node-javascript-web"
      activePath={null} disabled={false} onPrepare={onPrepare} />);
    fireEvent.click(screen.getByRole('button', { name: '点选网页中的元素' }));
    expect(await screen.findByText(/版本已变化/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
    expect(onPrepare).not.toHaveBeenCalled();
  });

  it('does not attach the editor HTML path to a running preview without a source map', async () => {
    const onPrepare = vi.fn(() => null);
    render(<VisualTask projectId="prj-alice-web" revision="rev-1"
      run={{ id: 'run-1', url: 'https://preview.example.test/app' }} activePath="about.html"
      disabled={false} onPrepare={onPrepare} />);
    fireEvent.click(screen.getByRole('button', { name: '点选网页中的元素' }));
    const frame = await screen.findByTitle('独立来源的项目预览') as HTMLIFrameElement;
    const start = screen.getByRole('button', { name: '开始选取' });
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(start);
    const message = post.mock.calls.at(-1)?.[0] as { sessionId: string };
    act(() => window.dispatchEvent(new MessageEvent('message', {
      source: frame.contentWindow, origin: 'https://preview.example.test',
      data: { ...selection, sessionId: message.sessionId },
    })));
    await waitFor(() => expect(onPrepare).toHaveBeenCalledTimes(1));
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ path: null }));
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({
      context: expect.not.stringContaining('about.html'),
    }));
  });
});
