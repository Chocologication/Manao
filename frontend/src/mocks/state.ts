import { REGISTRATION_CAPTCHA_PNG } from './registrationCaptcha';
import { DEFAULT_PROJECT_LIMIT } from '../contracts/project';
import type {
  AuthOptionsResponse,
  AuthUser,
  CaptchaResponse,
  EmailCodePurpose,
  LoginResponse,
} from '../contracts/auth';
import type {
  ProjectEndpointState,
  ProjectRuntimeConfig,
  ProjectState,
  ProjectSummary,
} from '../contracts/project';
import {
  clearLargeFileBodyCache,
  createMockEntry,
  ensureWorkspace,
  getMockFile,
  getWorkspaceRevision,
  removeWorkspace,
  resetWorkspaces,
  saveMockFile,
} from './fileFixtures';
import { resetLogTickets } from './runSocket';
import { bootRunState, removeProjectRuns, resetRunState } from './runState';

const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
const PROJECT_LIMIT = DEFAULT_PROJECT_LIMIT;

export const ALICE_SEED_PROJECT_ID = 'prj-alice-notebook';
export const ALICE_WEB_DEMO_PROJECT_ID = 'prj-alice-web';
export const BOB_SEED_PROJECT_ID = 'prj-bob-lab';
export const MOCK_FAILURE_REASON = 'Mock workspace provisioning failed';

type MockUser = {
  id: string;
  username: string;
  password: string;
  email: string | null;
  emailVerified: boolean;
};

type MockProject = {
  id: string;
  ownerId: string;
  name: string;
  state: ProjectState;
  createdAt: string;
  failureReason: string | null;
  observeCount: number;
  runtime: ProjectRuntimeConfig | null;
  creationKey: string | null;
  endpointState: ProjectEndpointState;
  teamProject?: boolean;
};

type IssuedToken = {
  userId: string;
  expiresAt: string;
};

function seedUsers(): MockUser[] {
  return [
    { id: 'usr-alice', username: 'alice', password: 'demo-pass', email: 'alice@example.com', emailVerified: true },
    { id: 'usr-bob', username: 'bob', password: 'demo-pass', email: 'bob@example.com', emailVerified: true },
    // Legacy fixture: an existing account whose email was never bound.
    { id: 'usr-legacy', username: 'legacy', password: 'demo-pass', email: null, emailVerified: false },
  ];
}

let users: MockUser[] = seedUsers();

let projects: MockProject[] = [];
let tokens = new Map<string, IssuedToken>();
let creationKeys = new Map<string, string>();
let nextProjectSeq = 0;
let nextTokenSeq = 0;
let fileRequestCounts = new Map<string, number>();
let largeFileBodiesEnabled = false;
let writeScenario: WriteScenario = 'normal';
let resetTerminalMockState = (): void => undefined;
let resetTeamMockState = (): void => undefined;
let webDemoEnabled = import.meta.env?.VITE_MANAO_WEB_DEMO === 'true';

// Account lifecycle mock state (design section 9). No secrets or answers are
// stored: the mock captcha accepts any non-empty answer and email challenges
// accept any 6-digit code, exactly like a deterministic test double.
let mockAuthOptions: AuthOptionsResponse = { registrationEnabled: true, emailAvailable: true };
const MOCK_EMAIL_CODE_RETRY_AFTER_SECONDS = 60;
const MOCK_CAPTCHA_TTL_MS = 2 * 60 * 1000;
const MOCK_EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
let captchaChallenges = new Map<string, { expiresAt: number }>();
let emailChallenges = new Map<
  string,
  { purpose: EmailCodePurpose; email: string; expiresAt: number; used: boolean }
>();
let emailCodeCooldowns = new Map<string, number>();
let nextCaptchaSeq = 0;
let nextEmailChallengeSeq = 0;
let nextUserIdSeq = 0;

// Python dependency mock state (design 6.1); declared before the module-init reset below.
let dependencyOperations: MockDependencyOperation[] = [];
let dependencyScenario: MockDependencyScenario = 'normal';

export const WRITE_SCENARIO_DELAY_MS = 250;

export type WriteScenario = 'normal' | 'delayed' | 'locked' | 'conflict' | 'failure';

const WRITE_SCENARIOS: ReadonlySet<WriteScenario> = new Set([
  'normal',
  'delayed',
  'locked',
  'conflict',
  'failure',
]);

