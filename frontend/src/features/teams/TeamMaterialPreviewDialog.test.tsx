import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { authSession } from '@/app/appRuntime';
import type { TeamMaterialView } from '@/contracts/team';
import { server } from '@/mocks/node';
import { TeamTaskDrawer } from '@/components/shell/TeamTaskDrawer';
import { TeamMaterials } from './TeamMaterials';
import { TeamMaterialPreviewDialog } from './TeamMaterialPreviewDialog';

const teamId = 'team-1';
const previewUrl = `/api/v1/teams/${teamId}/materials`;
const now = '2026-12-10T08:00:00Z';

function material(filename: string, id = filename): TeamMaterialView {
  const mediaType = filename.endsWith('.pdf')
    ? 'application/pdf'
    : filename.endsWith('.jpg') || filename.endsWith('.jpeg')
      ? 'image/jpeg'
      : filename.endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return {
    id,
    teamId,
    teamTaskId: null,
    uploadedBy: 'alice',
    filename,
    mediaType,
    sizeBytes: 512,
    sha256: 'a'.repeat(64),
    extractedTruncated: false,
    previewAvailable: filename.endsWith('.docx') || filename.endsWith('.xlsx'),
    createdAt: now,
  };
}

function authenticate(token = 'preview-token') {
  authSession.authenticate({
    accessToken: token,
    expiresAt: '2099-01-01T00:00:00Z',
    user: { id: 'user-alice', username: 'alice', email: null, emailVerified: false },
  });
}

function renderPreview(item: TeamMaterialView) {
  authenticate();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TeamMaterialPreviewDialog teamId={teamId} material={item} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

function installObjectUrls() {
  let nextUrl = 0;
  const createObjectURL = vi.fn((_blob: Blob) => `blob:team-material-${++nextUrl}`);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  return { createObjectURL, revokeObjectURL };
}

function installBlobRoute(item: TeamMaterialView, bytes = 'document bytes', blobType = item.mediaType) {
  const blobResponse = vi.fn(() => new HttpResponse(new Blob([bytes], { type: blobType }), {
    headers: { 'Content-Disposition': `attachment; filename="${item.filename}"` },
  }));
  server.use(http.get(`${previewUrl}/${item.id}/download`, blobResponse));
  return blobResponse;
}

afterEach(() => {
  cleanup();
  authSession.clear('logout');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('renders image blobs and supports zoom, reset, close and Object URL cleanup', async () => {
  const user = userEvent.setup();
  const image = material('diagram.jpg');
  const urls = installObjectUrls();
  installBlobRoute(image);
  const onClose = vi.fn();
  authenticate();
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={image} onClose={onClose} />
  </QueryClientProvider>);

  const preview = await screen.findByRole('img', { name: image.filename });
  expect(preview).toHaveAttribute('src', 'blob:team-material-1');
  expect(screen.getByText('100%')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '放大图片' }));
  expect(preview).toHaveStyle({ transform: 'scale(1.25)' });
  expect(screen.getByText('125%')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '重置缩放' }));
  expect(preview).toHaveStyle({ transform: 'scale(1)' });

  await user.click(screen.getByRole('button', { name: '关闭预览' }));
  expect(onClose).toHaveBeenCalledOnce();
  view.unmount();
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
});

it('shows PDF in a titled iframe and provides a safe new window and download actions', async () => {
  const user = userEvent.setup();
  const pdf = material('guide.pdf');
  const urls = installObjectUrls();
  installBlobRoute(pdf, 'document bytes', 'application/octet-stream');
  const open = vi.fn();
  vi.stubGlobal('open', open);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const view = renderPreview(pdf);

  const frame = await screen.findByTitle(`PDF 预览：${pdf.filename}`);
  expect(frame).toHaveAttribute('src', 'blob:team-material-1');
  expect(urls.createObjectURL.mock.calls[0]?.[0]?.type).toBe('application/pdf');
  await user.click(screen.getByRole('button', { name: '新窗口打开 PDF' }));
  expect(open).toHaveBeenCalledExactlyOnceWith('blob:team-material-1', '_blank', 'noopener,noreferrer');
  await user.click(screen.getByRole('button', { name: '下载资料' }));
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector(`a[download="${pdf.filename}"]`)).toBeNull();
  expect(urls.revokeObjectURL).not.toHaveBeenCalled();
  view.unmount();
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
});

