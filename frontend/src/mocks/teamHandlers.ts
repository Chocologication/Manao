import { http, HttpResponse, type HttpResponseResolver } from 'msw';
import type { AuthUser } from '../contracts/auth';
import { RUNTIME_TEMPLATE_META, type ProjectRuntimeConfig, type ProjectSummary, type RuntimeTemplateId } from '../contracts/project';
import { contentDispositionHeader } from './fileFixtures';
import { issueLogTicket } from './runSocket';
import { getActiveRun, getRun, listRuns } from './runState';
import {
  createOwnedProject,
  findOwnedProjectCreation,
  findMockUser,
  readOwnedProjectSummary,
  registerTeamStateReset,
  removeOwnedProject,
} from './state';

type MockMember = {
  userId: string;
  username: string;
  role: 'CAPTAIN' | 'MEMBER';
  state: 'ACTIVE';
  joinedAt: string;
};
type MockTask = {
  id: string;
  teamId: string;
  title: string;
  description: string;
  templateId: RuntimeTemplateId;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
type MockMaterial = {
  id: string;
  teamId: string;
  teamTaskId: string | null;
  uploadedBy: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  extractedTruncated: boolean;
  previewAvailable: boolean;
  createdAt: string;
};
type MockInvitation = {
  id: string;
  teamId: string;
  teamName: string;
  inviterUsername: string;
  inviteeId: string;
  inviteeUsername: string;
  state: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
  createdAt: string;
  respondedAt: string | null;
};
type MockTeam = {
  id: string;
  name: string;
  description: string;
  captainId: string;
  createdAt: string;
  updatedAt: string;
  cleanupAfter: number | null;
  members: Map<string, MockMember>;
  tasks: Map<string, MockTask>;
  materials: Map<string, { view: MockMaterial; bytes: ArrayBuffer }>;
  invitations: Map<string, MockInvitation>;
};
type TeamProject = { teamId: string; taskId: string; ownerId: string };

const teams = new Map<string, MockTeam>();
const teamProjects = new Map<string, TeamProject>();
const cleanupDelayMs = 2_000;
const maxUploadBytes = 8 * 1024 * 1024;
const mediaTypes = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['pdf', 'application/pdf'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
]);

registerTeamStateReset(() => {
  teams.clear();
  teamProjects.clear();
});

export function withMockTeamContext(project: ProjectSummary): ProjectSummary {
  const association = teamProjects.get(project.id);
  const team = association && teams.get(association.teamId);
  const task = association && team?.tasks.get(association.taskId);
  if (!team || !task) return project;
  const teamContext = { teamId: team.id, teamName: team.name, teamTaskId: task.id, teamTaskTitle: task.title };
  return { ...project, teamContext };
}

export function listMockTeamMaterials(teamId: string, taskId: string, userId: string): MockMaterial[] {
  const team = teams.get(teamId);
  if (!team || team.cleanupAfter !== null || !team.members.has(userId)) return [];
  return [...team.materials.values()].map(({ view }) => view)
    .filter(material => material.teamTaskId === null || material.teamTaskId === taskId);
}

export function removeMockTeamProject(projectId: string): void {
  const association = teamProjects.get(projectId);
  if (!association) return;
  removeOwnedProject(association.ownerId, projectId);
  teamProjects.delete(projectId);
}

export function settleMockTeamCleanup(): void {
  for (const team of teams.values()) {
    if (team.cleanupAfter === null || team.cleanupAfter > Date.now()) continue;
    for (const [projectId, project] of teamProjects) {
      if (project.teamId === team.id) removeMockTeamProject(projectId);
    }
    teams.delete(team.id);
  }
}

class MockTeamError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function invalid(): never {
  throw new MockTeamError('VALIDATION_ERROR', 422);
}
function missingTeam(): never {
  throw new MockTeamError('TEAM_NOT_FOUND', 404);
}
function missingEntry(): never {
  throw new MockTeamError('ENTRY_NOT_FOUND', 404);
}

