import { pythonBuildData } from '@/contracts/agentTask';
import { isActive, type Turn, type Validation } from './types';

type Report = NonNullable<Validation['testReports']>[number];

function validReport(report: Report) {
  return !!report && typeof report.testClass === 'string' && report.testClass.trim().length > 0 &&
    [report.tests, report.failures, report.errors, report.skipped].every(n => Number.isSafeInteger(n) && n >= 0) &&
    report.failures + report.errors + report.skipped <= report.tests;
}

const toolNames: Record<string, string> = {
  read_file: '读取文件', list_files: '查看目录', write_file: '生成代码', build: '构建与测试',
  application: '管理应用', app_http_get: '检查应用', read_logs: '读取日志',
  read_attachment: '读取附件', read_image: '读取图片', python_dependencies: '管理 Python 依赖',
};

export function toolLabel(name: string) {
  return Object.hasOwn(toolNames, name) ? toolNames[name] : name;
}

const goals: Record<string, string> = {
  compile: '编译', build: '构建', test: '测试', package: '打包', verify: '验证',
};

/** Keep the result of the process separate from the tests it actually exercised. */
export function getValidationEvidence(data: Validation) {
  const isPython = data.language === 'python' || data.checkKind !== undefined || data.verificationStatus !== undefined;
  const python = isPython ? pythonBuildData({ toolCallId: '', toolName: 'build', data: { ...data } }) : null;
  const reports = Array.isArray(data.testReports) ? data.testReports.filter(validReport) : [];
  const totals = python?.testSummary ?? reports.reduce((sum, row) => ({
    tests: sum.tests + row.tests, failures: sum.failures + row.failures,
    errors: sum.errors + row.errors, skipped: sum.skipped + row.skipped,
  }), { tests: 0, failures: 0, errors: 0, skipped: 0 });
  const syntax = python?.checkKind === 'syntax';
  const goal = syntax ? '语法检查' : python ? '测试' : data.goal && Object.hasOwn(goals, data.goal) ? goals[data.goal] : '构建';
  const detail = syntax ? `检查 ${python.filesChecked ?? '未知'} 个 Python 文件`
    : totals.tests > 0 ? `共 ${totals.tests} 项，失败 ${totals.failures}，错误 ${totals.errors}，跳过 ${totals.skipped}`
    : goal === '测试' ? '未取得测试明细' : '';
  const result = (label: string, kind: 'unknown' | 'fail' | 'pass' = 'unknown') => ({
    label, pass: kind === 'pass', failed: kind === 'fail', detail, python, reports,
    goal, totals,
    description: kind === 'pass' ? syntax ? label : `${goal}通过` : `${goal} · ${label}`,
  });

  if (isPython && !python) return result('验证证据不完整');
  if (python && python.verificationStatus !== 'PASS') {
    const label = {
      FAILED: '未通过', UNKNOWN: '验证证据不完整', SKIPPED: '全部测试跳过',
      NO_TESTS: '未发现测试', NO_SOURCE: '未发现 Python 源文件',
    }[python.verificationStatus];
    return result(label, python.verificationStatus === 'FAILED' ? 'fail' : 'unknown');
  }
  if (data.error) return result('验证工具返回错误', 'fail');
  if (!Number.isSafeInteger(data.exitCode)) return result('未确认');
  if (data.exitCode !== 0) return result(`未通过 · 退出码 ${data.exitCode}`, 'fail');
  if (data.cleanupConfirmed !== true) return result('清理尚未确认');
  if (totals.failures || totals.errors) return result('测试报告有失败项', 'fail');
  if (data.testReports != null && (!Array.isArray(data.testReports) || reports.length !== data.testReports.length)
    || 'reportsDropped' in data && data.reportsDropped) return result('测试报告不完整');
  if (new Set(reports.map(report => report.testClass)).size !== reports.length) return result('测试报告重复');
  // A test command is successful only when the backend reports at least one
  // valid, executed test. Exit code alone does not prove that a test ran.
  if (!python && data.goal === 'test' && !totals.tests) {
    return result('验证证据不完整');
  }
  if (totals.tests && totals.skipped === totals.tests) return result('全部测试跳过');
  return result(syntax ? '语法检查通过' : '通过', 'pass');
}

