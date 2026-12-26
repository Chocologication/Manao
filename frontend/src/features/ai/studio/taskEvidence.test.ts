import { describe, expect, it } from 'vitest';
import { getTaskEvidence, getValidationEvidence } from './taskEvidence';
import type { Turn, Validation } from './types';

const base = (overrides: Partial<Turn> = {}): Turn => ({
  id: 'turn-1', conversationId: 'conversation-1', version: 1, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'model-1',
  prompt: '修复页面', reply: '', state: 'COMPLETED', expectedRevision: '7', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [], ...overrides,
});

const javaPass: Validation = { goal: 'test', exitCode: 0, cleanupConfirmed: true, output: 'bounded output', sourceRevision: '8', testReports: [{ testClass: 'AppTest', tests: 3, failures: 0, errors: 0, skipped: 0 }] };
const progress = { taskId: 'turn-1', state: 'COMPLETED' as const, workspaceRevision: '8', writesLocked: false, changedPaths: ['src/App.tsx'], summary: 'done', failureCode: null, progress: [
  { seq: 1, kind: 'tool_start', text: 'read_file read-1', truncated: false },
  { seq: 2, kind: 'tool_end', text: 'read_file read-1', truncated: false },
  { seq: 3, kind: 'tool_start', text: 'build build-1', truncated: false },
  { seq: 4, kind: 'tool_end', text: 'build build-1', truncated: false },
] };

describe('getValidationEvidence', () => {
  it('does not call contradictory or missing evidence a pass', () => {
    expect(getValidationEvidence({ exitCode: 0, cleanupConfirmed: true, language: 'python', checkKind: 'pytest', verificationStatus: 'PASS', sourceRevision: '1', errors: [], testSummary: { tests: 1, failures: 1, errors: 0, skipped: 0, reportComplete: true } }).label).toBe('验证证据不完整');
    expect(getValidationEvidence({ exitCode: 0, cleanupConfirmed: true, language: 'python', checkKind: 'pytest', verificationStatus: 'UNKNOWN', sourceRevision: '1', errors: [], testSummary: null }).pass).toBe(false);
    expect(getValidationEvidence({ goal: 'test', exitCode: 0, cleanupConfirmed: true, testReports: [{ testClass: '', tests: 1, failures: 0, errors: 0, skipped: 0 }] }).label).toBe('测试报告不完整');
  });

  it('keeps syntax success distinct from a test pass', () => {
    const result = getValidationEvidence({ exitCode: 0, cleanupConfirmed: true, language: 'python', checkKind: 'syntax', verificationStatus: 'PASS', sourceRevision: '2', filesChecked: 3, errors: [], testSummary: null });
    expect(result.pass).toBe(true);
    expect(result.label).toBe('语法检查通过');
  });
});

describe('getTaskEvidence', () => {
  it('uses the application validation and durable selected paths for a review task', () => {
    const turn = base({ applyPolicy: 'REVIEW', task: progress, files: [{ path: 'src/App.tsx', before: 'a', after: 'b', beforeSha256: 'sha', hunks: [{ id: 'h1', start: 0, before: ['a'], after: ['b'] }] }], application: { state: 'COMPLETED', hunkIds: ['h1'], workspaceRevision: '8', validation: javaPass } });
    const evidence = getTaskEvidence(turn, { exitCode: 1, cleanupConfirmed: true });
    expect(evidence.passed).toBe(true);
    expect(evidence.failed).toBe(false);
    expect(evidence.status).toBe('已应用');
    expect(evidence.steps).toEqual({ done: 2, total: 2 });
    expect(evidence.paths).toEqual(['src/App.tsx']);
    expect(evidence.summary).not.toContain('bounded output');
  });

  it('keeps a durable application receipt authoritative after a stale turn state', () => {
    const turn = base({ state: 'FAILED', applyPolicy: 'REVIEW', task: { ...progress, state: 'FAILED' }, files: [{ path: 'src/App.tsx', before: 'a', after: 'b', beforeSha256: 'sha', hunks: [{ id: 'h1', start: 0, before: ['a'], after: ['b'] }] }], application: { state: 'COMPLETED', hunkIds: ['h1'], workspaceRevision: '8', validation: javaPass } });
    const evidence = getTaskEvidence(turn);
    expect(evidence.status).toBe('已应用');
    expect(evidence.passed).toBe(true);
    expect(evidence.failed).toBe(false);
    const applying = getTaskEvidence({ ...turn, application: { state: 'APPLYING', hunkIds: ['h1'] } });
    expect(applying.status).toBe('正在应用');
    expect(applying.passed).toBe(false);
    expect(applying.failed).toBe(false);
  });

  it('marks a failed validation and bounds the repair evidence', () => {
    const turn = base({ task: { ...progress, state: 'FAILED', failureCode: 'AI_VALIDATION_FAILED' }, state: 'FAILED', files: [{ path: 'src/App.tsx', before: null, after: 'x', beforeSha256: null, hunks: [] }] });
    const evidence = getTaskEvidence(turn, { exitCode: 1, cleanupConfirmed: true, goal: 'test', output: 'SECRET_LOG' });
    expect(evidence.failed).toBe(true);
    expect(evidence.passed).toBe(false);
    expect(evidence.summary.length).toBeLessThanOrEqual(520);
    expect(evidence.summary).not.toContain('SECRET_LOG');
  });

  it('does not treat an un-applied review proposal as completed', () => {
    const turn = base({ applyPolicy: 'REVIEW', state: 'REVIEW', task: progress, files: [{ path: 'README.md', before: 'a', after: 'b', beforeSha256: 'sha', hunks: [{ id: 'h1', start: 0, before: ['a'], after: ['b'] }] }] });
    const evidence = getTaskEvidence(turn, javaPass);
    expect(evidence.status).toBe('待审阅');
    expect(evidence.passed).toBe(false);
    expect(evidence.failed).toBe(false);
  });

  it('rejects a pass when the current workspace moved after validation', () => {
    const turn = base({ task: progress });
    const evidence = getTaskEvidence(turn, javaPass, '9');
    expect(evidence.version).toBe('stale');
    expect(evidence.passed).toBe(false);
    expect(evidence.verification).toContain('版本不匹配');
  });

  it('does not expose a run action for an incomplete durable hunk receipt', () => {
    const turn = base({ applyPolicy: 'REVIEW', application: { state: 'COMPLETED', hunkIds: ['missing'], workspaceRevision: '8', validation: javaPass }, files: [{ path: 'src/App.tsx', before: 'a', after: 'b', beforeSha256: 'sha', hunks: [{ id: 'h1', start: 0, before: ['a'], after: ['b'] }] }] });
    const evidence = getTaskEvidence(turn);
    expect(evidence.incomplete).toBe(true);
    expect(evidence.passed).toBe(false);
    expect(evidence.changes).toContain('明细不完整');
  });
});