it('renders DOCX paragraphs and tables as text and reports global truncation', async () => {
  const docx = material('requirements.docx');
  server.use(http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
    kind: 'DOCX',
    blocks: [
      { type: 'paragraph', text: '<script>window.previewPwned = true</script>' },
      { type: 'table', rows: [['Task', 'Points'], ['Read', '10']] },
    ],
    truncated: true,
  })));
  renderPreview(docx);

  expect(await screen.findByText('<script>window.previewPwned = true</script>')).toBeVisible();
  expect(document.querySelector('script')).toBeNull();
  expect(screen.getByRole('table', { name: '文档表格 1' })).toBeVisible();
  expect(screen.getByText('Task')).toBeVisible();
  expect(screen.getByText('部分内容未显示')).toBeVisible();
  expect(screen.getByRole('button', { name: '下载资料' })).toBeVisible();
});

it('renders XLSX sheet tabs, scrollable data and worksheet truncation notices', async () => {
  const user = userEvent.setup();
  const xlsx = material('grades.xlsx');
  server.use(http.get(`${previewUrl}/${xlsx.id}/preview`, () => HttpResponse.json({
    kind: 'XLSX',
    sheets: [
      { name: 'Grades', rows: [['Student', 'Score'], ['Ana', '100']], truncated: true },
      { name: 'Attendance', rows: [['Student', 'Days'], ['Ana', '5']], truncated: false },
    ],
    truncated: false,
  })));
  renderPreview(xlsx);

  const tabs = await screen.findAllByRole('tab');
  expect(tabs.map((tab) => tab.textContent)).toEqual(['Grades', 'Attendance']);
  expect(screen.getByRole('table', { name: '工作表 Grades' })).toBeVisible();
  expect(screen.getByText('工作表内容已截断')).toBeVisible();
  await user.click(screen.getByRole('tab', { name: 'Attendance' }));
  expect(screen.getByRole('table', { name: '工作表 Attendance' })).toBeVisible();
  expect(screen.getByText('Days')).toBeVisible();
  expect(screen.queryByText('工作表内容已截断')).toBeNull();
});

it('reports an empty DOCX document without leaving the preview busy', async () => {
  const docx = material('empty.docx');
  server.use(http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
    kind: 'DOCX', blocks: [], truncated: false,
  })));
  renderPreview(docx);

  expect(await screen.findByText('文档中没有可显示的内容')).toBeVisible();
});

it('downloads structured source files with a temporary URL that is revoked immediately', async () => {
  const user = userEvent.setup();
  const docx = material('download.docx');
  const urls = installObjectUrls();
  server.use(
    http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
      kind: 'DOCX', blocks: [{ type: 'paragraph', text: 'Readable preview' }], truncated: false,
    })),
    http.get(`${previewUrl}/${docx.id}/download`, () => new HttpResponse(new Blob(['word bytes']), {
      headers: { 'Content-Disposition': 'attachment; filename="download.docx"' },
    })),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  renderPreview(docx);

  await screen.findByText('Readable preview');
  await user.click(screen.getByRole('button', { name: '下载资料' }));

  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(urls.createObjectURL).toHaveBeenCalledOnce();
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
});