// A snapshot may be redelivered or only contain the end of an earlier invocation.
export function getToolSteps(turn: Turn) {
  if (!turn.task) return turn.tools.map(({ id, name, state }) => ({ id, name, completed: state === 'COMPLETED' }));
  const steps = new Map<string, { name: string; id: string; completed: boolean }>();
  for (const event of turn.task.progress) {
    if (event.truncated || (event.kind !== 'tool_start' && event.kind !== 'tool_end')) continue;
    const match = /^([a-zA-Z0-9_-]+) ([a-zA-Z0-9_-]{1,64})$/.exec(event.text.trim());
    if (!match) continue;
    const [, name, id] = match;
    if (!steps.has(id) || event.kind === 'tool_end') steps.set(id, { name, id, completed: event.kind === 'tool_end' });
  }
  return [...steps.values()];
}

const bounded = (text: string, limit: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? line.slice(0, limit - 1) + '…' : line;
};

function changedFiles(turn: Turn) {
  if (turn.applyPolicy === 'AUTO') {
    // An empty snapshot is authoritative. Only legacy turns lack changedPaths.
    const paths = [...new Set(turn.task?.changedPaths ?? turn.files.map(f => f.path))];
    return { paths, changes: paths.length ? `已修改 ${paths.length} 个文件` : '无文件变更记录' };
  }
  const application = turn.application;
  if (application?.state === 'REJECTED') return { paths: [], changes: '已拒绝全部变更' };
  const applied = application?.state === 'COMPLETED' || application?.state === 'VALIDATION_FAILED';
  if (!applied) {
    const paths = turn.files.map(f => f.path);
    return { paths, changes: paths.length ? `方案涉及 ${paths.length} 个文件` : '没有变更方案' };
  }
  // The user's local selection can differ from the durable receipt, especially after reload.
  const ids = new Set(Array.isArray(application.hunkIds) ? application.hunkIds : []);
  const paths = turn.files.filter(f => f.hunks.some(h => ids.has(h.id))).map(f => f.path);
  const total = turn.files.reduce((n, f) => n + f.hunks.length, 0);
  const count = turn.files.reduce((n, f) => n + f.hunks.filter(h => ids.has(h.id)).length, 0);
  if (!count || count !== ids.size || count !== application.hunkIds?.length) {
    return { paths, changes: '已应用，变更明细不完整', incomplete: true };
  }
  return { paths, changes: `${count === total ? '已应用' : '部分应用'} ${count}/${total} 处 · ${paths.length} 个文件`, partial: count < total };
}

export type ValidationScope = {
  revision: string | null;
  workspace: string | null;
};

export function validationVersion(source: string | undefined, { revision, workspace }: ValidationScope) {
  if (typeof source !== 'string' || !source.trim() || !revision || !workspace) return 'unknown';
  return source === revision && revision === workspace ? 'current' : 'stale';
}

// Once application starts the proposal build no longer describes the selected changes.
export function taskValidation(turn: Turn, build?: Validation): Validation | undefined {
  const app = turn.applyPolicy === 'REVIEW' ? turn.application : undefined;
  if (!app?.state) return build;
  return app.state === 'COMPLETED' || app.state === 'VALIDATION_FAILED' ? app.validation : undefined;
}

