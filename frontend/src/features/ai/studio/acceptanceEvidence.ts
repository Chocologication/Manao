import type { TaskEvidence } from './taskEvidence';

export type AcceptanceCriterion = { title: string; path: string; test: string };

export function acceptanceCriteria(evidence: TaskEvidence): AcceptanceCriterion[] {
  if (evidence.applicationState === 'REJECTED') return [];
  const proposed = evidence.policy === 'REVIEW' && !evidence.applied;
  const files = evidence.paths.slice(0, 4).map(path => ({
    title: proposed ? `审阅 ${path} 的修改方案` : `核对 ${path} 的实际改动`, path, test: '',
  }));
  const names = proposed ? [] : [...new Set(evidence.check?.reports.map(row => row.testClass))];
  const reports = names.slice(0, 2).map(test => ({ title: `核对测试 ${test}`, path: '', test }));
  return [...files, ...reports];
}

// All checklist rows use the same revision and receipt decision as the task card.
export function getAcceptanceEvidence(evidence: TaskEvidence, criterion: AcceptanceCriterion) {
  const { check, applied, workspace: revision, applicationState, policy } = evidence;
  const review = policy === 'REVIEW';
  const proposed = review && !applied;
  const paths = proposed ? [] : evidence.paths;
  const proposalPaths = proposed ? evidence.paths : [];
  const sourceRevision = proposed ? null : evidence.sourceRevision;
  const version = proposed ? 'unknown' : evidence.version;
  const scope = review ? '应用后' : '自动应用';
  const matching = criterion.test && version === 'current'
    ? check?.reports.filter(row => row.testClass === criterion.test) ?? [] : [];
  const report = matching.length === 1 ? matching[0] : null;
  const reportState = !criterion.test ? 'unavailable' : !report ? 'missing'
    : evidence.passed && report.tests > report.skipped ? 'pass' : 'fail';
  const reportDetail = !criterion.test ? '未指定自动测试，需人工核对'
    : proposed || !check ? `${scope}暂无验证记录`
    : version === 'stale' && sourceRevision === revision ? '验证版本与任务回执不一致'
    : version === 'stale' ? `验证版本 ${sourceRevision} 已过期，当前版本 ${revision}`
    : version === 'unknown' ? '验证版本缺失，不能关联当前工作区'
    : matching.length > 1 ? `测试报告重复，无法精确关联：${criterion.test}`
    : !report ? `未找到精确测试报告：${criterion.test}`
    : applicationState === 'VALIDATION_FAILED' ? `应用后验证未通过 · ${report.testClass}`
    : !evidence.passed ? `${evidence.verification} · ${report.testClass}`
    : reportState === 'pass' ? `测试通过 · ${report.testClass} · ${report.tests} 项`
    : `测试未通过 · ${report.testClass} · 失败 ${report.failures + report.errors}，跳过 ${report.skipped}`;
  return { paths, proposalPaths, applied, revision, sourceRevision, version, reportState, reportDetail };
}
