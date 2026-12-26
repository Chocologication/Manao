import { getFileContent, listDirectory } from '@/api/fileApi';
import { RUNTIME_TEMPLATE_META, type RuntimeTemplateId } from '@/contracts/project';
import { templateRunDisplay } from '@/contracts/run';
import { parseProjectDirectoryPath, parseProjectRelativePath } from '@/features/files/pathPolicy';
import { getTaskEvidence, taskValidation } from './taskEvidence';
import { containsSensitiveText, redactReplaySource, redactSensitiveText } from './studioPrivacy';
import type { Turn, Validation } from './types';

export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_TOTAL_SOURCE_BYTES = 1024 * 1024;
const MAX_SOURCE_FILES = 100;
const MAX_DIRECTORIES = 40;
const MAX_TREE_ENTRIES = 2000;
const MAX_DEPTH = 6;
const MAX_CHANGED_PATHS = 100;
const MAX_VALIDATION_ERROR_LENGTH = 520;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const RUNTIME_IDS: readonly RuntimeTemplateId[] = [
  'java-console', 'java-spring-boot-web', 'python-console', 'python-fastapi-web',
  'node-javascript-console', 'node-javascript-web', 'node-typescript-console', 'node-typescript-web',
];
const DENIED_SEGMENT = /^(?:\.|\.git|\.hg|\.svn|\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|node_modules|vendor|target|dist|build|coverage|\.next|\.venv|venv|__pycache__|secrets?)$/i;
const SENSITIVE_PATH = /(?:credential|secret|token|password|private.?key|id_rsa|id_ed25519|authorized_keys|keystore|\.pem$|\.p12?$|\.jks$|\.key$)/i;
const CODE_EXTENSIONS = new Set(['.html', '.htm', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.css', '.json', '.py', '.java', '.xml', '.yml', '.yaml', '.toml', '.md', '.properties']);
const NODE_TEMPLATES = new Set<RuntimeTemplateId>(['node-javascript-console', 'node-javascript-web', 'node-typescript-console', 'node-typescript-web']);

export type ReplaySourceFile = { path: string; content: string; redacted: boolean };
export type TaskReplayBundle = {
  schemaVersion: 2;
  exportedAt: string;
  projectId: string;
  turnId: string;
  taskId: string | null;
  receiptId: string | null;
  appliedHunkIds: string[];
  workspaceRevision: string | null;
  runtimeTemplate: RuntimeTemplateId | null;
  runtimeLabel: string | null;
  runtimeCommand: string | null;
  mode: Turn['mode'];
  applyPolicy: Turn['applyPolicy'];
  state: Turn['state'];
  status: string;
  summary: string;
  changedPaths: string[];
  proposedPaths?: string[];
  validation: { goal: string; exitCode: number | null; tests: number; failures: number; errors: number; skipped: number; result: string } | null;
  validationErrors: string[];
  sourceFiles?: ReplaySourceFile[];
  skippedSourceFiles?: number;
};

function safeToken(value: unknown, max = 256): string | null {
  if (typeof value !== 'string' || value.length > max || !TOKEN.test(value) || containsSensitiveText(value)) return null;
  return value;
}

function safeProjectId(value: string): string {
  const token = safeToken(value, 120);
  if (!token) throw new Error('Invalid project identifier');
  return token;
}

function safePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || SENSITIVE_PATH.test(value)) return null;
  try {
    const path = parseProjectRelativePath(value);
    const segments = path.split('/');
    if (segments.some(segment => DENIED_SEGMENT.test(segment) || segment.startsWith('.'))) return null;
    return path;
  } catch {
    return null;
  }
}

function limitedText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const cleaned = redactSensitiveText(value).replace(/\0/g, '').trim();
  return cleaned.length > max ? cleaned.slice(0, max - 1) + '…' : cleaned;
}