export function getTaskEvidence(turn: Turn, build?: Validation, currentRevision?: string | null) {
  const review = turn.applyPolicy === 'REVIEW';
  const app = review ? turn.application : undefined;
  const state = app?.state;
  const applied = state === 'COMPLETED' || state === 'VALIDATION_FAILED';
  const proposal = review && !state;
  const { paths, changes, incomplete, partial } = changedFiles(turn);
  const tools = getToolSteps(turn);
  const steps = { done: tools.filter(t => t.completed).length, total: tools.length };
  const data = taskValidation(turn, build);
  const check = data && getValidationEvidence(data);
  const revision = applied ? app?.workspaceRevision ?? null : turn.task?.workspaceRevision ?? null;
  const source = typeof data?.sourceRevision === 'string' ? data.sourceRevision : undefined;
  // An explicit null means the workbench has not loaded its current revision yet.
  const workspace = currentRevision === undefined ? revision : currentRevision;
  const version = validationVersion(source, { revision, workspace });
  const stale = version === 'stale';
  // Once a review journal has a state, its durable state wins over an older
  // turn/task snapshot that may still say RUNNING, STOPPED, or FAILED.
  const applicationAuthoritative = review && state !== undefined;
  const stopped = turn.state === 'STOPPED' && !applicationAuthoritative;
  const active = applicationAuthoritative ? state === 'APPLYING' || state === 'VALIDATING' : isActive(turn);
  const failedTask = !applicationAuthoritative && (turn.state === 'FAILED' || turn.task?.state === 'FAILED');
  const failed = !active && !stopped && state !== 'REJECTED' &&
    (failedTask || state === 'VALIDATION_FAILED' || !stale && !!check?.failed);
  const passed = turn.mode === 'TASK' && !failed && !stopped && !active && !incomplete && version === 'current' && !!check?.pass &&
    (review ? state === 'COMPLETED' : turn.state === 'COMPLETED');
  const status = stopped ? '已停止' : failedTask ? '任务失败'
    : state === 'REJECTED' ? '已拒绝修改' : state === 'APPLYING' ? '正在应用'
    : state === 'VALIDATING' ? '正在验证' : active ? '正在处理'
    : failed ? proposal ? '方案验证失败' : '验证未通过'
    : proposal && paths.length ? '待审阅' : applied ? '已应用' : '已完成';
  const scope = applied ? '应用后' : proposal ? '应用前' : '任务';
  const verification = state === 'REJECTED' ? '未应用，无需验证'
    : active ? '结果待确认' : state === 'VALIDATION_FAILED' && !check?.failed ? '应用后验证未通过'
    : stale ? '验证版本不匹配，请重新验证'
    : incomplete ? '应用回执不完整，请核对变更'
    : check?.pass && version === 'unknown' ? '验证版本缺失，无法确认当前结果'
    : check ? `${scope} · ${check.description}` : `${scope} · 暂无验证记录`;
  const details = [
    check?.detail,
    data?.sourceRevision && `验证版本 ${bounded(data.sourceRevision, 32)}`,
    failedTask && turn.task?.failureCode && /^[A-Z0-9_]{1,80}$/.test(turn.task.failureCode) && turn.task.failureCode,
  ].filter(Boolean).join(' · ');
  const summaryText = [
    `${status} · ${review ? '审阅后应用' : '自动应用'} · ${changes}`,
    `工具调用结束 ${steps.done}/${steps.total} 次${revision ? ' · 工作区版本 ' + bounded(revision, 32) : ''}`,
    verification, details,
    paths.length && bounded('文件 ' + paths.slice(0, 8).join('、') + (paths.length > 8 ? '…' : ''), 280),
  ].filter(Boolean).join('\n');
  const summary = summaryText.length > 520 ? `${summaryText.slice(0, 519)}…` : summaryText;
  return { status, failed, passed, steps, tools, revision, verification, details, changes, paths, summary,
    version, check, active, stopped, failedTask, incomplete: !!incomplete, partial: !!partial, applied: review ? applied : turn.state === 'COMPLETED',
    sourceRevision: source ?? null, workspace: workspace ?? null,
    policy: turn.applyPolicy, applicationState: state ?? null };
}

export type TaskEvidence = ReturnType<typeof getTaskEvidence>;