function requireTeam(teamId: string, userId: string, captainOnly = false): MockTeam {
  const team = teams.get(teamId);
  if (!team?.members.has(userId) || (captainOnly && team.captainId !== userId)) missingTeam();
  return team;
}
function requireActive(team: MockTeam): void {
  if (team.cleanupAfter !== null) throw new MockTeamError('TEAM_DISBANDING', 409);
}
function requireTask(team: MockTeam, taskId: string): MockTask {
  const task = team.tasks.get(taskId);
  if (!task) throw new MockTeamError('TEAM_TASK_NOT_FOUND', 404);
  return task;
}
function requireMaterial(team: MockTeam, materialId: string) {
  const material = team.materials.get(materialId);
  if (!material) throw new MockTeamError('TEAM_MATERIAL_NOT_FOUND', 404);
  return material;
}
function findOwnTaskProject(task: MockTask, ownerId: string) {
  return [...teamProjects].find(([, project]) => project.taskId === task.id && project.ownerId === ownerId);
}

const now = () => new Date().toISOString();
const noStore = { 'Cache-Control': 'no-store' };
function json(body: Parameters<typeof HttpResponse.json>[0], status = 200) {
  return HttpResponse.json(body, { status, headers: noStore });
}
const empty = () => new HttpResponse(null, { status: 204, headers: noStore });
function field(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) invalid();
  return value.trim();
}
function projectView(userId: string, projectId: string) {
  const project = readOwnedProjectSummary(userId, projectId);
  return project && withMockTeamContext(project);
}
function teamSummary(team: MockTeam, member: MockMember) {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    captainId: team.captainId,
    role: member.role,
    state: team.cleanupAfter === null ? 'ACTIVE' : 'DISBANDING',
    memberCount: team.members.size,
    taskCount: team.tasks.size,
    materialCount: team.materials.size,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  };
}
function taskView(task: MockTask, userId: string) {
  return {
    ...task,
    projectCount: [...teamProjects.values()].filter((project) => project.taskId === task.id).length,
    myProjectId: findOwnTaskProject(task, userId)?.[0] ?? null,
  };
}
function progress(team: MockTeam) {
  return {
    teamId: team.id,
    state: 'DISBANDING',
    remainingProjects: [...teamProjects.values()].filter((project) => project.teamId === team.id).length,
    remainingMaterials: team.materials.size,
  };
}
function pendingInvitations(team: MockTeam) {
  return [...team.invitations.values()].filter((item) => item.state === 'PENDING');
}
function templateView(id: RuntimeTemplateId) {
  const { web, defaultTargetPort } = RUNTIME_TEMPLATE_META[id];
  let language: string;
  let displayCommand: string;
  if (id.startsWith('python-')) {
    language = 'python';
    displayCommand = web ? 'python -u -m uvicorn app.main:app' : 'python -u main.py';
  } else if (id.startsWith('node-')) {
    language = id.startsWith('node-typescript-') ? 'typescript' : 'javascript';
    displayCommand = 'pnpm start';
  } else {
    language = 'java';
    displayCommand = web ? 'mvn -q -DskipTests spring-boot:run' : 'mvn -q -DskipTests compile exec:java';
  }
  return { id, language, service: web, defaultPort: defaultTargetPort, displayCommand };
}
function memberView(user: Pick<AuthUser, 'id' | 'username'>, role: MockMember['role']): MockMember {
  return { userId: user.id, username: user.username, role, state: 'ACTIVE', joinedAt: now() };
}

type Options = {
  authorize(request: Request): { user: AuthUser } | { response: Response };
  parseRuntimeFromBody(record: Record<string, unknown>): { ok: true; runtime: ProjectRuntimeConfig | null } | { ok: false };
};
type TeamResponseResolver = HttpResponseResolver<Record<string, string>, never, undefined>;
type TeamRoute = Parameters<TeamResponseResolver>[0] & {
  user: AuthUser;
  teamId: string;
  taskId: string;
  projectId: string;
  runId: string;
};

