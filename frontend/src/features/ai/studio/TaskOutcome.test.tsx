import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskOutcome } from './TaskOutcome';
import type { Turn, Validation } from './types';

afterEach(cleanup);

const turn = { id: 'turn-1', conversationId: 'conversation-1', version: 1, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'm', prompt: '修复', reply: '', state: 'FAILED', expectedRevision: '1', createdAt: '2026-12-25T00:00:00Z', attachmentIds: [], references: [], tools: [], files: [{ path: 'src/App.tsx', before: 'a', after: 'b', beforeSha256: 'x', hunks: [] }] } as Turn;

const reviewedFiles: Turn['files'] = [{
  path: 'README.md', before: '# Old\nRead me', after: '# New\nRead me\nRun tests', beforeSha256: 'a'.repeat(64),
  hunks: [
    { id: 'heading', start: 0, before: ['# Old'], after: ['# New'] },
    { id: 'instructions', start: 2, before: [], after: ['Run tests'] },
  ],
}];
const taskSnapshot: NonNullable<Turn['task']> = {
  taskId: 'task-1', state: 'COMPLETED', workspaceRevision: '2', writesLocked: false,
  changedPaths: ['README.md'], summary: null, failureCode: null, progress: [
    { seq: 1, kind: 'tool_start', text: 'read_file read-1', truncated: false },
    { seq: 2, kind: 'tool_end', text: 'read_file read-1', truncated: false },
    { seq: 3, kind: 'tool_start', text: 'build build-1', truncated: false },
    { seq: 4, kind: 'tool_end', text: 'build build-1', truncated: false },
  ],
};
const completedTurn = (overrides: Partial<Turn> = {}): Turn => ({
  ...turn, state: 'COMPLETED', files: reviewedFiles, task: taskSnapshot, ...overrides,
});
const passingBuild = (overrides: Partial<Validation> = {}): Validation => ({
  goal: 'test', exitCode: 0, cleanupConfirmed: true, sourceRevision: '2', output: 'PRIVATE_BUILD_OUTPUT',
  testReports: [{ testClass: 'demo.AppTest', tests: 4, failures: 0, errors: 0, skipped: 0 }], ...overrides,
});
function renderBoundaryOutcome(overrides: Partial<ComponentProps<typeof TaskOutcome>> = {}) {
  render(<TaskOutcome projectId="project-1" turn={completedTurn()} build={passingBuild()} currentRevision="2" loading={false} onRepair={vi.fn()} disabled={false} {...overrides} />);
  const outcome = screen.getByRole('region', { name: '任务成果' });
  const summary = outcome.querySelector<HTMLElement>('.studio-outcome-plain');
  const details = outcome.querySelector<HTMLDetailsElement>('.studio-outcome-details');
  if (!summary || !details) throw new Error('TaskOutcome summary or details missing');
  expect(summary).toBeVisible();
  expect(summary.textContent?.match(/[。…]/g)).toHaveLength(1);
  expect(details).not.toHaveAttribute('open');
  expect(within(outcome).getByText('修改记录')).not.toBeVisible();
  return { outcome, summary, details };
}