function validationErrors(data: Validation | undefined): string[] {
  if (!data) return [];
  const rows = Array.isArray(data.errors) ? data.errors : [];
  const errors: string[] = [];
  for (const row of rows.slice(0, 30)) {
    if (!row || typeof row !== 'object' || typeof row.message !== 'string') continue;
    const path = typeof row.path === 'string' ? safePath(row.path) : null;
    const message = limitedText((path ? path + ': ' : '') + row.message, MAX_VALIDATION_ERROR_LENGTH);
    if (message && message !== path + ':') errors.push(message);
  }
  const generic = typeof data.error === 'string' ? limitedText(data.error, MAX_VALIDATION_ERROR_LENGTH) : '';
  if (generic) errors.push(generic);
  return [...new Set(errors)].slice(0, 30);
}

export function createTaskReplayBundle(options: {
  projectId: string;
  runtimeTemplate?: RuntimeTemplateId | null;
  turn: Turn;
  build?: Validation;
  exportedAt?: string;
}): TaskReplayBundle {
  const { turn } = options;
  const evidence = getTaskEvidence(turn, options.build);
  const runtimeTemplate = options.runtimeTemplate && RUNTIME_IDS.includes(options.runtimeTemplate) ? options.runtimeTemplate : null;
  const runtime = runtimeTemplate ? templateRunDisplay(runtimeTemplate) : null;
  const validationData = taskValidation(turn, options.build);
  const totals = evidence.check?.totals;
  const revision = safeToken(evidence.revision, 256);
  const appliedHunkIds = turn.applyPolicy === 'REVIEW'
    && ['COMPLETED', 'VALIDATION_FAILED'].includes(turn.application?.state ?? '')
    ? [...new Set((turn.application?.hunkIds ?? []).map(id => safeToken(id, 120)).filter((id): id is string => id !== null))].slice(0, 2000)
    : [];
  const candidatePaths = evidence.paths.map(safePath).filter((path): path is string => path !== null);
  const paths = [...new Set(candidatePaths)].slice(0, MAX_CHANGED_PATHS);
  const proposal = turn.applyPolicy === 'REVIEW' && !evidence.applied;
  const changedPaths = proposal ? [] : paths;
  const status = limitedText(evidence.status, 100) || '结果待确认';
  const summary = [
    status,
    proposal && paths.length ? '方案涉及 ' + paths.length + ' 个文件，尚未确认应用'
      : changedPaths.length ? '成果文件数 ' + changedPaths.length : '没有可公开的文件变更路径',
    evidence.check ? limitedText(evidence.verification, 180) : '验证记录未确认',
  ].filter(Boolean).join('\n');
  const bundle: TaskReplayBundle = {
    schemaVersion: 2,
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    projectId: safeProjectId(options.projectId),
    turnId: safeToken(turn.id, 120) ?? 'task',
    taskId: safeToken(turn.task?.taskId ?? turn.taskId ?? null, 120),
    receiptId: safeToken(turn.applyPolicy === 'REVIEW' ? turn.application?.requestId : turn.task?.taskId ?? turn.taskId, 120),
    appliedHunkIds,
    workspaceRevision: revision,
    runtimeTemplate,
    runtimeLabel: runtime?.runtimeLabel ?? null,
    runtimeCommand: runtime?.command ?? null,
    mode: turn.mode,
    applyPolicy: turn.applyPolicy,
    state: turn.state,
    status,
    summary,
    changedPaths,
    ...(proposal && paths.length ? { proposedPaths: paths } : {}),
    validation: evidence.check ? {
      goal: limitedText(evidence.check.goal, 80) || '验证',
      exitCode: Number.isSafeInteger(validationData?.exitCode) ? validationData?.exitCode as number : null,
      tests: totals?.tests ?? 0,
      failures: totals?.failures ?? 0,
      errors: totals?.errors ?? 0,
      skipped: totals?.skipped ?? 0,
      result: limitedText(evidence.verification, 180) || '验证状态未确认',
    } : null,
    validationErrors: validationErrors(validationData),
  };
  if (new TextEncoder().encode(JSON.stringify(bundle)).byteLength > MAX_BUNDLE_BYTES) {
    throw new Error('Replay package exceeds size limit');
  }
  return bundle;
}