it('keeps an inner preview cancel from cancelling its outer task drawer', async () => {
  const user = userEvent.setup();
  const xlsx = material('task.xlsx');
  const outerCancel = vi.fn();
  server.use(
    http.get('/api/v1/teams/team-1/tasks/task-1', () => HttpResponse.json({
      task: {
        id: 'task-1', teamId, title: 'Task', description: 'Requirements', templateId: 'python-console',
        createdBy: 'captain', projectCount: 0, myProjectId: null, createdAt: now, updatedAt: now,
      },
      template: { id: 'python-console', language: 'python', service: false, defaultPort: 8000, displayCommand: 'python main.py' },
      materials: [xlsx],
      myProject: null,
    })),
    http.get(`${previewUrl}/${xlsx.id}/preview`, () => HttpResponse.json({
      kind: 'XLSX', sheets: [{ name: 'Sheet 1', rows: [], truncated: false }], truncated: false,
    })),
  );
  authenticate();
  const client = new QueryClient();
  render(<MemoryRouter><QueryClientProvider client={client}>
    <TeamTaskDrawer context={{ teamId, teamName: 'Team', teamTaskId: 'task-1', teamTaskTitle: 'Task' }}
      onClose={outerCancel} />
  </QueryClientProvider></MemoryRouter>);

  await user.click(await screen.findByRole('button', { name: '预览 task.xlsx' }));
  const inner = await screen.findByRole('dialog', { name: `预览 ${xlsx.filename}` });
  const cancel = new Event('cancel', { bubbles: true, cancelable: true });
  act(() => inner.dispatchEvent(cancel));
  expect(cancel.defaultPrevented).toBe(true);
  expect(outerCancel).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: '任务要求与团队资料' })).toHaveAttribute('open');
  expect(screen.queryByRole('dialog', { name: `预览 ${xlsx.filename}` })).toBeNull();
});

it('closes and revokes an open preview when the owning material is removed', async () => {
  const user = userEvent.setup();
  const image = material('removed.jpg', 'removed-material');
  const urls = installObjectUrls();
  installBlobRoute(image);
  authenticate();
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>
    <TeamMaterials teamId={teamId} materials={[image]} />
  </QueryClientProvider>);
  await user.click(screen.getByRole('button', { name: '预览 removed.jpg' }));
  expect(await screen.findByRole('img', { name: image.filename })).toBeVisible();

  view.rerender(<QueryClientProvider client={client}><TeamMaterials teamId={teamId} materials={[]} /></QueryClientProvider>);

  await waitFor(() => expect(screen.queryByRole('dialog', { name: `预览 ${image.filename}` })).toBeNull());
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
});

it('aborts the prior file request and ignores its late response when switching materials', async () => {
  const first = material('slow.jpg', 'slow-material');
  const second = material('current.jpg', 'current-material');
  const urls = installObjectUrls();
  let releaseFirst: (() => void) | undefined;
  let firstSignal: AbortSignal | undefined;
  server.use(
    http.get(`${previewUrl}/${first.id}/download`, async ({ request }) => {
      firstSignal = request.signal;
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
      return new HttpResponse(new Blob(['stale image'], { type: first.mediaType }));
    }),
    http.get(`${previewUrl}/${second.id}/download`, () => new HttpResponse(new Blob(['current image'], {
      type: second.mediaType,
    }))),
  );
  authenticate();
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={first} onClose={vi.fn()} />
  </QueryClientProvider>);
  await waitFor(() => expect(firstSignal).toBeDefined());

  view.rerender(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={second} onClose={vi.fn()} />
  </QueryClientProvider>);

  expect(firstSignal?.aborted).toBe(true);
  expect(await screen.findByRole('img', { name: second.filename })).toBeVisible();
  releaseFirst?.();
  await waitFor(() => expect(urls.createObjectURL).toHaveBeenCalledOnce());
  expect(urls.createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ size: 13 }));
  view.unmount();
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
});

it('revokes a loaded material URL when the preview switches to another material', async () => {
  const first = material('first-preview.jpg', 'first-preview');
  const second = material('second-preview.jpg', 'second-preview');
  const urls = installObjectUrls();
  installBlobRoute(first, 'first image');
  installBlobRoute(second, 'second image');
  authenticate();
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={first} onClose={vi.fn()} />
  </QueryClientProvider>);
  expect(await screen.findByRole('img', { name: first.filename })).toBeVisible();

  view.rerender(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={second} onClose={vi.fn()} />
  </QueryClientProvider>);

  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:team-material-1');
  expect(await screen.findByRole('img', { name: second.filename })).toBeVisible();
  view.unmount();
  expect(urls.revokeObjectURL.mock.calls).toEqual([['blob:team-material-1'], ['blob:team-material-2']]);
});

