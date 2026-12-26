import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient, setHttpClient } from '@/api/httpClient';
import { StudioConversationPanel } from './StudioConversationPanel';
import type { Reference, TurnInput } from './types';

vi.mock('@/features/editor/workspaceSession', () => ({
  useWorkspaceSession: (selector: (state: { activePath: string; dirtyPaths: Set<string> }) => unknown) =>
    selector({ activePath: 'about.html', dirtyPaths: new Set() }),
}));
vi.mock('@/features/files/fileQueries', () => ({
  getWorkspaceRevision: () => '7',
  useWorkspaceRevision: () => '7',
}));
vi.mock('../useAgentLiveOutput', () => ({ useAgentLiveOutput: () => ({ latest: null }) }));

afterEach(() => {
  cleanup();
  setHttpClient(null);
  sessionStorage.clear();
});

describe('Studio visual references', () => {
  it.each([
    { path: null, references: [], expected: [] },
    { path: 'src/index.html', references: [], expected: [{ kind: 'file', path: 'src/index.html' }] },
    { path: 'src/index.html', references: [{ kind: 'file', path: 'src/index.html' }], expected: [{ kind: 'file', path: 'src/index.html' }] },
  ] satisfies { path: string | null; references: Reference[]; expected: Reference[] }[])(
    'sends the verified target $path without inferring the active editor file', async ({ path, references, expected }) => {
      const context = '[页面定位]\n选择器：button#start' + (path ? '\n当前项目源码：' + path : '');
      sessionStorage.setItem('manao.studio.user-a.project-a.selected', JSON.stringify('conversation'));
      sessionStorage.setItem('manao.studio.user-a.project-a.draft.conversation', JSON.stringify({
        text: 'change this button', mode: 'TASK', policy: 'REVIEW', attachments: [], references,
        target: { revision: '7', path, label: 'button', context },
      }));
      const sent: TurnInput[] = [];
      setHttpClient(new HttpClient({ getAccessToken: () => null, onUnauthorized: vi.fn(), fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/assistant/models')) return Response.json([{ id: 'model', label: 'Model', tools: true }]);
        if (url.endsWith('/assistant/conversations')) return Response.json([{ id: 'conversation', title: 'Visual task' }]);
        if (url.endsWith('/turns') && init?.method === 'POST') {
          sent.push(JSON.parse(String(init.body)) as TurnInput);
          return Response.json({}, { status: 503 });
        }
        return Response.json([]);
      } }));
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={client}><StudioConversationPanel
        layout="main" onLayoutChange={vi.fn()} projectId="project-a" userId="user-a" uiActive
        task={null} settledTask={null} pollFailed={false} writePending={false} hasActiveRun={false}
        runAuthorityKnown reloading={false} closePending={false} onTaskAccepted={vi.fn()} onClose={vi.fn()}
      /></QueryClientProvider>);

      const send = screen.getByRole('button', { name: '发送消息' });
      await waitFor(() => expect(send).toBeEnabled());
      fireEvent.click(send);
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({
        prompt: 'change this button\n\n' + context, references: expected,
        mode: 'TASK', applyPolicy: 'REVIEW', expectedRevision: '7',
      });
      expect(sent[0]?.prompt).not.toContain('about.html');
      expect(sent[0]?.references).not.toContainEqual({ kind: 'file', path: 'about.html' });
      cleanup();
      client.clear();
    },
  );
});