function sourceAllowed(path: string, runtimeTemplate: RuntimeTemplateId | null, changed: Set<string>): boolean {
  if (NODE_TEMPLATES.has(runtimeTemplate as RuntimeTemplateId)) {
    return path === 'package.json' || path === 'pnpm-lock.yaml'
      || path === 'tsconfig.json' && runtimeTemplate?.startsWith('node-typescript-') === true
      || path.startsWith('src/') && CODE_EXTENSIONS.has(extension(path));
  }
  return changed.has(path) && CODE_EXTENSIONS.has(extension(path));
}

function extension(path: string): string {
  const index = path.lastIndexOf('.');
  return index < path.lastIndexOf('/') ? '' : path.slice(index).toLowerCase();
}

export async function collectTaskReplaySources(options: {
  projectId: string;
  revision: string | null;
  runtimeTemplate?: RuntimeTemplateId | null;
  changedPaths: readonly string[];
  signal?: AbortSignal;
}): Promise<{ files: ReplaySourceFile[]; skipped: number }> {
  const projectId = safeProjectId(options.projectId);
  const revision = safeToken(options.revision, 256);
  if (!revision) throw new Error('A verified workspace revision is required');
  const runtimeTemplate = options.runtimeTemplate && RUNTIME_IDS.includes(options.runtimeTemplate) ? options.runtimeTemplate : null;
  const changed = new Set(options.changedPaths.map(safePath).filter((path): path is string => path !== null));
  const signal = options.signal;
  const ensureActive = () => { if (signal?.aborted) throw new Error('Collection cancelled'); };
  ensureActive();
  const root = await listDirectory(projectId, parseProjectDirectoryPath(''), signal);
  if (root.workspaceRevision !== revision) throw new Error('Workspace changed during collection');
  const files: ReplaySourceFile[] = [];
  let skipped = 0;
  let totalBytes = 0;
  let directoryCount = 0;
  let treeEntries = 0;
  const queue: { path: string; depth: number }[] = [];
  for (const entry of root.entries.slice(0, MAX_TREE_ENTRIES)) {
    treeEntries++;
    const path = safePath(entry.path);
    if (!path) { if (entry.kind === 'file') skipped++; continue; }
    if (entry.kind === 'directory' && path === 'src') queue.push({ path, depth: 1 });
    if (entry.kind === 'file' && sourceAllowed(path, runtimeTemplate, changed)) queue.push({ path, depth: -1 });
  }
  skipped += Math.max(0, root.entries.length - treeEntries);
  const queuedPaths = new Set(queue.filter(item => item.depth === -1).map(item => item.path));
  for (const path of changed) {
    if (!NODE_TEMPLATES.has(runtimeTemplate as RuntimeTemplateId) && sourceAllowed(path, runtimeTemplate, changed) && !queuedPaths.has(path)) {
      queue.push({ path, depth: -1 });
      queuedPaths.add(path);
    }
  }
  while (queue.length && files.length < MAX_SOURCE_FILES) {
    ensureActive();
    const item = queue.shift()!;
    if (item.depth >= 0) {
      if (++directoryCount > MAX_DIRECTORIES || item.depth > MAX_DEPTH) { skipped++; continue; }
      let directory;
      try { directory = await listDirectory(projectId, parseProjectDirectoryPath(item.path), signal); }
      catch { throw new Error('Source directory could not be verified'); }
      if (directory.workspaceRevision !== revision) throw new Error('Workspace changed during collection');
      const available = Math.max(0, MAX_TREE_ENTRIES - treeEntries);
      for (const entry of directory.entries.slice(0, available)) {
        treeEntries++;
        const path = safePath(entry.path);
        if (!path) { if (entry.kind === 'file') skipped++; continue; }
        if (entry.kind === 'directory') queue.push({ path, depth: item.depth + 1 });
        else if (sourceAllowed(path, runtimeTemplate, changed) && !queuedPaths.has(path)) {
          queue.push({ path, depth: -1 });
          queuedPaths.add(path);
        }
        else skipped++;
      }
      skipped += Math.max(0, directory.entries.length - available);
      continue;
    }
    const path = safePath(item.path);
    if (!path) { skipped++; continue; }
    let response;
    try { response = await getFileContent(projectId, parseProjectRelativePath(path), signal); }
    catch { skipped++; continue; }
    if (response.path !== path || response.workspaceRevision !== revision) throw new Error('Workspace changed during collection');
    const bytes = new TextEncoder().encode(response.content).byteLength;
    if (bytes > MAX_FILE_BYTES || totalBytes + bytes > MAX_TOTAL_SOURCE_BYTES) { skipped++; continue; }
    const redactedContent = redactReplaySource(path, response.content);
    const redacted = redactedContent !== response.content;
    const finalBytes = new TextEncoder().encode(redactedContent).byteLength;
    if (finalBytes > MAX_FILE_BYTES || totalBytes + finalBytes > MAX_TOTAL_SOURCE_BYTES) { skipped++; continue; }
    totalBytes += finalBytes;
    files.push({ path, content: redactedContent, redacted });
  }
  skipped += queue.length;
  ensureActive();
  const finalRoot = await listDirectory(projectId, parseProjectDirectoryPath(''), signal);
  if (finalRoot.workspaceRevision !== revision) throw new Error('Workspace changed during collection');
  return { files, skipped };
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40
    && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && !Number.isNaN(Date.parse(value));
}