describe('TaskOutcome', () => {
  it('shows bounded evidence and repair/learning actions', () => {
    const onRepair = vi.fn(), onQuiz = vi.fn(), onPractice = vi.fn();
    render(<TaskOutcome projectId="project-1" turn={turn} build={{ goal: 'test', exitCode: 1, cleanupConfirmed: true }} loading={false} onRepair={onRepair} onQuiz={onQuiz} onPractice={onPractice} disabled={false} />);
    expect(screen.getByRole('region', { name: '任务成果' })).toBeVisible();
    expect(screen.getByText('查看详情')).toBeVisible();
    expect(screen.getByText('任务未完成，验证未通过。')).toBeVisible();
    expect(screen.getByText('继续修复')).toBeVisible();
    fireEvent.click(screen.getByText('继续修复')); fireEvent.click(screen.getByText('理解自测')); fireEvent.click(screen.getByText('针对练习'));
    expect(onRepair).toHaveBeenCalledOnce(); expect(onQuiz).toHaveBeenCalledOnce(); expect(onPractice).toHaveBeenCalledOnce();
    expect(screen.queryByText('bounded output')).toBeNull();
  });

  it('disables actions while loading', () => {
    render(<TaskOutcome projectId="project-1" turn={turn} loading onRepair={vi.fn()} onQuiz={vi.fn()} onPractice={vi.fn()} disabled={false} />);
    expect(screen.getByText('任务正在处理，完成后会显示结果。')).toBeVisible();
    expect(screen.getByText('继续修复').closest('button')).toBeDisabled();
  });

  it('opens a usable understanding quiz and an exercise grounded in this task', () => {
    render(<TaskOutcome projectId="project-1" turn={turn} build={{ goal: 'test', exitCode: 1, cleanupConfirmed: true }} loading={false} onRepair={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: '理解自测' }));
    expect(screen.getByRole('region', { name: '理解自测' })).toBeVisible();
    const goal = screen.getByRole('textbox', { name: /用自己的话说明任务目标/ });
    expect(goal).toHaveAttribute('placeholder', '修复');
    fireEvent.change(goal, { target: { value: '保留我的复盘答案' } });
    fireEvent.click(screen.getByRole('button', { name: '针对练习' }));
    expect(screen.queryByRole('region', { name: '理解自测' })).toBeNull();
    expect(screen.getByRole('region', { name: '针对练习' })).toBeVisible();
    expect((screen.getByRole('textbox', { name: '练习要求文本' }) as HTMLTextAreaElement).value).toContain('修复');
    expect((screen.getByRole('textbox', { name: '练习要求文本' }) as HTMLTextAreaElement).value).toContain('任务 · 测试');
    fireEvent.click(screen.getByRole('button', { name: '理解自测' }));
    expect(screen.getByRole('textbox', { name: /用自己的话说明任务目标/ })).toHaveValue('保留我的复盘答案');
  });

  it('shows the actual completed tool steps from the task snapshot', () => {
    const withSteps = { ...turn, task: {
      taskId: 'task-1', state: 'COMPLETED', workspaceRevision: '2', writesLocked: false,
      changedPaths: ['src/App.tsx'], summary: null, failureCode: null,
      progress: [
        { seq: 1, kind: 'tool_start', text: 'read_file read-1', truncated: false },
        { seq: 2, kind: 'tool_end', text: 'read_file read-1', truncated: false },
        { seq: 3, kind: 'tool_start', text: 'build build-1', truncated: false },
      ],
    } } as Turn;
    render(<TaskOutcome projectId="project-1" turn={withSteps} loading={false} onRepair={vi.fn()} onQuiz={vi.fn()} onPractice={vi.fn()} disabled={false} />);
    expect(screen.getByText('构建与测试')).not.toBeVisible();
    fireEvent.click(screen.getByText('查看详情'));
    expect(screen.getByText('处理步骤')).toBeVisible();
    expect(screen.getByText('构建与测试')).toBeVisible();
  });

  it('summarizes an applied change and executed test count in plain Chinese', () => {
    const applied = {
      ...turn,
      state: 'COMPLETED',
      task: { taskId: 'task-1', state: 'COMPLETED', workspaceRevision: '2', writesLocked: false, changedPaths: ['README.md'], summary: null, failureCode: null, progress: [] },
    } as Turn;
    render(<TaskOutcome projectId="project-1" turn={applied} build={{ goal: 'test', exitCode: 0, cleanupConfirmed: true, sourceRevision: '2', testReports: [{ testClass: 'demo.AppTest', tests: 4, failures: 0, errors: 0, skipped: 0 }] }} currentRevision="2" loading={false} onRepair={vi.fn()} disabled={false} />);
    expect(screen.getByText('已修改 README.md，4 项测试通过。')).toBeVisible();
    expect(screen.queryByText(/demo\.AppTest/)).toBeNull();
  });
});

