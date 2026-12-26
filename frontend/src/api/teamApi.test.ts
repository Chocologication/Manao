import { afterEach, expect, it, vi } from 'vitest';
import { parseRunId } from '../contracts/run';
import { HttpClient, setHttpClient } from './httpClient';
import * as api from './teamApi';

afterEach(() => {
  setHttpClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function installFetch(response: Response = new Response(null, { status: 204 })) {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response);
  setHttpClient(new HttpClient({
    fetchImpl,
    getAccessToken: () => 'member-token',
    onUnauthorized: vi.fn(),
  }));
  return fetchImpl;
}

it.each([
  ['GET', '/api/v1/teams', () => api.listTeams()],
  ['POST', '/api/v1/teams', () => api.createTeam({ name: 'Team' }), { name: 'Team' }],
  ['GET', '/api/v1/teams/a%2Fb', () => api.getTeam('a/b')],
  ['PATCH', '/api/v1/teams/t', () => api.updateTeam('t', { description: '' }), { description: '' }],
  ['POST', '/api/v1/teams/t/disband', () => api.disbandTeam('t', 'Team'), { confirmName: 'Team' }],
  ['POST', '/api/v1/teams/t/invitations', () => api.inviteTeamMember('t', 'alice'), { identifier: 'alice' }],
  ['GET', '/api/v1/teams/t/invitations', () => api.listTeamInvitations('t')],
  ['DELETE', '/api/v1/teams/t/invitations/i', () => api.cancelTeamInvitation('t', 'i')],
  ['GET', '/api/v1/team-invitations', () => api.listMyPendingInvitations()],
  ['POST', '/api/v1/team-invitations/i/accept', () => api.acceptTeamInvitation('i')],
  ['POST', '/api/v1/team-invitations/i/decline', () => api.declineTeamInvitation('i')],
  ['DELETE', '/api/v1/teams/t/members/m', () => api.removeTeamMember('t', 'm')],
  ['POST', '/api/v1/teams/t/leave', () => api.leaveTeam('t')],
  ['GET', '/api/v1/teams/t/tasks', () => api.listTeamTasks('t')],
  ['GET', '/api/v1/teams/t/tasks/k', () => api.getTeamTask('t', 'k')],
  ['POST', '/api/v1/teams/t/tasks', () => api.createTeamTask('t', {
    title: 'Task', description: 'Requirements', templateId: 'python-console',
  }), { title: 'Task', description: 'Requirements', templateId: 'python-console' }],
  ['PATCH', '/api/v1/teams/t/tasks/k', () => api.updateTeamTask('t', 'k', { title: 'Updated' }), { title: 'Updated' }],
  ['POST', '/api/v1/teams/t/tasks/k/projects', () => api.createTeamTaskProject('t', 'k', {
    name: 'Project', creationKey: 'key', templateId: 'python-fastapi-web',
    publicPorts: [{ name: 'http', targetPort: 8000, publicPort: 30123 }],
  }), {
    name: 'Project', creationKey: 'key', templateId: 'python-fastapi-web',
    publicPorts: [{ name: 'http', targetPort: 8000, publicPort: 30123 }],
  }],
  ['GET', '/api/v1/teams/t/materials?taskId=a%2Fb', () => api.listTeamMaterials('t', 'a/b')],
  ['DELETE', '/api/v1/teams/t/materials/m', () => api.deleteTeamMaterial('t', 'm')],
  ['GET', '/api/v1/teams/t/tasks/k/projects/p', () => api.getCaptainMemberProject('t', 'k', 'p')],
] as const)('sends authenticated %s %s', async (...[method, url, send, body]) => {
  const fetchImpl = installFetch();
  await send();
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer member-token');
});

it('uses the Java task detail response envelope', async () => {
  const detail = {
    task: {
      id: 'k', teamId: 't', title: 'Practice', description: 'Provide a script',
      templateId: 'python-console', createdBy: 'u', projectCount: 0, myProjectId: null,
      createdAt: '2026-12-09T10:00:00Z', updatedAt: '2026-12-09T10:00:00Z',
    },
    template: {
      id: 'python-console', language: 'python', service: false, defaultPort: 8000,
      displayCommand: 'python -u main.py',
    },
    materials: [],
    myProject: null,
  };
  installFetch(Response.json(detail));
  expect(await api.getTeamTask('t', 'k')).toEqual(detail);
});

it('uploads file and task id together and leaves multipart headers to the browser', async () => {
  const fetchImpl = installFetch();
  const file = new File(['content'], 'guide.pdf', { type: 'application/pdf' });

  await api.uploadTeamMaterial('t', file, 'k');

  const [url, options] = fetchImpl.mock.calls[0]!;
  expect(url).toBe('/api/v1/teams/t/materials');
  expect(options?.method).toBe('POST');
  expect(options?.body).toBeInstanceOf(FormData);
  const form = options?.body as FormData;
  expect(form.get('file')).toBe(file);
  expect(form.get('teamTaskId')).toBe('k');
  expect(new Headers(options?.headers).get('Content-Type')).toBeNull();
});

it('rejects invalid materials before sending a request', async () => {
  const fetchImpl = installFetch();
  await expect(api.uploadTeamMaterial('t', new File(['content'], 'guide.exe')))
    .rejects.toMatchObject({ code: 'TEAM_MATERIAL_UNSUPPORTED' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('downloads the authenticated blob using the response filename and revokes its URL', async () => {
  const fetchImpl = installFetch(new Response('document', {
    headers: { 'Content-Disposition': "attachment; filename*=UTF-8''%E6%8C%87%E5%8D%97.pdf" },
  }));
  const createObjectURL = vi.fn(() => 'blob:material');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.href).toBe('blob:material');
    expect(this.download).toBe('指南.pdf');
  });

  await api.downloadTeamMaterial('t', 'a/b', 'fallback.pdf');

  expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/teams/t/materials/a%2Fb/download');
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer member-token');
  expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector('a[download]')).toBeNull();
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:material');
});

it('loads and strictly parses the DOCX/XLSX structured preview response', async () => {
  const payload = { kind: 'DOCX', blocks: [{ type: 'paragraph', text: 'Welcome' }], truncated: false };
  const fetchImpl = installFetch(Response.json(payload, { headers: { 'Cache-Control': 'no-store' } }));
  const signal = new AbortController().signal;

  await expect(api.getTeamMaterialPreview('team/one', 'material/one', signal)).resolves.toEqual(payload);

  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/teams/team%2Fone/materials/material%2Fone/preview',
    expect.objectContaining({ method: 'GET', signal }),
  );
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer member-token');
});

