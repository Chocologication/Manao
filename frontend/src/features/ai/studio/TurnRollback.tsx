import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { deleteEntry, getFileContent, saveFileContent } from '@/api/fileApi';
import { parseWorkspaceRevision } from '@/contracts/file';
import { useWorkspaceSession } from '@/features/editor/workspaceSession';
import { parseProjectRelativePath } from '@/features/files/pathPolicy';
import type { Turn } from './types';
import { getTurnRollbackFiles, type TurnRollbackFile } from './turnRollback.ts';

type Props = {
  projectId: string;
  turn: Turn;
  currentRevision?: string | null;
  disabled: boolean;
  /** A submitted write, even with a lost receipt, requires a fresh workspace read. */
  onBusy?(pending: boolean, shouldReconcile?: boolean): void;
  onRolledBack?(path: string, workspaceRevision: string): void;
};

export function TurnRollback(props: Props) {
  const { projectId, turn } = props;
  const files = useMemo(() => {
    try { return getTurnRollbackFiles(turn); }
    catch { return []; }
  }, [turn]);
  const revision = turn.application?.workspaceRevision;
  if (!projectId || !revision || !files.length) return null;
  // Scope both the confirmation and successful files to the exact receipt.
  const key = JSON.stringify([projectId, turn.conversationId, turn.id, turn.application?.requestId, revision, turn.application?.hunkIds]);
  return <RollbackSession key={key} {...props} files={files} initialRevision={revision} />;
}

function RollbackSession({ projectId, currentRevision, disabled, files, initialRevision, onBusy, onRolledBack }:
  Props & { files: TurnRollbackFile[]; initialRevision: string }) {
  const [revision, setRevision] = useState(initialRevision);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [phase, setPhase] = useState<'idle' | 'reading' | 'writing' | 'uncertain'>('idle');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const dirty = useWorkspaceSession(state => state.dirtyPaths.size > 0);
  const guarded = disabled || dirty || currentRevision !== revision;
  const busy = phase !== 'idle';

  // An in-flight write cannot be cancelled. Only cancel the preflight read.
  useLayoutEffect(() => {
    if (guarded && phase === 'reading') pending.current?.abort();
  }, [guarded, phase]);
  useLayoutEffect(() => () => { pending.current?.abort(); }, []);

  const cancel = () => {
    if (phase === 'writing') return;
    pending.current?.abort();
    setConfirmPath(null);
    setError('');
  };

  const rollback = async (file: TurnRollbackFile) => {
    if (guarded || busy || pending.current || confirmPath !== file.path || done.has(file.path)) return;
    const request = new AbortController();
    pending.current = request;
    setPhase('reading');
    setError('');
    let wrote = false;
    let succeeded = false;
    try {
      onBusy?.(true);
      const projectPath = parseProjectRelativePath(file.path);
      const expectedWorkspaceRevision = parseWorkspaceRevision(revision);
      const actual = await getFileContent(projectId, projectPath, request.signal);
      if (request.signal.aborted) return;
      if (actual.workspaceRevision !== expectedWorkspaceRevision) {
        setError('读取时工作区版本发生变化，未执行回退。');
        return;
      }
      if (actual.path !== projectPath || actual.content !== file.expectedAppliedContent) {
        setError('当前文件内容与已应用结果不同，未执行回退。');
        return;
      }
      if (useWorkspaceSession.getState().dirtyPaths.size) {
        setError('请先保存编辑器中的修改，再回退。');
        return;
      }

      setPhase('writing');
      wrote = true;
      const saved = file.rollbackContent === null
        ? await deleteEntry(projectId, projectPath, { expectedWorkspaceRevision })
        : await saveFileContent(projectId, projectPath, { content: file.rollbackContent, expectedWorkspaceRevision });
      if (request.signal.aborted) return;
      const next = parseWorkspaceRevision(saved.workspaceRevision);
      if (next === revision) return;
      succeeded = true;
      setRevision(next);
      setDone(previous => new Set(previous).add(file.path));
      onRolledBack?.(file.path, next);
    } catch {
      if (!request.signal.aborted && !wrote) setError('无法读取当前文件，未执行回退。请检查连接后再试。');
    } finally {
      pending.current = null;
      setPhase(wrote && !succeeded ? 'uncertain' : 'idle');
      setConfirmPath(null);
      onBusy?.(false, wrote);
    }
  };

  return <details className="my-2 rounded-md border p-3 text-sm" onToggle={event => {
    if (!event.currentTarget.open && phase === 'reading') cancel();
  }}>
    <summary className="cursor-pointer font-medium">逐文件回退已应用修改</summary>
    <p className="my-2 text-muted-foreground">每个文件单独确认。回退前会核对版本和内容。</p>
    {phase === 'uncertain' ? <p role="alert" className="studio-error">回退写入结果尚未确认，请刷新项目后检查。</p>
      : !currentRevision ? <p role="status">无法确认工作区版本，回退已禁用。</p>
      : currentRevision !== revision && done.size < files.length ? <p role="status">工作区版本已变化，请核对当前文件。</p>
      : dirty ? <p role="status">请先保存编辑器中的修改。</p> : null}
    <ul className="space-y-2">
      {files.map(file => {
        const removing = file.rollbackContent === null;
        const prepared = confirmPath === file.path;
        return <li key={file.path} className="flex flex-wrap items-center gap-2">
          <code className="break-all">{file.path}</code>
          {done.has(file.path) ? <span role="status">已回退</span> : prepared ? <>
            <span>{removing ? '请再次确认删除' : '请再次确认回退'}</span>
            <button type="button" className="rounded border px-2 py-1 text-destructive" disabled={guarded || busy} onClick={() => { void rollback(file); }}>
              {phase === 'reading' ? '正在核对…' : phase === 'writing' ? '正在回退…'
                : removing ? '确认删除 ' + file.path : '确认回退 ' + file.path}
            </button>
            <button type="button" disabled={phase === 'writing'} onClick={cancel}>取消</button>
          </> : <>
            {removing && <span>将删除此次新建的文件</span>}
            <button type="button" className="rounded border px-2 py-1" disabled={guarded || busy} onClick={() => {
              setError('');
              setConfirmPath(file.path);
            }}>{removing ? '准备删除 ' + file.path : '回退 ' + file.path}</button>
          </>}
        </li>;
      })}
    </ul>
    {error && <p role="alert" className="studio-error">{error}</p>}
  </details>;
}
