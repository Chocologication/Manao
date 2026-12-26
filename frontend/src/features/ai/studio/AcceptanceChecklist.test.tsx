import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcceptanceChecklist } from './AcceptanceChecklist';
import type { Turn, Validation } from './types';

afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

const baseTurn = {
  id: 'turn-1', conversationId: 'conversation-1', version: 1, mode: 'TASK', applyPolicy: 'AUTO', modelId: 'm',
  prompt: '修复', reply: '', state: 'COMPLETED', expectedRevision: 'r0', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [
    { path: 'src/One.tsx', before: 'a', after: 'b', beforeSha256: 'x', hunks: [{ id: 'h1', start: 0, before: ['a'], after: ['b'] }] },
    { path: 'src/Two.tsx', before: 'a', after: 'b', beforeSha256: 'x', hunks: [{ id: 'h2', start: 0, before: ['a'], after: ['b'] }] },
  ],
  task: { taskId: 'task-1', state: 'COMPLETED', workspaceRevision: 'r1', writesLocked: false, changedPaths: ['src/One.tsx'], summary: null, failureCode: null, progress: [] },
} as Turn;

const criteria = [{ title: '首页显示项目名称', path: 'src/One.tsx', test: 'HomeTest' }];
const secondCriteria = [...criteria, { title: '设置页显示保存按钮', path: 'src/Two.tsx', test: '' }];
const validBuild: Validation = { goal: 'test', exitCode: 0, cleanupConfirmed: true, sourceRevision: 'r1', testReports: [{ testClass: 'HomeTest', tests: 2, failures: 0, errors: 0, skipped: 0 }] };
const show = (props: Partial<Parameters<typeof AcceptanceChecklist>[0]> = {}) => render(<AcceptanceChecklist turn={baseTurn} build={validBuild} userId="u1" projectId="p1" criteria={criteria} currentRevision="r1" onFix={vi.fn()} disabled={false} {...props} />);
const openChecklist = () => {
  const summary = screen.getByText(/^人工验收/).closest('summary')!;
  if (!summary.parentElement?.hasAttribute('open')) fireEvent.click(summary);
};
const openCriterion = () => {
  openChecklist();
  const heading = screen.getByText('首页显示项目名称');
  if (!heading.closest('details')?.hasAttribute('open')) fireEvent.click(heading);
};

