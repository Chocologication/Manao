import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient, setHttpClient } from '@/api/httpClient';
import { StudioConversationPanel } from './StudioConversationPanel';
import { errorText } from './types';

vi.mock('@/features/editor/workspaceSession', () => ({
  useWorkspaceSession: (selector: (state: { activePath: null; dirtyPaths: Set<string> }) => unknown) =>
    selector({ activePath: null, dirtyPaths: new Set() }),
}));
vi.mock('@/features/files/fileQueries', () => ({
  getWorkspaceRevision: () => '7',
  useWorkspaceRevision: () => '7',
}));
vi.mock('../useAgentLiveOutput', () => ({ useAgentLiveOutput: () => ({ latest: null }) }));

const material = { id: 'material-a', teamId: 'team-a', teamTaskId: 'task-a', uploadedBy: 'captain',
  filename: 'brief.pdf', mediaType: 'application/pdf', sizeBytes: 1024, sha256: 'a'.repeat(64),
  extractedTruncated: false, previewAvailable: true, createdAt: new Date(0).toISOString() };
const sharedMaterial = { ...material, id: 'material-shared', teamTaskId: null, filename: 'shared.pdf' };
const otherTaskMaterial = { ...material, id: 'material-other-task', teamTaskId: 'task-b', filename: 'other-task.pdf' };

function renderPanel(
  teamContext?: { teamId: string; teamName: string; teamTaskId: string; teamTaskTitle: string },
  sizeBytes = material.sizeBytes,
  teamMaterials = [material, sharedMaterial, otherTaskMaterial],
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  setHttpClient(new HttpClient({ getAccessToken: () => null, onUnauthorized: vi.fn(), fetchImpl: async (input, init) => {
    const url = String(input); requests.push({ url, init });
    if (url.endsWith('/assistant/models') || url.endsWith('/assistant/conversations')) return Response.json([]);
    if (url.includes('/teams/team-a/materials')) return Response.json(teamMaterials.map(item => ({ ...item, sizeBytes })));
    if (url.endsWith('/assistant/attachments/from-team-material')) {
      const body = JSON.parse(String(init?.body)) as { materialId: string };
      const selected = teamMaterials.find(item => item.id === body.materialId) ?? material;
      return Response.json({ id: 'attachment-a', name: selected.filename, mediaType: selected.mediaType, size: sizeBytes, truncated: false }, { status: 201 });
    }
    return Response.json({});
  } }));
  render(<QueryClientProvider client={queryClient}><StudioConversationPanel
    layout="main" onLayoutChange={vi.fn()} projectId="project-a" userId="user-a" uiActive
    task={null} settledTask={null} pollFailed={false} writePending={false} hasActiveRun={false}
    runAuthorityKnown reloading={false} closePending={false} onTaskAccepted={vi.fn()} onClose={vi.fn()}
    teamContext={teamContext}
  /></QueryClientProvider>);
  return requests;
}

afterEach(() => {
  cleanup();
  setHttpClient(null);
  sessionStorage.clear();
});

describe('Studio team material picker', () => {
  it('maps team import lifecycle conflicts to Chinese messages', () => {
    expect(errorText({ body: { code: 'TEAM_DISBANDING' } })).toContain('团队正在解散');
    expect(errorText({ body: { code: 'TEAM_MEMBER_REMOVING' } })).toContain('成员正在移除');
  });

  it('imports a team material into the draft and accepts local XLSX files', async () => {
    const requests = renderPanel({ teamId: 'team-a', teamName: 'Team A', teamTaskId: 'task-a', teamTaskTitle: 'Task A' });
    const picker = await screen.findByRole('combobox', { name: '从团队资料添加' });
    await waitFor(() => expect(picker).toBeEnabled());
    expect(screen.getByRole('option', { name: 'brief.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'shared.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'other-task.pdf' })).not.toBeInTheDocument();
    expect(requests.find(request => request.url.includes('/teams/team-a/materials'))?.url).not.toContain('taskId=');
    fireEvent.change(picker, { target: { value: 'material-shared' } });

    expect(await screen.findByText('shared.pdf')).toBeInTheDocument();
    await waitFor(() => expect(requests.some(request => request.url.endsWith('/assistant/attachments/from-team-material'))).toBe(true));
    expect(JSON.parse(String(requests.find(request => request.url.endsWith('/assistant/attachments/from-team-material'))?.init?.body)))
      .toEqual({ materialId: 'material-shared' });
    expect(screen.getByLabelText('选择附件').getAttribute('accept')).toContain('.xlsx');
  });

  it('hides the team material picker on personal projects', () => {
    renderPanel();
    expect(screen.queryByRole('combobox', { name: '从团队资料添加' })).not.toBeInTheDocument();
    expect(screen.queryByText(/团队资料/)).not.toBeInTheDocument();
  });

  it('rejects a ninth attachment and an import that exceeds the combined size limit', async () => {
    sessionStorage.setItem('manao.studio.user-a.project-a.draft.new', JSON.stringify({ text: '', mode: 'CHAT', policy: 'REVIEW',
      attachments: Array.from({ length: 8 }, (_, index) => ({ id: `existing-${index}`, name: 'existing', mediaType: 'text/plain', size: 1 })), references: [] }));
    renderPanel({ teamId: 'team-a', teamName: 'Team A', teamTaskId: 'task-a', teamTaskTitle: 'Task A' });
    const picker = await screen.findByRole('combobox', { name: '从团队资料添加' });
    await waitFor(() => expect(picker).toBeEnabled());
    fireEvent.change(picker, { target: { value: 'material-a' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('最多 8 个附件');

    sessionStorage.setItem('manao.studio.user-a.project-a.draft.new', JSON.stringify({ text: '', mode: 'CHAT', policy: 'REVIEW',
      attachments: [{ id: 'large-1', name: 'large 1', mediaType: 'application/pdf', size: 8 * 1024 * 1024 },
        { id: 'large-2', name: 'large 2', mediaType: 'application/pdf', size: 8 * 1024 * 1024 }], references: [] }));
    cleanup();
    renderPanel({ teamId: 'team-a', teamName: 'Team A', teamTaskId: 'task-a', teamTaskTitle: 'Task A' }, 1024);
    const nextPicker = await screen.findByRole('combobox', { name: '从团队资料添加' });
    await waitFor(() => expect(nextPicker).toBeEnabled());
    fireEvent.change(nextPicker, { target: { value: 'material-a' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('总计 16 MiB');
  });
});