export function isWriteScenario(value: unknown): value is WriteScenario {
  return typeof value === 'string' && WRITE_SCENARIOS.has(value as WriteScenario);
}

export function setWriteScenario(scenario: WriteScenario): void {
  writeScenario = scenario;
}

export function getWriteScenario(): WriteScenario {
  return writeScenario;
}

function toSummary(project: MockProject): ProjectSummary {
  // Mock fixtures mirror the runtime-aware view shape: selected dependencies stay
  // PROVISIONING because the mock never provisions a real cluster.
  return {
    id: project.id,
    name: project.name,
    state: project.state,
    createdAt: project.createdAt,
    failureReason: project.failureReason,
    ...(project.runtime !== null ? { runtime: project.runtime } : {}),
    ...(project.endpointState !== 'NONE' ? { endpointState: project.endpointState } : {}),
    ...(project.runtime !== null
      ? {
          dependencies: {
            mysql: project.runtime.mysql ? 'PROVISIONING' : 'ABSENT',
            redis: project.runtime.redis ? 'PROVISIONING' : 'ABSENT',
          },
        }
      : {}),
    ...(project.runtime !== null && project.endpointState === 'ASSIGNED'
      ? {
          endpoints: project.runtime.publicPorts.map((port) => ({
            name: port.name,
            targetPort: port.targetPort,
            publicPort: port.publicPort,
            url: null,
          })),
        }
      : {}),
  };
}

function seedProjects(): MockProject[] {
  const seeded: MockProject[] = [
    {
      id: ALICE_SEED_PROJECT_ID,
      ownerId: 'usr-alice',
      name: 'Alice Notebook',
      state: 'READY',
      createdAt: '2026-08-21T00:00:00.000Z',
      failureReason: null,
      observeCount: 0,
      runtime: null,
      creationKey: null,
      endpointState: 'NONE',
    },
    {
      id: BOB_SEED_PROJECT_ID,
      ownerId: 'usr-bob',
      name: 'Bob Lab',
      state: 'READY',
      createdAt: '2026-08-21T00:00:01.000Z',
      failureReason: null,
      observeCount: 0,
      runtime: null,
      creationKey: null,
      endpointState: 'NONE',
    },
  ];
  if (webDemoEnabled) {
    seeded.push({
      id: ALICE_WEB_DEMO_PROJECT_ID,
      ownerId: 'usr-alice',
      name: 'Alice Web 实训示例',
      state: 'READY',
      createdAt: '2026-12-25T00:00:00.000Z',
      failureReason: null,
      observeCount: 0,
      runtime: {
        templateId: 'node-javascript-web',
        mysql: false,
        redis: false,
        publicPorts: [],
      },
      creationKey: null,
      endpointState: 'NONE',
    });
  }
  return seeded;
}

export function setMockWebDemoEnabled(enabled: boolean): void {
  if (webDemoEnabled === enabled) return;
  webDemoEnabled = enabled;
  resetSessionState();
  resetRunState();
  resetLogTickets();
  resetTerminalMockState();
  resetTeamMockState();
  bootRunState();
}

function fileRequestKey(method: string, projectId: string, path: string): string {
  return `${method}\0${projectId}\0${path}`;
}

export function recordFileRequest(method: string, projectId: string, path: string): void {
  const key = fileRequestKey(method, projectId, path);
  fileRequestCounts.set(key, (fileRequestCounts.get(key) ?? 0) + 1);
}

export function getFileRequestCount(method: string, projectId: string, path: string): number {
  return fileRequestCounts.get(fileRequestKey(method, projectId, path)) ?? 0;
}

export function setLargeFileBodiesEnabled(enabled: boolean): void {
  largeFileBodiesEnabled = enabled;
  if (!enabled) {
    clearLargeFileBodyCache();
  }
}

export function isLargeFileBodiesEnabled(): boolean {
  return largeFileBodiesEnabled;
}

export function canReadReadyProjectFiles(userId: string, projectId: string): boolean {
  const project = projects.find((candidate) => candidate.id === projectId);
  return project !== undefined && project.ownerId === userId && project.state === 'READY';
}

export function registerTerminalStateReset(resetter: () => void): void {
  resetTerminalMockState = resetter;
}