function validRuntime(value: unknown): value is RuntimeTemplateId | null {
  return value === null || typeof value === 'string' && RUNTIME_IDS.includes(value as RuntimeTemplateId);
}

function parsePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_CHANGED_PATHS) throw new Error('Invalid replay paths');
  const paths = new Set<string>();
  for (const item of value) {
    const path = safePath(item);
    if (!path || paths.has(path)) throw new Error('Invalid replay paths');
    paths.add(path);
  }
  return [...paths];
}

export function parseTaskReplayBundle(value: unknown): TaskReplayBundle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid replay package');
  const raw = value as Record<string, unknown>;
  if (raw.schemaVersion !== 2 || !validDate(raw.exportedAt) || safeToken(raw.projectId, 120) === null
      || safeToken(raw.turnId, 120) === null || raw.taskId !== null && safeToken(raw.taskId, 120) === null
      || raw.receiptId !== null && safeToken(raw.receiptId, 120) === null
      || !Array.isArray(raw.appliedHunkIds) || raw.appliedHunkIds.length > 2000 || raw.appliedHunkIds.some(id => safeToken(id, 120) === null)
      || raw.workspaceRevision !== null && safeToken(raw.workspaceRevision, 256) === null
      || !validRuntime(raw.runtimeTemplate) || !['CHAT', 'TASK'].includes(String(raw.mode))
      || !['AUTO', 'REVIEW'].includes(String(raw.applyPolicy))
      || !['RUNNING', 'STOPPING', 'STOPPED', 'ATTENTION', 'COMPLETED', 'REVIEW', 'FAILED'].includes(String(raw.state))
      || typeof raw.status !== 'string' || raw.status.length > 120 || typeof raw.summary !== 'string' || raw.summary.length > 1800
      || !Array.isArray(raw.validationErrors) || raw.validationErrors.length > 30
      || raw.skippedSourceFiles !== undefined && (!Number.isSafeInteger(raw.skippedSourceFiles) || (raw.skippedSourceFiles as number) < 0 || (raw.skippedSourceFiles as number) > 10_000)) {
    throw new Error('Invalid replay package');
  }
  const changedPaths = parsePaths(raw.changedPaths);
  const changedPathSet = new Set(changedPaths);
  const proposedPaths = raw.proposedPaths === undefined ? undefined : parsePaths(raw.proposedPaths);
  if (proposedPaths && (raw.applyPolicy !== 'REVIEW' || changedPaths.length || raw.appliedHunkIds.length)) {
    throw new Error('Invalid replay proposal');
  }
  const errors = raw.validationErrors.map(item => {
    if (typeof item !== 'string' || item.length > MAX_VALIDATION_ERROR_LENGTH) throw new Error('Invalid replay errors');
    return limitedText(item, MAX_VALIDATION_ERROR_LENGTH);
  }).filter(Boolean);
  let validation: TaskReplayBundle['validation'] = null;
  if (raw.validation !== null) {
    if (!raw.validation || typeof raw.validation !== 'object' || Array.isArray(raw.validation)) throw new Error('Invalid replay validation');
    const row = raw.validation as Record<string, unknown>;
    if (typeof row.goal !== 'string' || row.goal.length > 80 || (row.exitCode !== null && !Number.isSafeInteger(row.exitCode))
        || !['tests', 'failures', 'errors', 'skipped'].every(key => Number.isSafeInteger(row[key]) && (row[key] as number) >= 0 && (row[key] as number) <= 1_000_000)
        || typeof row.result !== 'string' || row.result.length > 200) throw new Error('Invalid replay validation');
    validation = { goal: limitedText(row.goal, 80), exitCode: row.exitCode as number | null, tests: row.tests as number, failures: row.failures as number, errors: row.errors as number, skipped: row.skipped as number, result: limitedText(row.result, 180) };
  }
  const sourceFiles: ReplaySourceFile[] = [];
  let bytes = 0;
  if (raw.sourceFiles !== undefined) {
    if (!Array.isArray(raw.sourceFiles) || raw.sourceFiles.length > MAX_SOURCE_FILES) throw new Error('Invalid replay source files');
    const seen = new Set<string>();
    for (const item of raw.sourceFiles) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid replay source file');
      const row = item as Record<string, unknown>;
      const path = safePath(row.path);
      if (!path || !sourceAllowed(path, raw.runtimeTemplate as RuntimeTemplateId | null, changedPathSet)
        || seen.has(path) || typeof row.content !== 'string' || typeof row.redacted !== 'boolean') throw new Error('Invalid replay source file');
      const fileBytes = new TextEncoder().encode(row.content).byteLength;
      if (fileBytes > MAX_FILE_BYTES || bytes + fileBytes > MAX_TOTAL_SOURCE_BYTES) throw new Error('Replay source exceeds size limits');
      bytes += fileBytes;
      const cleaned = redactReplaySource(path, row.content);
      sourceFiles.push({ path, content: cleaned, redacted: row.redacted || cleaned !== row.content });
      seen.add(path);
    }
  }
  const bundle: TaskReplayBundle = {
    schemaVersion: 2, exportedAt: raw.exportedAt, projectId: safeProjectId(raw.projectId as string), turnId: raw.turnId as string,
    taskId: raw.taskId as string | null, receiptId: raw.receiptId as string | null,
    appliedHunkIds: [...new Set(raw.appliedHunkIds as string[])], workspaceRevision: raw.workspaceRevision as string | null,
    runtimeTemplate: raw.runtimeTemplate, runtimeLabel: raw.runtimeTemplate ? RUNTIME_TEMPLATE_META[raw.runtimeTemplate].label : null,
    runtimeCommand: raw.runtimeTemplate ? templateRunDisplay(raw.runtimeTemplate).command : null,
    mode: raw.mode as Turn['mode'], applyPolicy: raw.applyPolicy as Turn['applyPolicy'], state: raw.state as Turn['state'],
    status: limitedText(raw.status, 100), summary: limitedText(raw.summary, 1600), changedPaths,
    ...(proposedPaths ? { proposedPaths } : {}),
    validation, validationErrors: errors, ...(raw.sourceFiles !== undefined ? { sourceFiles } : {}),
    ...(raw.skippedSourceFiles !== undefined ? { skippedSourceFiles: raw.skippedSourceFiles as number } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(bundle)).byteLength > MAX_BUNDLE_BYTES) throw new Error('Replay package exceeds size limit');
  return bundle;
}

export function taskReplayFilename(bundle: Pick<TaskReplayBundle, 'turnId'>): string {
  const safe = bundle.turnId.replace(/[^a-z0-9-]/gi, '-').slice(0, 64) || 'task';
  return 'manao-task-' + safe + '.json';
}