it('aborts a pending blob request when the preview closes', async () => {
  const user = userEvent.setup();
  const image = material('close-pending.jpg', 'close-pending');
  let requestSignal: AbortSignal | undefined;
  let releaseResponse: (() => void) | undefined;
  server.use(http.get(`${previewUrl}/${image.id}/download`, async ({ request }) => {
    requestSignal = request.signal;
    await new Promise<void>((resolve) => { releaseResponse = resolve; });
    return new HttpResponse(new Blob(['late image'], { type: image.mediaType }));
  }));
  authenticate();
  const client = new QueryClient();
  function PreviewHost() {
    const [open, setOpen] = useState(true);
    return open ? <TeamMaterialPreviewDialog teamId={teamId} material={image} onClose={() => setOpen(false)} /> : null;
  }
  render(<QueryClientProvider client={client}><PreviewHost /></QueryClientProvider>);
  await waitFor(() => expect(requestSignal).toBeDefined());

  await user.click(screen.getByRole('button', { name: '关闭预览' }));

  expect(requestSignal?.aborted).toBe(true);
  expect(screen.queryByRole('dialog', { name: `预览 ${image.filename}` })).toBeNull();
  releaseResponse?.();
});

it('does not create an image URL when the authenticated snapshot changes during fetch', async () => {
  const image = material('pending.jpg', 'pending-material');
  const urls = installObjectUrls();
  let resolveResponse: (() => void) | undefined;
  server.use(http.get(`${previewUrl}/${image.id}/download`, async () => {
    await new Promise<void>((resolve) => { resolveResponse = resolve; });
    return new HttpResponse(new Blob(['image'], { type: image.mediaType }));
  }));
  authenticate('shared-token');
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <TeamMaterialPreviewDialog teamId={teamId} material={image} onClose={vi.fn()} />
  </QueryClientProvider>);
  await waitFor(() => expect(resolveResponse).toBeTypeOf('function'));
  act(() => authenticate('shared-token'));
  resolveResponse?.();
  await waitFor(() => expect(screen.queryByLabelText('正在加载资料预览')).toBeNull());

  expect(urls.createObjectURL).not.toHaveBeenCalled();
  expect(screen.getByText('登录状态已变化，请重新打开资料预览。')).toBeVisible();
});

it('shows an opaque error for invalid structured responses and offers retry', async () => {
  const docx = material('corrupt.docx');
  server.use(http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
    kind: 'DOCX', blocks: [{ type: 'script', text: '<script />' }], truncated: false,
  })));
  renderPreview(docx);

  expect(await screen.findByText('无法加载该资料预览，请稍后重试。')).toBeVisible();
  expect(screen.queryByText(/Invalid team material preview/)).toBeNull();
  expect(screen.getByRole('button', { name: '重试加载预览' })).toBeVisible();
});

it('uses the localized team-material message for a preview API error', async () => {
  const docx = material('unsupported.docx');
  server.use(http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
    code: 'TEAM_MATERIAL_PREVIEW_UNSUPPORTED',
    message: 'Structured preview is only available for DOCX and XLSX materials',
    traceId: 'preview-error',
  }, { status: 422 })));
  renderPreview(docx);

  expect(await screen.findByText('此资料格式暂不支持预览。')).toBeVisible();
});

it('opens the shared TeamMaterials preview button for structured documents', async () => {
  const user = userEvent.setup();
  const docx = material('shared.docx');
  server.use(http.get(`${previewUrl}/${docx.id}/preview`, () => HttpResponse.json({
    kind: 'DOCX', blocks: [{ type: 'paragraph', text: 'Shared viewer' }], truncated: false,
  })));
  authenticate();
  render(<QueryClientProvider client={new QueryClient()}>
    <TeamMaterials teamId={teamId} materials={[docx]} />
  </QueryClientProvider>);

  await user.click(screen.getByRole('button', { name: '预览 shared.docx' }));
  expect(await screen.findByRole('dialog', { name: `预览 ${docx.filename}` })).toBeVisible();
  expect(await screen.findByText('Shared viewer')).toBeVisible();
});