export function registerTeamStateReset(resetter: () => void): void {
  resetTeamMockState = resetter;
}

function resetSessionState(): void {
  tokens = new Map();
  creationKeys = new Map();
  nextProjectSeq = 0;
  nextTokenSeq = 0;
  projects = seedProjects();
  fileRequestCounts = new Map();
  largeFileBodiesEnabled = false;
  writeScenario = 'normal';
  dependencyOperations = [];
  dependencyScenario = 'normal';
  users = seedUsers();
  mockAuthOptions = { registrationEnabled: true, emailAvailable: true };
  captchaChallenges = new Map();
  emailChallenges = new Map();
  emailCodeCooldowns = new Map();
  nextCaptchaSeq = 0;
  nextEmailChallengeSeq = 0;
  nextUserIdSeq = 0;
  resetWorkspaces();
  for (const project of projects) {
    if (project.runtime) ensureWorkspace(project.id, project.runtime.templateId);
  }
  clearLargeFileBodyCache();
}

export function resetMockState(): void {
  resetSessionState();
  resetRunState();
  resetLogTickets();
  resetTerminalMockState();
  resetTeamMockState();
}

resetSessionState();
bootRunState();

export function loginWithCredentials(
  username: string,
  password: string,
): LoginResponse | null {
  const normalized = username.trim().toLowerCase();
  const user = users.find(
    (candidate) => candidate.username === normalized && candidate.password === password,
  );
  if (user === undefined) {
    return null;
  }
  nextTokenSeq += 1;
  const accessToken = `tok-${nextTokenSeq}`;
  const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_MS).toISOString();
  tokens.set(accessToken, { userId: user.id, expiresAt });
  return {
    accessToken,
    expiresAt,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      emailVerified: user.emailVerified,
    },
  };
}

export function expireCurrentToken(token: string | null): boolean {
  if (token === null || token.length === 0) {
    return false;
  }
  return tokens.delete(token);
}

export function resolveUserByAccessToken(token: string | null): AuthUser | null {
  if (token === null || token.length === 0) {
    return null;
  }
  const issued = tokens.get(token);
  if (issued === undefined) {
    return null;
  }
  if (Date.now() >= Date.parse(issued.expiresAt)) {
    return null;
  }
  const user = users.find((candidate) => candidate.id === issued.userId);
  if (user === undefined) {
    return null;
  }
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
  };
}

export function findMockUser(identifier: string): Pick<AuthUser, 'id' | 'username'> | null {
  const normalized = identifier.trim().toLowerCase();
  const user = users.find((candidate) =>
    candidate.username === normalized || (candidate.emailVerified && candidate.email === normalized),
  );
  return user ? { id: user.id, username: user.username } : null;
}

// CREATING becomes READY/FAILED after two GETs that include the project (detail or list).
function observeProject(project: MockProject): ProjectSummary {
  if (project.state === 'CREATING') {
    project.observeCount += 1;
    if (project.observeCount >= 2) {
      if (project.name.startsWith('fail-')) {
        project.state = 'FAILED';
        project.failureReason = MOCK_FAILURE_REASON;
      } else {
        project.state = 'READY';
        project.failureReason = null;
      }
    }
  }
  return toSummary(project);
}

export function listOwnedProjectSummaries(userId: string): ProjectSummary[] {
  return projects
    .filter((project) => project.ownerId === userId)
    .map((project) => observeProject(project));
}

export function readOwnedProjectSummary(
  userId: string,
  projectId: string,
): ProjectSummary | null {
  const project = projects.find((candidate) => candidate.id === projectId);
  if (project === undefined || project.ownerId !== userId) {
    return null;
  }
  return observeProject(project);
}

export type CreateOwnedProjectResult =
  | { status: 'created'; project: ProjectSummary }
  | { status: 'limit' };