it('fetches binary preview bytes from preview-content with the custom preview Accept header', async () => {
  const fetchImpl = installFetch(new Response(new Uint8Array([37, 80, 68, 70]), {
    headers: { 'Content-Type': api.TEAM_MATERIAL_PREVIEW_CONTENT_TYPE },
  }));
  const signal = new AbortController().signal;

  const bytes = await api.fetchTeamMaterialPreviewBytes('team-1', 'material-1', signal);

  expect(Array.from(bytes)).toEqual([37, 80, 68, 70]);
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/teams/team-1/materials/material-1/preview-content',
    expect.objectContaining({ method: 'GET', signal }),
  );
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Accept')).toBe(
    api.TEAM_MATERIAL_PREVIEW_CONTENT_TYPE,
  );
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer member-token');
});

it('fetches a preview blob with current-session guarding and a fallback filename', async () => {
  const fetchImpl = installFetch(new Response('pdf bytes', {
    headers: { 'Content-Disposition': 'attachment; filename="guide.pdf"' },
  }));
  const signal = new AbortController().signal;

  await expect(api.fetchTeamMaterialBlob('team-1', 'material-1', 'fallback.pdf', signal))
    .resolves.toMatchObject({ filename: 'guide.pdf', blob: expect.any(Blob) });

  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/teams/team-1/materials/material-1/download',
    expect.objectContaining({ method: 'GET', signal }),
  );
  expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer member-token');
});

it('loads a captain run history page with an encoded cursor', async () => {
  const page = { items: [], nextCursor: 'next' };
  const fetchImpl = installFetch(Response.json(page));
  await expect(api.listCaptainMemberRuns('t', 'k', 'p', 'after/+')).resolves.toEqual(page);
  expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/teams/t/tasks/k/projects/p/runs?limit=20&cursor=after%2F%2B');
});

it('keeps the captain active run envelope when there is no run', async () => {
  const fetchImpl = installFetch(Response.json({ run: null }));
  await expect(api.getCaptainActiveRun('t', 'k', 'p')).resolves.toEqual({ run: null });
  expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/teams/t/tasks/k/projects/p/runs/active');
});

it('rejects malformed captain run data', async () => {
  const fetchImpl = installFetch(Response.json({ id: 'wrong' }));
  await expect(api.getCaptainMemberRun('t', 'k', 'p', parseRunId('a/b')))
    .rejects.toThrow('Invalid run response');
  expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/teams/t/tasks/k/projects/p/runs/a%2Fb');
});

it('requests a captain log ticket with the supplied abort signal', async () => {
  const ticket = { ticket: 'ticket-1', expiresAt: '2026-12-09T10:00:00Z' };
  const fetchImpl = installFetch(Response.json(ticket));
  const signal = new AbortController().signal;
  await expect(api.createTeamProjectLogTicket('t', 'k', 'p', parseRunId('r'), signal)).resolves.toEqual(ticket);
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith('/api/v1/teams/t/tasks/k/projects/p/runs/r/log-ticket',
    expect.objectContaining({ method: 'POST', signal }));
});

it('loads the captain board with explicit nulls for uncreated projects', async () => {
  const board = [{
    member: { userId: 'u', username: 'alice', role: 'MEMBER', state: 'ACTIVE', joinedAt: '2026-12-09T10:00:00Z' },
    state: 'NOT_CREATED',
    project: null,
    latestRun: null,
  }];
  const fetchImpl = installFetch(Response.json(board));
  await expect(api.getTeamTaskBoard('t', 'k')).resolves.toEqual(board);
  expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/teams/t/tasks/k/projects');
});