describe('TaskOutcome evidence boundaries', () => {
  it('keeps a pending review visibly unapplied even when its proposal tests passed', () => {
    const { outcome, summary, details } = renderBoundaryOutcome({ turn: completedTurn({
      state: 'REVIEW', applyPolicy: 'REVIEW', task: { ...taskSnapshot, changedPaths: [] },
    }) });
    expect(summary).toHaveTextContent('README.md 的修改方案已准备好，文件还没改动。');
    expect(summary).not.toHaveTextContent(/已修改|测试通过/);
    expect(outcome).not.toHaveClass('is-pass');
    const proposalCheck = within(details).getByText(/应用前 · 测试通过/);
    expect(proposalCheck).not.toBeVisible();
    fireEvent.click(screen.getByText('查看详情'));
    expect(proposalCheck).toBeVisible();
  });

  it('does not reuse proposal validation after every change was rejected', () => {
    const { outcome, summary } = renderBoundaryOutcome({ turn: completedTurn({
      state: 'REVIEW', applyPolicy: 'REVIEW',
      application: { state: 'REJECTED', hunkIds: [], workspaceRevision: '2' },
    }) });
    expect(summary).toHaveTextContent('已拒绝修改，项目文件未改变。');
    expect(summary).not.toHaveTextContent(/已修改|测试通过/);
    expect(outcome).not.toHaveClass('is-pass');
    expect(within(outcome).queryByRole('button', { name: '继续修复' })).toBeNull();
  });

  it('reports the accepted subset and separates passed tests from skipped tests', () => {
    const { outcome, summary, details } = renderBoundaryOutcome({ turn: completedTurn({
      applyPolicy: 'REVIEW',
      application: { state: 'COMPLETED', hunkIds: ['heading'], workspaceRevision: '2', validation: passingBuild({
        testReports: [{ testClass: 'demo.AppTest', tests: 4, failures: 0, errors: 0, skipped: 1 }],
      }) },
    }) });
    expect(summary).toHaveTextContent('已应用部分修改，3 项测试通过，1 项跳过。');
    expect(summary).not.toHaveTextContent('4 项测试通过');
    expect(outcome).toHaveClass('is-pass');
    expect(within(details).getByText(/部分应用 1\/2 处/)).not.toBeVisible();
  });

  it('withdraws the pass when the current workspace differs from the validated revision', () => {
    const { outcome, summary } = renderBoundaryOutcome({ currentRevision: '3' });
    expect(summary).toHaveTextContent('已修改 README.md，验证版本已过期，当前结果无法确认。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).not.toHaveClass('is-pass');
  });

  it('withholds a pass when validation has no source revision', () => {
    const { outcome, summary } = renderBoundaryOutcome({ build: passingBuild({ sourceRevision: undefined }) });
    expect(summary).toHaveTextContent('已修改 README.md，无法确认检查结果对应哪个版本。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).not.toHaveClass('is-pass');
  });

  it('calls a Python syntax check a syntax check without claiming tests passed', () => {
    const { outcome, summary, details } = renderBoundaryOutcome({ build: {
      language: 'python', checkKind: 'syntax', verificationStatus: 'PASS', filesChecked: 3,
      errors: [], testSummary: null, exitCode: 0, sourceRevision: '2', cleanupConfirmed: true,
    } });
    expect(summary).toHaveTextContent('已修改 README.md，语法检查通过。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).toHaveClass('is-pass');
    expect(within(details).getByText(/检查 3 个 Python 文件/)).not.toBeVisible();
  });

  it('does not allow successful tests to turn a failed task into a success', () => {
    const { outcome, summary } = renderBoundaryOutcome({ turn: completedTurn({
      state: 'FAILED', task: { ...taskSnapshot, state: 'FAILED', failureCode: 'AI_MODEL_DISCONNECTED' },
    }) });
    expect(summary).toHaveTextContent('任务未完成，请查看失败原因。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).toHaveClass('is-fail');
    expect(within(outcome).getByRole('button', { name: '继续修复' })).toBeEnabled();
  });

  it('keeps an applied change separate from its failed validation', () => {
    const { outcome, summary } = renderBoundaryOutcome({ build: passingBuild({
      exitCode: 1, testReports: [{ testClass: 'demo.AppTest', tests: 4, failures: 1, errors: 0, skipped: 0 }],
    }) });
    expect(summary).toHaveTextContent('已修改 README.md，测试未通过。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).toHaveClass('is-fail');
    expect(within(outcome).getByRole('button', { name: '继续修复' })).toBeEnabled();
  });

  it('does not call a stopped task complete even when a prior build passed', () => {
    const { outcome, summary } = renderBoundaryOutcome({ turn: completedTurn({
      state: 'STOPPED', task: { ...taskSnapshot, state: 'FAILED', failureCode: 'AI_CLOSED' },
    }) });
    expect(summary).toHaveTextContent('任务已停止，最终结果未确认。');
    expect(summary).not.toHaveTextContent('测试通过');
    expect(outcome).not.toHaveClass('is-pass');
    expect(within(outcome).queryByRole('button', { name: '继续修复' })).toBeNull();
  });

  it.each(['FAILED', 'STOPPED'] as const)('uses the durable application receipt despite an older %s turn state', state => {
    const { outcome, summary } = renderBoundaryOutcome({ turn: completedTurn({
      state, applyPolicy: 'REVIEW', task: { ...taskSnapshot, state: 'FAILED', failureCode: 'AI_CLOSED' },
      application: { state: 'COMPLETED', hunkIds: ['heading', 'instructions'], workspaceRevision: '2', validation: passingBuild() },
    }) });
    expect(summary).toHaveTextContent('已修改 README.md，4 项测试通过。');
    expect(outcome).toHaveClass('is-pass');
    expect(within(outcome).queryByRole('button', { name: '继续修复' })).toBeNull();
  });

  it('keeps the supplied child details hidden and avoids duplicating their tool steps', () => {
    const { outcome, details } = renderBoundaryOutcome({ children: <section aria-label="原始执行详情">
      <p>读取文件</p><p>构建与测试</p>
    </section> });
    expect(within(outcome).queryByText('处理步骤')).toBeNull();
    expect(within(outcome).getAllByText('读取文件')).toHaveLength(1);
    expect(within(outcome).getAllByText('构建与测试')).toHaveLength(1);
    expect(within(outcome).getByText('读取文件')).not.toBeVisible();
    expect(details.querySelector('.studio-outcome-detail-section ol')).toBeNull();
    fireEvent.click(screen.getByText('查看详情'));
    expect(within(outcome).getByRole('region', { name: '原始执行详情' })).toBeVisible();
    expect(within(outcome).getAllByText('读取文件')).toHaveLength(1);
  });

  it('provides selectable report text when clipboard access fails', async () => {
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    const { outcome, summary } = renderBoundaryOutcome();
    expect(within(outcome).queryByRole('textbox', { name: '成果单文本' })).toBeNull();
    fireEvent.click(screen.getByText('查看详情'));
    fireEvent.click(within(outcome).getByRole('button', { name: '复制成果单' }));
    const report = await within(outcome).findByRole('textbox', { name: '成果单文本' });
    expect(clipboard).toHaveBeenCalledOnce();
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Manao 任务成果单'));
    expect(report).toBeVisible();
    expect(report).toHaveAttribute('readonly');
    const text = report as HTMLTextAreaElement;
    expect(text.value).toContain('README.md');
    expect(text.value).not.toContain('PRIVATE_BUILD_OUTPUT');
    expect(within(outcome).getByRole('status')).toHaveTextContent('复制失败，请手动复制下方文本');
    expect(summary).toHaveTextContent('已修改 README.md，4 项测试通过。');
    fireEvent.focus(report);
    expect(text.selectionStart).toBe(0);
    expect(text.selectionEnd).toBe(text.value.length);
  });
});