export function createOwnedProject(
  userId: string,
  name: string,
  options: { creationKey?: string | null; runtime?: ProjectRuntimeConfig | null; teamProject?: boolean } = {},
): CreateOwnedProjectResult {
  // Same key always returns the same project identity; a retry never creates a second project.
  if (options.creationKey !== null && options.creationKey !== undefined) {
    const existingId = creationKeys.get(`${userId}\0${options.creationKey}`);
    const existing =
      existingId === undefined
        ? undefined
        : projects.find((item) => item.id === existingId && item.ownerId === userId);
    if (existing !== undefined) {
      return { status: 'created', project: toSummary(existing) };
    }
  }
  const ownedCount = projects.filter((project) => project.ownerId === userId && !project.teamProject).length;
  if (!options.teamProject && ownedCount >= PROJECT_LIMIT) {
    return { status: 'limit' };
  }
  const runtime = options.runtime ?? null;
  nextProjectSeq += 1;
  const project: MockProject = {
    id: `prj-${nextProjectSeq}`,
    ownerId: userId,
    name,
    state: 'CREATING',
    createdAt: new Date().toISOString(),
    failureReason: null,
    observeCount: 0,
    runtime,
    creationKey: options.creationKey ?? null,
    teamProject: options.teamProject,
    // The mock applies the exact port group without a real cluster: port-bearing projects
    // keep the ASSIGNED verdict the real gateway would have confirmed.
    endpointState: runtime !== null && runtime.publicPorts.length > 0 ? 'ASSIGNED' : 'NONE',
  };
  projects.push(project);
  if (project.creationKey !== null) {
    creationKeys.set(`${userId}\0${project.creationKey}`, project.id);
  }
  ensureWorkspace(project.id, runtime?.templateId);
  return { status: 'created', project: toSummary(project) };
}

/** Same key always resolves the same project identity for the same owner. */
export function findOwnedProjectCreation(
  userId: string,
  creationKey: string,
): ProjectSummary | null {
  const projectId = creationKeys.get(`${userId}\0${creationKey}`);
  if (projectId === undefined) {
    return null;
  }
  const project = projects.find((candidate) => candidate.id === projectId);
  return project === undefined ? null : observeProject(project);
}

export function removeOwnedProject(userId: string, projectId: string): void {
  const project = projects.find((item) => item.id === projectId && item.ownerId === userId);
  if (!project) return;
  if (project.creationKey !== null) {
    creationKeys.delete(`${userId}\0${project.creationKey}`);
  }
  removeProjectRuns(projectId);
  removeWorkspace(projectId);
  projects = projects.filter((item) => item !== project);
}

// ---------------------------------------------------------------------------
// Python dependency mock (design 6.1): one identity per change, a durable
// status answer for lost responses and one reconcile entry. The mock mirrors
// the backend contract; it never proves a real uv run works.
// ---------------------------------------------------------------------------

export const MOCK_DEPENDENCY_RECONCILIATION_FAILURE = 'WORKSPACE_RECONCILIATION_REQUIRED';

const PYPROJECT_PATH = 'pyproject.toml';
const UV_LOCK_PATH = 'uv.lock';

export type MockDependencyScenario =
  | 'normal'
  | 'lost-response'
  | 'resolution-failed'
  | 'reconciliation-required';

const DEPENDENCY_SCENARIOS: ReadonlySet<string> = new Set([
  'normal',
  'lost-response',
  'resolution-failed',
  'reconciliation-required',
]);

export function isDependencyScenario(value: unknown): value is MockDependencyScenario {
  return typeof value === 'string' && DEPENDENCY_SCENARIOS.has(value);
}

export function setDependencyScenario(scenario: MockDependencyScenario): void {
  dependencyScenario = scenario;
}

export function getDependencyScenario(): MockDependencyScenario {
  return dependencyScenario;
}

export type MockDependencyOperation = {
  operationId: string;
  projectId: string;
  fingerprint: string;
  action: 'ADD' | 'REMOVE';
  packageName: string;
  version: string | null;
  /** Whole-text batch import rows carry the normalized requirements text; single rows are null. */
  requirementsText: string | null;
  state: 'PENDING' | 'COMMITTED';
  resultWorkspaceRevision: string | null;
};

/** Same normalization as the backend: lowercase and fold [-_.] runs to '-'. */
export function normalizeMockPackageName(packageName: string): string {
  return packageName.toLowerCase().replace(/[-_.]+/g, '-');
}

export function isValidMockPackageName(packageName: string): boolean {
  return /^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$/.test(packageName);
}

export function isValidMockPackageVersion(version: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z.+!-]{0,127}$/.test(version);
}

/** Mock stand-in for the backend's fixed-field-order request digest. */
export function mockDependencyRequestFingerprint(
  projectId: string,
  action: string,
  packageName: string,
  version: string | null,
  expectedRevision: string,
): string {
  return [projectId, action, packageName, version ?? '', expectedRevision].join('\u0000');
}

