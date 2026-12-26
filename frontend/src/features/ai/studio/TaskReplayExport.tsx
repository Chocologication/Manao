import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { RuntimeTemplateId } from '@/contracts/project';
import type { Turn, Validation } from './types';
import { collectTaskReplaySources, createTaskReplayBundle, MAX_BUNDLE_BYTES, taskReplayFilename } from './taskReplayBundle';
import './Replay.css';

type Props = {
  projectId: string;
  turn: Turn;
  runtimeTemplate?: RuntimeTemplateId | null;
  build?: Validation;
};

function saveJson(bundle: ReturnType<typeof createTaskReplayBundle>) {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  if (blob.size > MAX_BUNDLE_BYTES) throw new Error('Too large');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = taskReplayFilename(bundle);
  try {
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function TaskReplayExport(props: Props) {
  const { projectId, turn } = props;
  const key = [projectId, turn.id, turn.version, turn.application?.workspaceRevision, turn.task?.workspaceRevision].join('/');
  return <ExportActions key={key} {...props} />;
}

function ExportActions(props: Props) {
  const { projectId, turn } = props;
  const [withSource, setWithSource] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const ready = turn.applyPolicy === 'AUTO'
    ? !!turn.task?.workspaceRevision && !turn.task.writesLocked && ['COMPLETED', 'FAILED', 'STOPPED'].includes(turn.state)
    : !!turn.application?.workspaceRevision && ['COMPLETED', 'VALIDATION_FAILED'].includes(turn.application.state ?? '');

  useEffect(() => () => request.current?.abort(), []);

  const download = async (includeSource: boolean) => {
    if (request.current || includeSource && !ready) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const bundle = createTaskReplayBundle(props);
      if (includeSource) {
        const collected = await collectTaskReplaySources({
          projectId, revision: bundle.workspaceRevision, runtimeTemplate: bundle.runtimeTemplate,
          changedPaths: bundle.changedPaths, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        bundle.sourceFiles = collected.files;
        bundle.skippedSourceFiles = collected.skipped;
      }
      saveJson(bundle);
      if (includeSource) {
        setNotice('已附带 ' + bundle.sourceFiles?.length + ' 个文件，略过 ' + bundle.skippedSourceFiles + ' 项。');
        setWithSource(false);
      } else setNotice('复现材料已导出，默认只包含脱敏证据。');
      setConfirmOpen(false);
    } catch {
      if (!controller.signal.aborted) setError(includeSource
        ? '源码导出未完成，请核对成果版本、文件权限和大小后重试。'
        : '导出失败，请检查任务状态后重试。');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className="studio-replay-export">
      <button type="button" onClick={() => withSource ? setConfirmOpen(true) : void download(false)} disabled={busy || confirmOpen}>
        <Download size={13} aria-hidden="true" />导出复现材料
      </button>
      <label className="replay-source-option">
        <input type="checkbox" checked={withSource && ready} onChange={event => setWithSource(event.currentTarget.checked)} disabled={!ready || busy || confirmOpen} />
        附带脱敏源码
      </label>
      <small>{ready ? '默认只含脱敏证据，不含源码或原始日志。' : '没有已确认的成果版本，仅支持导出脱敏证据。'}</small>
      {confirmOpen && (
        <div className="replay-confirm" role="group" aria-label="确认附带脱敏源码">
          <p>将读取成果版本下的源码，移除检测到凭据的整行。请确认有权分享，并在发送前检查内容。</p>
          <div className="replay-actions">
            <button type="button" onClick={() => { request.current?.abort(); setBusy(false); setConfirmOpen(false); }}>取消</button>
            <button type="button" onClick={() => void download(true)} disabled={busy || !ready}>
              {busy ? '正在检查版本…' : '确认导出源码'}
            </button>
          </div>
        </div>
      )}
      {notice && <small role="status">{notice}</small>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