export function createTeamHandlers({ authorize, parseRuntimeFromBody }: Options) {
  const root = '/api/v1/teams';
  const teamPath = root + '/:teamId';
  const taskPath = teamPath + '/tasks/:taskId';
  const materialPath = teamPath + '/materials/:materialId';
  const invitationsPath = '/api/v1/team-invitations';
  const projectPath = taskPath + '/projects/:projectId';
  const runsPath = projectPath + '/runs';

  function route(resolve: (input: TeamRoute) => Response | Promise<Response>): TeamResponseResolver {
    return async (input) => {
      const auth = authorize(input.request);
      if ('response' in auth) return auth.response;
      settleMockTeamCleanup();
      const ids = {
        teamId: String(input.params.teamId ?? ''),
        taskId: String(input.params.taskId ?? ''),
        projectId: String(input.params.projectId ?? ''),
        runId: String(input.params.runId ?? ''),
      };
      try {
        return await resolve({ ...input, ...ids, user: auth.user });
      } catch (error) {
        if (!(error instanceof MockTeamError)) throw error;
        return json({ code: error.code, message: error.message, traceId: 'mock-team' }, error.status);
      }
    };
  }

  function captainProject({ user, teamId, taskId, projectId }: TeamRoute) {
    const team = teams.get(teamId);
    if (!team || team.captainId !== user.id || team.cleanupAfter !== null || !team.tasks.has(taskId)) missingEntry();
    const association = teamProjects.get(projectId);
    if (!association || association.teamId !== teamId || association.taskId !== taskId) missingEntry();
    const member = team.members.get(association.ownerId);
    const project = projectView(association.ownerId, projectId);
    if (!member || !project) missingEntry();
    return { member, project };
  }

  function invitationAction(invitationId: string, user: AuthUser, accept: boolean) {
    for (const team of teams.values()) {
      const invitation = team.invitations.get(invitationId);
      if (invitation?.inviteeId !== user.id) continue;
      requireActive(team);
      if (invitation.state !== 'PENDING') throw new MockTeamError('TEAM_INVITATION_NOT_PENDING', 409);
      if (accept && team.members.size >= 5) throw new MockTeamError('TEAM_MEMBER_LIMIT_REACHED', 409);
      invitation.state = accept ? 'ACCEPTED' : 'DECLINED';
      invitation.respondedAt = now();
      if (!accept) return empty();
      const member = memberView(user, 'MEMBER');
      team.members.set(user.id, member);
      return json(teamSummary(team, member));
    }
    throw new MockTeamError('TEAM_INVITATION_NOT_FOUND', 404);
  }

  return [
    http.get(root, route(({ user }) => json([...teams.values()].flatMap((team) => {
      const member = team.members.get(user.id);
      return member ? [teamSummary(team, member)] : [];
    })))),
    http.post(root, route(async ({ request, user }) => {
      if ([...teams.values()].filter((team) => team.captainId === user.id).length >= 5) {
        throw new MockTeamError('TEAM_LIMIT_REACHED', 409);
      }
      const body = await request.json() as Record<string, unknown>;
      const member = memberView(user, 'CAPTAIN');
      const team: MockTeam = {
        id: crypto.randomUUID(), name: field(body, 'name'),
        description: typeof body.description === 'string' ? body.description : '',
        captainId: user.id, createdAt: member.joinedAt, updatedAt: member.joinedAt, cleanupAfter: null,
        members: new Map([[user.id, member]]), tasks: new Map(), materials: new Map(), invitations: new Map(),
      };
      teams.set(team.id, team);
      return json(teamSummary(team, member), 201);
    })),
    http.get(teamPath, route(({ teamId, user }) => {
      const team = requireTeam(teamId, user.id);
      if (team.cleanupAfter !== null && team.captainId !== user.id) missingTeam();
      return json({
        team: teamSummary(team, team.members.get(user.id)!),
        members: [...team.members.values()],
        pendingInvitationCount: pendingInvitations(team).length,
        ...(team.cleanupAfter === null ? {} : { disbandProgress: progress(team) }),
      });
    })),
    http.patch(teamPath, route(async ({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const body = await request.json() as Record<string, unknown>;
      if (body.name !== undefined) team.name = field(body, 'name');
      if (typeof body.description === 'string') team.description = body.description;
      team.updatedAt = now();
      return json(teamSummary(team, team.members.get(user.id)!));
    })),
    http.post(teamPath + '/disband', route(async ({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      const body = await request.json() as Record<string, unknown>;
      if (body.confirmName !== team.name) invalid();
      team.cleanupAfter ??= Date.now() + cleanupDelayMs;
      for (const invitation of pendingInvitations(team)) invitation.state = 'CANCELLED';
      return json(progress(team), 202);
    })),
    http.get(teamPath + '/invitations', route(({ teamId, user }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      return json(pendingInvitations(team));
    })),
    http.post(teamPath + '/invitations', route(async ({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const invitee = findMockUser(field(await request.json() as Record<string, unknown>, 'identifier'));
      if (!invitee) throw new MockTeamError('TEAM_INVITEE_NOT_FOUND', 404);
      if (team.members.has(invitee.id)) throw new MockTeamError('TEAM_ALREADY_MEMBER', 409);
      if (team.members.size >= 5) throw new MockTeamError('TEAM_MEMBER_LIMIT_REACHED', 409);
      if (pendingInvitations(team).some((item) => item.inviteeId === invitee.id)) {
        throw new MockTeamError('TEAM_INVITATION_ALREADY_PENDING', 409);
      }
      const invitation: MockInvitation = {
        id: crypto.randomUUID(), teamId, teamName: team.name, inviterUsername: user.username,
        inviteeId: invitee.id, inviteeUsername: invitee.username, state: 'PENDING', createdAt: now(), respondedAt: null,
      };
      team.invitations.set(invitation.id, invitation);
      return json(invitation, 201);
    })),
    http.delete(teamPath + '/invitations/:invitationId', route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const invitation = team.invitations.get(String(params.invitationId));
      if (!invitation) throw new MockTeamError('TEAM_INVITATION_NOT_FOUND', 404);
      if (invitation.state !== 'PENDING') throw new MockTeamError('TEAM_INVITATION_NOT_PENDING', 409);
      invitation.state = 'CANCELLED';
      invitation.respondedAt = now();
      return empty();
    })),
    http.get(invitationsPath, route(({ user }) => json([...teams.values()]
      .flatMap(pendingInvitations).filter((item) => item.inviteeId === user.id)))),
    http.post(invitationsPath + '/:invitationId/accept', route(({ params, user }) =>
      invitationAction(String(params.invitationId), user, true))),
    http.post(invitationsPath + '/:invitationId/decline', route(({ params, user }) =>
      invitationAction(String(params.invitationId), user, false))),
    http.delete(teamPath + '/members/:userId', route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id, true);
      return removeMember(team, String(params.userId));
    })),
    http.post(teamPath + '/leave', route(({ teamId, user }) =>
      removeMember(requireTeam(teamId, user.id), user.id))),
    http.get(teamPath + '/tasks', route(({ teamId, user }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      return json([...team.tasks.values()].map((task) => taskView(task, user.id)));
    })),
    http.post(teamPath + '/tasks', route(async ({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const body = await request.json() as Record<string, unknown>;
      const templateId = field(body, 'templateId') as RuntimeTemplateId;
      if (!Object.hasOwn(RUNTIME_TEMPLATE_META, templateId)) invalid();
      const task: MockTask = {
        id: crypto.randomUUID(), teamId, title: field(body, 'title'), description: field(body, 'description'),
        templateId, createdBy: user.id, createdAt: now(), updatedAt: now(),
      };
      team.tasks.set(task.id, task);
      return json(taskView(task, user.id), 201);
    })),
    http.get(taskPath, route(({ teamId, taskId, user }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const task = requireTask(team, taskId);
      const view = taskView(task, user.id);
      const project = view.myProjectId && projectView(user.id, view.myProjectId);
      return json({
        task: view,
        template: templateView(task.templateId),
        materials: [...team.materials.values()].map(({ view }) => view).filter((item) => item.teamTaskId === taskId),
        myProject: project ? { id: project.id, name: project.name, state: project.state } : null,
      });
    })),
    http.patch(taskPath, route(async ({ teamId, taskId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const task = requireTask(team, taskId);
      const body = await request.json() as Record<string, unknown>;
      if (body.title !== undefined) task.title = field(body, 'title');
      if (body.description !== undefined) task.description = field(body, 'description');
      task.updatedAt = now();
      return json(taskView(task, user.id));
    })),
    http.post(taskPath + '/projects', route(async ({ teamId, taskId, user, request }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const task = requireTask(team, taskId);
      const body = await request.json() as Record<string, unknown>;
      if (body.templateId != null && body.templateId !== task.templateId) {
        throw new MockTeamError('TEAM_TEMPLATE_LOCKED', 409);
      }
      const runtime = parseRuntimeFromBody({ ...body, templateId: task.templateId });
      if (!runtime.ok) invalid();
      const name = field(body, 'name');
      const creationKey = field(body, 'creationKey');
      const replay = findOwnedProjectCreation(user.id, creationKey);
      if (replay) {
        const project = teamProjects.get(replay.id);
        if (project?.taskId !== taskId || JSON.stringify(replay.runtime) !== JSON.stringify(runtime.runtime)) {
          throw new MockTeamError('CREATE_REQUEST_MISMATCH', 409);
        }
        return json(withMockTeamContext(replay), 201);
      }
      if (findOwnTaskProject(task, user.id)) {
        throw new MockTeamError('TEAM_TASK_PROJECT_ALREADY_EXISTS', 409);
      }
      if ([...teamProjects.values()].filter((project) => project.teamId === teamId).length >= 5) {
        throw new MockTeamError('TEAM_PROJECT_LIMIT_REACHED', 409);
      }
      const created = createOwnedProject(user.id, name, { creationKey, runtime: runtime.runtime, teamProject: true });
      if (created.status !== 'created') throw new MockTeamError('TEAM_PROJECT_LIMIT_REACHED', 409);
      teamProjects.set(created.project.id, { teamId, taskId, ownerId: user.id });
      return json(withMockTeamContext(created.project), 201);
    })),
    http.get(teamPath + '/materials', route(({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const taskId = new URL(request.url).searchParams.get('taskId');
      if (taskId !== null) requireTask(team, taskId);
      return json([...team.materials.values()].map(({ view }) => view)
        .filter((material) => taskId === null || material.teamTaskId === taskId));
    })),
    http.post(teamPath + '/materials', route(async ({ teamId, user, request }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const data = await request.formData();
      const file = data.get('file');
      const teamTaskId = data.get('teamTaskId') ?? new URL(request.url).searchParams.get('teamTaskId');
      if (!file || typeof file === 'string' || (teamTaskId !== null && typeof teamTaskId !== 'string')) invalid();
      if (teamTaskId !== null) requireTask(team, teamTaskId);
      const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
      const mediaType = mediaTypes.get(extension);
      if (!mediaType) throw new MockTeamError('TEAM_MATERIAL_UNSUPPORTED', 422);
      if (file.size > maxUploadBytes) throw new MockTeamError('TEAM_MATERIAL_TOO_LARGE', 422);
      // The mock stores opaque bytes. Parsing and storage capacity belong to real-service acceptance.
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
      const view: MockMaterial = {
        id: crypto.randomUUID(), teamId, teamTaskId, uploadedBy: user.id, filename: file.name, mediaType,
        sizeBytes: file.size, sha256, extractedTruncated: false,
        previewAvailable: extension === 'docx' || extension === 'xlsx', createdAt: now(),
      };
      team.materials.set(view.id, { view, bytes });
      return json(view, 201);
    })),
    http.get(materialPath + '/download', route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const { view, bytes } = requireMaterial(team, String(params.materialId));
      return new HttpResponse(bytes, {
        headers: {
          ...noStore, 'Content-Type': view.mediaType, 'Content-Length': String(bytes.byteLength),
          'Content-Disposition': contentDispositionHeader(view.filename), 'X-Content-Type-Options': 'nosniff',
        },
      });
    })),
    http.get(materialPath + '/preview-content', route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const { view, bytes } = requireMaterial(team, String(params.materialId));
      if (!/\.(pdf|jpe?g)$/i.test(view.filename)) {
        throw new MockTeamError('TEAM_MATERIAL_PREVIEW_UNSUPPORTED', 422);
      }
      return new HttpResponse(bytes, {
        headers: {
          ...noStore,
          'Content-Type': 'application/vnd.manao.material-preview',
          'Content-Length': String(bytes.byteLength),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    })),
    http.get(materialPath + '/preview', route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id);
      requireActive(team);
      const { view } = requireMaterial(team, String(params.materialId));
      if (view.filename.toLowerCase().endsWith('.docx')) {
        return json({
          kind: 'DOCX',
          blocks: [
            { type: 'paragraph', text: `Mock preview for ${view.filename}` },
            { type: 'table', rows: [['Mock table cell']] },
          ],
          truncated: true,
        });
      }
      if (view.filename.toLowerCase().endsWith('.xlsx')) {
        return json({
          kind: 'XLSX',
          sheets: [
            { name: 'Sheet1', rows: [[`Mock preview for ${view.filename}`]], truncated: true },
            { name: 'Summary', rows: [['Second worksheet']], truncated: false },
          ],
          truncated: false,
        });
      }
      throw new MockTeamError('TEAM_MATERIAL_PREVIEW_UNSUPPORTED', 422);
    })),
    http.delete(materialPath, route(({ teamId, user, params }) => {
      const team = requireTeam(teamId, user.id, true);
      requireActive(team);
      const material = requireMaterial(team, String(params.materialId));
      team.materials.delete(material.view.id);
      return empty();
    })),
    http.get(taskPath + '/projects', route(({ teamId, taskId, user }) => {
      const team = teams.get(teamId);
      const task = team?.tasks.get(taskId);
      if (!team || !task || team.captainId !== user.id || team.cleanupAfter !== null) missingEntry();
      return json([...team.members.values()].map((member) => {
        const own = findOwnTaskProject(task, member.userId);
        const project = own ? projectView(member.userId, own[0]) : null;
        const latestRun = project ? listRuns(project.id, { limit: 1 }).items[0] ?? null : null;
        return { member, project, state: project?.state ?? 'NOT_CREATED', latestRun };
      }));
    })),
    http.get(projectPath, route((input) => json(captainProject(input)))),
    http.get(runsPath, route((input) => {
      const { project } = captainProject(input);
      const query = new URL(input.request.url).searchParams;
      const limit = Number(query.get('limit') ?? 20);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid();
      return json(listRuns(project.id, { limit, cursor: query.get('cursor') }));
    })),
    http.get(runsPath + '/active', route((input) => {
      const { project } = captainProject(input);
      return json({ run: getActiveRun(project.id) });
    })),
    http.get(runsPath + '/:runId', route((input) => {
      const { project } = captainProject(input);
      const run = getRun(project.id, input.runId);
      if (!run) missingEntry();
      return json(run);
    })),
    http.post(runsPath + '/:runId/log-ticket', route((input) => {
      const { project } = captainProject(input);
      if (!getRun(project.id, input.runId)) missingEntry();
      return json(issueLogTicket(input.user.id, project.id, input.runId));
    })),
  ];
}

function removeMember(team: MockTeam, userId: string) {
  requireActive(team);
  if (!team.members.has(userId)) missingTeam();
  if (team.captainId === userId) throw new MockTeamError('TEAM_CAPTAIN_CANNOT_LEAVE', 409);
  for (const [id, project] of teamProjects) {
    if (project.teamId === team.id && project.ownerId === userId) removeMockTeamProject(id);
  }
  team.members.delete(userId);
  return empty();
}