/** Mock stand-in for the backend's protocol-2 batch digest: the whole normalized text. */
export function mockBatchRequestFingerprint(
  projectId: string,
  requirementsText: string,
  expectedRevision: string,
): string {
  return [projectId, 'BATCH_REQUIREMENTS', requirementsText, expectedRevision].join('\u0000');
}

function pyprojectPackages(projectId: string): string[] {
  const content = getMockFile(projectId, PYPROJECT_PATH)?.textContent ?? null;
  if (content === null) {
    return [];
  }
  const match = /dependencies\s*=\s*\[([^\]]*)\]/.exec(content);
  if (match === null) {
    return [];
  }
  return (match[1] ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/^"+|"+$/g, ''))
    .filter((entry) => entry !== '');
}

function writeDependencyFiles(projectId: string, packages: string[]): void {
  const pyproject =
    '[project]\nname = "manao-project"\nversion = "0.1.0"\nrequires-python = ">=3.13"\n'
    + `dependencies = [${packages.map((pkg) => `"${pkg}"`).join(', ')}]\n`;
  const lock = packages
    .map((pkg) => `[[package]]\nname = "${pkg}"\nversion = "1.0.0"\n`)
    .join('\n');
  ensureDependencyFile(projectId, PYPROJECT_PATH, pyproject);
  ensureDependencyFile(projectId, UV_LOCK_PATH, lock);
}

function ensureDependencyFile(projectId: string, path: string, content: string): void {
  if (getMockFile(projectId, path) === null) {
    const created = createMockEntry(projectId, 'file', path);
    if (!created.ok) {
      throw new Error(`mock dependency fixture cannot create ${path}`);
    }
  }
  const saved = saveMockFile(projectId, path, content);
  if (!saved.ok) {
    throw new Error(`mock dependency fixture cannot save ${path}`);
  }
}

/** Applies the uv add/remove result to the two managed files and returns the new revision. */
export function applyMockDependencyChange(
  projectId: string,
  action: 'ADD' | 'REMOVE',
  packageName: string,
  version: string | null,
): string {
  const name = normalizeMockPackageName(packageName);
  const current = pyprojectPackages(projectId);
  let next: string[];
  if (action === 'ADD') {
    const entry = version === null ? name : `${name}==${version}`;
    next = [...current.filter((pkg) => pkg.split('==')[0] !== name), entry];
  } else {
    next = current.filter((pkg) => pkg.split('==')[0] !== name);
  }
  writeDependencyFiles(projectId, next);
  return getWorkspaceRevision(projectId);
}

/**
 * The mock's minimal plain-requirement contract: `name` or `name==version` — exactly the
 * forms the mock can apply; the agent helper's broader PLAIN_REQUIREMENT scope is
 * deliberately narrowed to this. A line outside the form must be REJECTED by the caller
 * (like the helper's UNSUPPORTED prepare failure), never silently skipped.
 */
export type MockRequirement = { name: string; version: string | null };

function parseMockRequirementLine(line: string): MockRequirement | null {
  const separator = line.indexOf('==');
  const name = normalizeMockPackageName(separator === -1 ? line : line.slice(0, separator));
  if (!isValidMockPackageName(name)) {
    return null;
  }
  if (separator === -1) {
    return { name, version: null };
  }
  const version = line.slice(separator + 2);
  return version !== '' && isValidMockPackageVersion(version) ? { name, version } : null;
}

/** Mirrors the backend's parseBatchRequest: the normalized UTF-8 byte budget and the
 *  valid-requirement cap. Returns the trimmed requirement lines, or null for a 422. */
const MAX_BATCH_BYTES = 64 * 1024;
const MAX_BATCH_REQUIREMENTS = 50;

export function parseMockBatchLimits(requirementsText: string): string[] | null {
  let normalized = requirementsText.startsWith('\uFEFF')
    ? requirementsText.slice(1)
    : requirementsText;
  normalized = normalized.replace(/\r\n/g, '\n');
  if (new TextEncoder().encode(normalized).length > MAX_BATCH_BYTES) {
    return null;
  }
  const requirementLines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (requirementLines.length === 0 || requirementLines.length > MAX_BATCH_REQUIREMENTS) {
    return null;
  }
  return requirementLines;
}