describe('AcceptanceChecklist', () => {
  it('stays compact until expanded and reports manual progress in its summary', () => {
    show({ criteria: secondCriteria });
    const summary = screen.getByText('人工验收（可选）');
    expect(summary).toBeVisible();
    expect(screen.getByText('首页显示项目名称')).not.toBeVisible();
    fireEvent.click(summary);
    expect(screen.getByText('首页显示项目名称')).toBeVisible();
    openCriterion();
    const firstItem = within(screen.getByText('首页显示项目名称').closest('details')!);
    fireEvent.click(firstItem.getByRole('button', { name: '已符合' }));
    expect(screen.getByText('人工验收 · 1/2 项已符合')).toBeVisible();
    fireEvent.click(firstItem.getByRole('button', { name: '需修复' }));
    expect(screen.getByText('人工验收 · 1 项需修复')).toBeVisible();
  });

  it('does not report storage failure when clearing an empty checklist state', () => {
    show();
    expect(screen.queryByText('本地记录空间不足，观察内容或截图未保存。')).toBeNull();
  });

  it('shows only exact test class reports from the current revision and keeps human acceptance separate', () => {
    show({ build: { ...validBuild, testReports: [...validBuild.testReports!, { ...validBuild.testReports![0]!, testClass: 'HomeTestExtra' }] } });
    openCriterion();
    expect(screen.getByText('测试通过 · HomeTest · 2 项')).toBeVisible();
    expect(screen.getByText('已包含在实际改动中')).toBeVisible();
    expect(screen.getByRole('button', { name: '待核对' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '已符合' }));
    expect(screen.getByRole('button', { name: '已符合' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/最终验收以人工观察记录为准/)).toBeVisible();
  });

  it('does not use an application-before report for a REVIEW task', () => {
    show({ turn: { ...baseTurn, applyPolicy: 'REVIEW', state: 'REVIEW' }, build: validBuild });
    openCriterion();
    expect(screen.getByText('应用后暂无验证记录')).toBeVisible();
    expect(screen.queryByText('测试通过 · HomeTest · 2 项')).toBeNull();
  });

  it('uses only applied REVIEW hunks and the applied validation revision', () => {
    const turn = { ...baseTurn, applyPolicy: 'REVIEW', application: { state: 'COMPLETED', hunkIds: ['h2'], workspaceRevision: 'r2', validation: { ...validBuild, sourceRevision: 'r2' } } } as Turn;
    show({ turn, currentRevision: 'r2' });
    openCriterion();
    expect(screen.getByText('实际改动中未找到该文件')).toBeVisible();
    expect(screen.getByText('当前版本')).toBeVisible();
    expect(screen.getByText('测试通过 · HomeTest · 2 项')).toBeVisible();
  });

  it('marks stale AUTO evidence as unavailable for the current revision', () => {
    show({ build: { ...validBuild, sourceRevision: 'older' }, currentRevision: 'r2' });
    openCriterion();
    expect(screen.getByText('验证版本 older 已过期，当前版本 r2')).toBeVisible();
    expect(screen.queryByText('测试通过 · HomeTest · 2 项')).toBeNull();
  });

  it('does not pass without a validation revision or after a failed application', () => {
    show({ build: { ...validBuild, sourceRevision: undefined } });
    openCriterion();
    expect(screen.getByText('验证版本缺失，不能关联当前工作区')).toBeVisible();
    cleanup();
    const turn = { ...baseTurn, applyPolicy: 'REVIEW', application: { state: 'VALIDATION_FAILED', hunkIds: ['h1'], workspaceRevision: 'r1', validation: validBuild } } as Turn;
    show({ turn });
    openCriterion();
    expect(screen.getByText('应用后验证未通过 · HomeTest')).toBeVisible();
  });

  it('rejects duplicate exact test classes as ambiguous evidence', () => {
    show({ build: { ...validBuild, testReports: [validBuild.testReports![0]!, validBuild.testReports![0]!] } });
    openCriterion();
    expect(screen.getByText('测试报告重复，无法精确关联：HomeTest')).toBeVisible();
  });

  it('keeps observations and manual state on refresh within the same account/project/task/revision', () => {
    const view = show();
    openCriterion();
    fireEvent.change(screen.getByRole('textbox', { name: '实际观察 首页显示项目名称' }), { target: { value: '页面标题显示 Manao' } });
    fireEvent.click(screen.getByRole('button', { name: '需修复' }));
    view.unmount();
    show();
    openCriterion();
    expect(screen.getByRole('textbox', { name: '实际观察 首页显示项目名称' })).toHaveValue('页面标题显示 Manao');
    expect(screen.getByRole('button', { name: '需修复' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('passes failure context to onFix and disables controls when disabled', () => {
    const onFix = vi.fn();
    show({ onFix, build: { ...validBuild, testReports: [{ ...validBuild.testReports![0]!, failures: 1 }] } });
    openCriterion();
    fireEvent.change(screen.getByRole('textbox', { name: '实际观察 首页显示项目名称' }), { target: { value: '标题没有出现' } });
    fireEvent.click(screen.getByRole('button', { name: '需修复' }));
    fireEvent.click(screen.getByRole('button', { name: '继续修复此项' }));
    expect(onFix.mock.calls[0]?.[0]).toContain('验收项：首页显示项目名称');
    expect(onFix.mock.calls[0]?.[0]).toContain('人工观察：标题没有出现');
    cleanup();
    show({ disabled: true });
    openCriterion();
    expect(screen.getByRole('textbox', { name: '实际观察 首页显示项目名称' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '已符合' })).toBeDisabled();
  });

  it('uses proposal files in the repair context before REVIEW application', () => {
    const onFix = vi.fn();
    show({ turn: { ...baseTurn, applyPolicy: 'REVIEW', state: 'REVIEW' }, onFix });
    openCriterion();
    fireEvent.click(screen.getByRole('button', { name: '需修复' }));
    fireEvent.click(screen.getByRole('button', { name: '继续修复此项' }));
    expect(onFix.mock.calls[0]?.[0]).toContain('方案文件：src/One.tsx');
    expect(onFix.mock.calls[0]?.[0]).not.toContain('实际文件：src/One.tsx');
  });

  it('keeps screenshot errors on their corresponding checklist item', () => {
    show({ criteria: secondCriteria });
    openCriterion();
    fireEvent.click(screen.getByText('设置页显示保存按钮'));
    const invalid = new File(['invalid'], 'bad.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('选择页面截图 首页显示项目名称'), { target: { files: [invalid] } });
    fireEvent.change(screen.getByLabelText('选择页面截图 设置页显示保存按钮'), { target: { files: [invalid] } });
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.getAllByText('请选择不超过 1 MiB 的 PNG、JPEG 或 WebP 图片。')).toHaveLength(2);
  });

  it('ignores stale screenshot reads after replacement and removal', async () => {
    const readers: FileReader[] = [];
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) { readers.push(this); });
    show();
    openCriterion();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const oldData = `data:image/png;base64,${png}`;
    const newData = `data:image/png;base64,${png.replace('42YAAAAA', '42YBAAAA')}`;
    const first = new File(['first'], 'first.png', { type: 'image/png' });
    const second = new File(['second'], 'second.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('选择页面截图 首页显示项目名称'), { target: { files: [first] } });
    fireEvent.change(screen.getByLabelText('选择页面截图 首页显示项目名称'), { target: { files: [second] } });
    const finish = (reader: FileReader, result: string) => { Object.defineProperty(reader, 'result', { configurable: true, value: result }); reader.onload?.(new ProgressEvent('load') as ProgressEvent<FileReader>); };
    finish(readers[0]!, oldData);
    finish(readers[1]!, newData);
    await waitFor(() => expect(screen.getByRole('img', { name: '页面截图预览 首页显示项目名称' })).toHaveAttribute('src', newData));
    const third = new File(['third'], 'third.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('选择页面截图 首页显示项目名称'), { target: { files: [third] } });
    fireEvent.click(screen.getByRole('button', { name: '移除截图' }));
    finish(readers[2]!, oldData);
    await waitFor(() => expect(screen.queryByRole('img', { name: '页面截图预览 首页显示项目名称' })).toBeNull());
  });

  it('renders a local screenshot preview and persists it for the same revision', async () => {
    const view = show();
    openCriterion();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const image = new File([Uint8Array.from(atob(png), character => character.charCodeAt(0))], 'page.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('选择页面截图 首页显示项目名称'), { target: { files: [image] } });
    await waitFor(() => expect(screen.getByRole('img', { name: '页面截图预览 首页显示项目名称' })).toBeInTheDocument());
    view.unmount();
    show();
    openCriterion();
    await waitFor(() => expect(screen.getByRole('img', { name: '页面截图预览 首页显示项目名称' })).toBeVisible());
  });

  it('does not render for non-TASK and active turns', () => {
    const { rerender } = show({ turn: { ...baseTurn, mode: 'CHAT' } });
    expect(screen.queryByRole('region', { name: '验收清单' })).toBeNull();
    rerender(<AcceptanceChecklist turn={{ ...baseTurn, state: 'RUNNING' }} build={validBuild} userId="u1" projectId="p1" criteria={criteria} currentRevision="r1" onFix={vi.fn()} disabled={false} />);
    expect(screen.queryByRole('region', { name: '验收清单' })).toBeNull();
  });
});
