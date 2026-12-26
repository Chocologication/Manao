import { parseProjectRelativePath } from '@/features/files/pathPolicy';
import type { FileChange, Turn } from './types';

export type TurnRollbackFile = {
  path: string;
  expectedAppliedContent: string;
  rollbackContent: string | null;
};

const settledApplicationStates = new Set(['COMPLETED', 'VALIDATION_FAILED']);

function applyHunks(file: FileChange, hunkIds: string[]): string {
  if (new Set(hunkIds).size !== hunkIds.length || hunkIds.length === 0) {
    throw new Error('回退范围不明确，已停止。');
  }
  // Match StudioDiff.lines: a zero-byte file has no lines. A trailing LF adds a final blank line.
  const base = file.before ? file.before.split('\n') : [];
  const knownIds = new Set<string>();
  for (const hunk of file.hunks) {
    if (!hunk.id || knownIds.has(hunk.id) || !Number.isSafeInteger(hunk.start) || hunk.start < 0
      || !Array.isArray(hunk.before) || !Array.isArray(hunk.after)
      || [...hunk.before, ...hunk.after].some(line => typeof line !== 'string')) {
      throw new Error('修改记录不完整，无法安全回退。');
    }
    knownIds.add(hunk.id);
  }
  const selected = hunkIds.map(id => {
    const hunk = file.hunks.find(item => item.id === id);
    if (!hunk) throw new Error('修改记录与回执不一致，已停止。');
    return hunk;
  }).sort((left, right) => right.start - left.start);

  for (let index = 1; index < selected.length; index++) {
    if (selected[index - 1]!.start === selected[index]!.start
      || selected[index]!.start + selected[index]!.before.length > selected[index - 1]!.start) {
      throw new Error('修改位置重叠，无法安全回退。');
    }
  }
  for (const hunk of selected) {
    if (hunk.start > base.length
      || base.slice(hunk.start, hunk.start + hunk.before.length).some((line, index) => line !== hunk.before[index])
      || base.slice(hunk.start, hunk.start + hunk.before.length).length !== hunk.before.length) {
      throw new Error('原始代码与修改记录不一致，已停止。');
    }
    base.splice(hunk.start, hunk.before.length, ...hunk.after);
  }
  return base.join('\n');
}

export function getExpectedAppliedContent(file: FileChange, appliedHunkIds: string[]): string {
  return applyHunks(file, appliedHunkIds);
}

export function getTurnRollbackFiles(turn: Turn): TurnRollbackFile[] {
  const application = turn.application;
  if (turn.mode !== 'TASK' || turn.applyPolicy !== 'REVIEW' || turn.state !== 'REVIEW'
    || turn.task?.state !== 'COMPLETED' || turn.task.writesLocked !== false
    || !application || !settledApplicationStates.has(application.state ?? '')
    || typeof application.workspaceRevision !== 'string' || !application.workspaceRevision
    || !Array.isArray(application.hunkIds) || application.hunkIds.length === 0
    || !turn.files.length) {
    throw new Error('回退条件未确认。');
  }
  const appliedIds = application.hunkIds;
  if (appliedIds.some(id => typeof id !== 'string' || !id) || new Set(appliedIds).size !== appliedIds.length) {
    throw new Error('修改回执无效，已停止。');
  }

  const hunkOwner = new Map<string, FileChange>();
  const paths = new Set<string>();
  for (const file of turn.files) {
    parseProjectRelativePath(file.path);
    if (paths.has(file.path) || file.before !== null && typeof file.before !== 'string'
      || typeof file.after !== 'string' || !Array.isArray(file.hunks) || file.hunks.length === 0) {
      throw new Error('修改记录不完整，无法安全回退。');
    }
    paths.add(file.path);
    for (const hunk of file.hunks) {
      if (typeof hunk.id !== 'string' || !hunk.id || hunkOwner.has(hunk.id)) throw new Error('修改记录有重复或无效编号，已停止。');
      hunkOwner.set(hunk.id, file);
    }
  }
  if (appliedIds.some(id => !hunkOwner.has(id))) {
    throw new Error('修改回执与文件记录不一致，已停止。');
  }

  const selectedByFile = new Map<FileChange, string[]>();
  for (const id of appliedIds) {
    const file = hunkOwner.get(id)!;
    selectedByFile.set(file, [...selectedByFile.get(file) ?? [], id]);
  }
  return [...selectedByFile].map(([file, ids]) => {
    // A created file can only be removed when every recorded insertion was applied.
    if (file.before === null && ids.length !== file.hunks.length) {
      throw new Error('新建文件只部分应用，不能安全删除。');
    }
    if (getExpectedAppliedContent(file, file.hunks.map(h => h.id)) !== file.after) {
      throw new Error('修改结果与代码块不一致，无法安全回退。');
    }
    return {
      path: file.path,
      expectedAppliedContent: getExpectedAppliedContent(file, ids),
      rollbackContent: file.before,
    };
  }).sort((left, right) => left.path.localeCompare(right.path));
}

export function canRollbackTurn(turn: Turn): boolean {
  try {
    return getTurnRollbackFiles(turn).length > 0;
  } catch {
    return false;
  }
}