/** Mirrors the agent helper's filter_requirements: one package per plain line, or null. */
export function parseMockBatchPackages(requirementLines: string[]): MockRequirement[] | null {
  const packages: MockRequirement[] = [];
  for (const line of requirementLines) {
    const requirement = parseMockRequirementLine(line);
    if (requirement === null) {
      return null;
    }
    packages.push(requirement);
  }
  return packages;
}

/**
 * Applies one batch import with ADD semantics to the two managed files — the mock-side
 * stand-in for the agent's single uv run over the whole requirements text, never a
 * per-line loop of separate operations.
 */
export function applyMockBatchDependencyChange(
  projectId: string,
  requirementsText: string,
): string {
  const packages = parseMockBatchPackages(requirementsText.split('\n'));
  if (packages === null) {
    // Registered batch rows always carry limit- and syntax-validated text; reaching
    // this is a mock contract bug, so fail loud instead of committing partial input.
    throw new Error('mock batch apply received a rejected requirements text');
  }
  let next = pyprojectPackages(projectId);
  for (const requirement of packages) {
    const entry =
      requirement.version === null
        ? requirement.name
        : `${requirement.name}==${requirement.version}`;
    next = [...next.filter((pkg) => pkg.split('==')[0] !== requirement.name), entry];
  }
  writeDependencyFiles(projectId, next);
  return getWorkspaceRevision(projectId);
}

export function findMockDependencyOperation(
  projectId: string,
  operationId: string,
): MockDependencyOperation | null {
  return (
    dependencyOperations.find(
      (operation) => operation.projectId === projectId && operation.operationId === operationId,
    ) ?? null
  );
}

export function registerMockDependencyOperation(options: {
  projectId: string;
  operationId: string;
  fingerprint: string;
  action: 'ADD' | 'REMOVE';
  packageName: string;
  version: string | null;
  requirementsText?: string | null;
}): MockDependencyOperation {
  const operation: MockDependencyOperation = {
    ...options,
    requirementsText: options.requirementsText ?? null,
    state: 'PENDING',
    resultWorkspaceRevision: null,
  };
  dependencyOperations.push(operation);
  return operation;
}

/** Drives the same registered commit once: apply the change, lift the failure, keep the identity. */
export function commitMockDependencyOperation(operation: MockDependencyOperation): MockDependencyOperation {
  if (operation.state === 'COMMITTED') {
    return operation;
  }
  const revision =
    operation.requirementsText !== null
      ? applyMockBatchDependencyChange(operation.projectId, operation.requirementsText)
      : applyMockDependencyChange(
          operation.projectId,
          operation.action,
          operation.packageName,
          operation.version,
        );
  operation.state = 'COMMITTED';
  operation.resultWorkspaceRevision = revision;
  const project = projects.find((candidate) => candidate.id === operation.projectId);
  if (project !== undefined && project.failureReason === MOCK_DEPENDENCY_RECONCILIATION_FAILURE) {
    project.state = 'READY';
    project.failureReason = null;
  }
  return operation;
}

export function listPendingMockDependencyOperations(projectId: string): MockDependencyOperation[] {
  return dependencyOperations.filter(
    (operation) => operation.projectId === projectId && operation.state === 'PENDING',
  );
}

/**
 * Test fixture: a dependency commit whose result is unknown failed the project with exactly
 * this operation's reconciliation failure and left the operation PENDING.
 */
export function markMockProjectDependencyReconciliationFailed(
  projectId: string,
  operationId: string,
  options: { action?: 'ADD' | 'REMOVE'; packageName?: string } = {},
): void {
  const project = projects.find((candidate) => candidate.id === projectId);
  if (project === undefined) {
    throw new Error(`mock project ${projectId} does not exist`);
  }
  const action = options.action ?? 'ADD';
  const packageName = options.packageName ?? 'httpx';
  registerMockDependencyOperation({
    projectId,
    operationId,
    fingerprint: mockDependencyRequestFingerprint(
      projectId,
      action,
      packageName,
      null,
      getWorkspaceRevision(projectId),
    ),
    action,
    packageName,
    version: null,
  });
  project.state = 'FAILED';
  project.failureReason = MOCK_DEPENDENCY_RECONCILIATION_FAILURE;
}

// ---------------------------------------------------------------------------
// Account lifecycle mock helpers (design section 9). The mock accepts any
// non-empty captcha answer and any 6-digit email code: it is a deterministic
// test double, never a source of a real answer or a real email.
// ---------------------------------------------------------------------------

const MOCK_CAPTCHA_PNG_BASE64 = REGISTRATION_CAPTCHA_PNG;
const MOCK_USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;
const MOCK_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getMockAuthOptions(): AuthOptionsResponse {
  return { ...mockAuthOptions };
}

export function setMockRegistrationEnabled(enabled: boolean): void {
  mockAuthOptions = { ...mockAuthOptions, registrationEnabled: enabled };
}

export function setMockEmailAvailable(available: boolean): void {
  mockAuthOptions = { ...mockAuthOptions, emailAvailable: available };
}

export function normalizeMockEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidMockEmail(email: string): boolean {
  const normalized = normalizeMockEmail(email);
  return normalized.length <= 254 && MOCK_EMAIL_PATTERN.test(normalized);
}

export function isValidMockUsername(username: string): boolean {
  return MOCK_USERNAME_PATTERN.test(username.trim().toLowerCase());
}

export function isValidMockPassword(password: string): boolean {
  const length = Array.from(password).length;
  return (
    length >= 8 &&
    length <= 64 &&
    new TextEncoder().encode(password).length <= 72
  );
}

export function issueMockCaptcha(): CaptchaResponse {
  nextCaptchaSeq += 1;
  const challengeId = `mock-captcha-${nextCaptchaSeq}`;
  const expiresAt = Date.now() + MOCK_CAPTCHA_TTL_MS;
  captchaChallenges.set(challengeId, { expiresAt });
  return {
    challengeId,
    imageBase64: MOCK_CAPTCHA_PNG_BASE64,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export function consumeMockCaptcha(challengeId: string, answer: string): boolean {
  const challenge = captchaChallenges.get(challengeId);
  if (
    challenge === undefined ||
    challenge.expiresAt <= Date.now() ||
    answer.trim().length === 0
  ) {
    return false;
  }
  captchaChallenges.delete(challengeId);
  return true;
}

export type MockEmailCodeResult =
  | { status: 'ok'; challengeId: string; expiresAt: string; retryAfterSeconds: number }
  | { status: 'registration-closed' }
  | { status: 'mail-not-configured' }
  | { status: 'captcha-invalid' }
  | { status: 'rate-limited'; retryAfterSeconds: number };

export function requestMockEmailCode(input: {
  purpose: EmailCodePurpose;
  email: string;
  captchaId: string;
  captchaAnswer: string;
}): MockEmailCodeResult {
  if (input.purpose === 'REGISTER_EMAIL' && !mockAuthOptions.registrationEnabled) {
    return { status: 'registration-closed' };
  }
  if (!mockAuthOptions.emailAvailable) {
    return { status: 'mail-not-configured' };
  }
  if (!consumeMockCaptcha(input.captchaId, input.captchaAnswer)) {
    return { status: 'captcha-invalid' };
  }
  const email = normalizeMockEmail(input.email);
  const slot = `${input.purpose}\0${email}`;
  const now = Date.now();
  const nextSendAt = emailCodeCooldowns.get(slot) ?? 0;
  if (now < nextSendAt) {
    return { status: 'rate-limited', retryAfterSeconds: Math.ceil((nextSendAt - now) / 1000) };
  }
  emailCodeCooldowns.set(slot, now + MOCK_EMAIL_CODE_RETRY_AFTER_SECONDS * 1000);
  for (const [id, challenge] of emailChallenges) {
    if (challenge.purpose === input.purpose && challenge.email === email) {
      emailChallenges.delete(id);
    }
  }
  nextEmailChallengeSeq += 1;
  const challengeId = `mock-email-${nextEmailChallengeSeq}`;
  const expiresAt = Date.now() + MOCK_EMAIL_CODE_TTL_MS;
  emailChallenges.set(challengeId, {
    purpose: input.purpose,
    email,
    expiresAt,
    used: false,
  });
  return {
    status: 'ok',
    challengeId,
    expiresAt: new Date(expiresAt).toISOString(),
    retryAfterSeconds: MOCK_EMAIL_CODE_RETRY_AFTER_SECONDS,
  };
}

function peekMockEmailChallenge(options: {
  purpose: EmailCodePurpose;
  email: string;
  challengeId: string;
  code: string;
}): boolean {
  const challenge = emailChallenges.get(options.challengeId);
  return (
    challenge !== undefined &&
    !challenge.used &&
    challenge.expiresAt > Date.now() &&
    challenge.purpose === options.purpose &&
    challenge.email === normalizeMockEmail(options.email) &&
    /^\d{6}$/.test(options.code)
  );
}

function consumeMockEmailChallenge(challengeId: string): void {
  const challenge = emailChallenges.get(challengeId);
  if (challenge !== undefined) {
    challenge.used = true;
  }
}

function revokeUserTokens(userId: string): void {
  for (const [token, issued] of tokens) {
    if (issued.userId === userId) {
      tokens.delete(token);
    }
  }
}

export type MockRegisterResult =
  | { status: 'ok'; user: { id: string; username: string } }
  | { status: 'registration-closed' }
  | { status: 'validation-error' }
  | { status: 'username-taken' }
  | { status: 'email-taken' }
  | { status: 'email-code-invalid' };

export function registerMockAccount(input: {
  username: string;
  password: string;
  email: string;
  emailChallengeId: string;
  emailCode: string;
}): MockRegisterResult {
  if (!mockAuthOptions.registrationEnabled) {
    return { status: 'registration-closed' };
  }
  const username = input.username.trim().toLowerCase();
  const email = normalizeMockEmail(input.email);
  if (
    !isValidMockUsername(username) ||
    !isValidMockEmail(email) ||
    !isValidMockPassword(input.password)
  ) {
    return { status: 'validation-error' };
  }
  // The code is only checked (not consumed) before the uniqueness checks so the
  // valid code stays usable after a USERNAME_TAKEN/EMAIL_TAKEN retry.
  const challenge = {
    purpose: 'REGISTER_EMAIL' as const,
    email,
    challengeId: input.emailChallengeId,
    code: input.emailCode,
  };
  if (!peekMockEmailChallenge(challenge)) {
    return { status: 'email-code-invalid' };
  }
  if (users.some((user) => user.username === username)) {
    return { status: 'username-taken' };
  }
  if (users.some((user) => user.email !== null && user.email === email)) {
    return { status: 'email-taken' };
  }
  consumeMockEmailChallenge(input.emailChallengeId);
  nextUserIdSeq += 1;
  const user: MockUser = {
    id: `usr-new-${nextUserIdSeq}`,
    username,
    password: input.password,
    email,
    emailVerified: true,
  };
  users.push(user);
  return { status: 'ok', user: { id: user.id, username: user.username } };
}

export type MockPasswordResetResult = 'ok' | 'validation-error' | 'email-code-invalid';

export function resetMockPassword(input: {
  email: string;
  emailChallengeId: string;
  emailCode: string;
  newPassword: string;
}): MockPasswordResetResult {
  const email = normalizeMockEmail(input.email);
  if (!isValidMockEmail(email) || !isValidMockPassword(input.newPassword)) {
    return 'validation-error';
  }
  const valid = peekMockEmailChallenge({
    purpose: 'RESET_PASSWORD',
    email,
    challengeId: input.emailChallengeId,
    code: input.emailCode,
  });
  if (!valid) {
    return 'email-code-invalid';
  }
  consumeMockEmailChallenge(input.emailChallengeId);
  const user = users.find((candidate) => candidate.email !== null && candidate.email === email);
  if (user === undefined) {
    // Unknown account: same fixed code error as a bad code, never a hint.
    return 'email-code-invalid';
  }
  user.password = input.newPassword;
  revokeUserTokens(user.id);
  return 'ok';
}

export type MockPasswordChangeResult =
  | 'ok'
  | 'validation-error'
  | 'current-password-invalid';

export function changeMockPassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): MockPasswordChangeResult {
  const user = users.find((candidate) => candidate.id === input.userId);
  if (user === undefined) {
    return 'current-password-invalid';
  }
  if (!isValidMockPassword(input.newPassword)) {
    return 'validation-error';
  }
  if (user.password !== input.currentPassword) {
    return 'current-password-invalid';
  }
  user.password = input.newPassword;
  revokeUserTokens(user.id);
  return 'ok';
}
