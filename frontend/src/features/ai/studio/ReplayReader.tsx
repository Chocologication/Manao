import { useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, FolderOpen, X } from 'lucide-react';
import { staticPreview } from '@/features/preview/staticPreview';
import { parseTaskReplayBundle, type ReplaySourceFile, type TaskReplayBundle, MAX_BUNDLE_BYTES } from './taskReplayBundle';
import './Replay.css';

const MAX_JSON_BYTES = MAX_BUNDLE_BYTES;

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Read failed'));
    reader.onabort = () => reject(new Error('Read cancelled'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid text'));
    reader.readAsText(file, 'utf-8');
  });
}

function safeDownloadName(path: string): string {
  const leaf = path.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'source.txt';
  return 'manao-source-' + leaf.slice(0, 100);
}

function saveSource(file: ReplaySourceFile) {
  const url = URL.createObjectURL(new Blob([file.content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeDownloadName(file.path);
  document.body.append(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function ReplayReader() {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [bundle, setBundle] = useState<TaskReplayBundle | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [error, setError] = useState('');
  const loadSequence = useRef(0);

  useEffect(() => {
    if (!open) return;
    const node = dialog.current;
    if (!node) return;
    try { if (!node.open) node.showModal(); } catch { node.setAttribute('open', ''); }
    return () => { if (node.open && typeof node.close === 'function') node.close(); };
  }, [open]);

  const selected = useMemo(() => bundle?.sourceFiles?.find(file => file.path === selectedPath) ?? null, [bundle, selectedPath]);
  const preview = useMemo(() => {
    if (!selected || selected.path !== 'src/index.html') return { html: '', error: '' };
    try {
      return { html: staticPreview(selected.content), error: '' };
    } catch {
      return { html: '', error: '此 HTML 超出受限预览范围，可下载后在本地检查。' };
    }
  }, [selected]);

  const loadPackage = async (file?: File) => {
    if (!file) return;
    const id = ++loadSequence.current;
    setError('');
    setBundle(null);
    setSelectedPath('');
    if (file.size > MAX_JSON_BYTES) {
      setError('复现包超过 2 MiB，已拒绝读取。');
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    try {
      const text = await readFile(file);
      if (id !== loadSequence.current) return;
      if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) throw new Error('Too large');
      const parsed = parseTaskReplayBundle(JSON.parse(text) as unknown);
      if (id !== loadSequence.current) return;
      setBundle(parsed);
      setSelectedPath(parsed.sourceFiles?.[0]?.path ?? '');
    } catch {
      if (id === loadSequence.current) setError('文件格式或字段未通过校验，复现包未打开。');
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const resetDialog = () => {
    loadSequence.current++;
    setBundle(null);
    setSelectedPath('');
    setError('');
    setOpen(false);
  };
  const closeDialog = () => {
    if (dialog.current && typeof dialog.current.close === 'function' && dialog.current.open) dialog.current.close();
    else {
      dialog.current?.removeAttribute('open');
      resetDialog();
    }
  };

  return (
    <>
      <button className="replay-open-button" type="button" title="打开复现包" aria-label="打开复现包" onClick={() => setOpen(true)}>
        <FolderOpen size={14} aria-hidden="true" />打开复现包
      </button>
      <dialog className="replay-reader-dialog" ref={dialog} aria-labelledby="replay-reader-title" onClose={resetDialog}>
        <header className="replay-reader-header">
          <h2 id="replay-reader-title">查看复现包</h2>
          <button type="button" aria-label="关闭复现包" onClick={closeDialog}><X size={16} /></button>
        </header>
        <label className="replay-file-picker">
          <span>选择 JSON 复现包</span>
          <input ref={fileInput} type="file" accept=".json,application/json" aria-label="选择复现包" onChange={event => void loadPackage(event.currentTarget.files?.[0])} />
        </label>
        {error && <p role="alert" className="replay-error">{error}</p>}
        {bundle && (
          <div className="replay-reader-content">
            <p className="replay-safety-note">只读查看，不运行包内脚本、不写入项目，也不会上传文件。源码和错误信息可能经过脱敏或截断。</p>
            <section aria-label="任务记录">
              <h3>任务记录</h3>
              <dl className="replay-record">
                <dt>状态</dt><dd>{bundle.status}</dd>
                <dt>任务</dt><dd>{bundle.turnId}</dd>
                <dt>回执编号</dt><dd>{bundle.receiptId ?? '未记录'}</dd>
                <dt>应用修改数</dt><dd>{bundle.appliedHunkIds.length}</dd>
                <dt>工作区版本</dt><dd>{bundle.workspaceRevision ?? '未记录'}</dd>
                <dt>运行环境</dt><dd>{bundle.runtimeLabel ?? '未记录'}</dd>
                <dt>变更文件</dt><dd>{bundle.changedPaths.length ? bundle.changedPaths.join('、') : '无'}</dd>
                {!!bundle.proposedPaths?.length && <><dt>方案涉及文件</dt><dd>{bundle.proposedPaths.join('、')}</dd></>}
              </dl>
              <p className="replay-summary">{bundle.summary}</p>
              {bundle.validation && <p>{bundle.validation.result} · 测试 {bundle.validation.tests}，失败 {bundle.validation.failures}，错误 {bundle.validation.errors}，跳过 {bundle.validation.skipped}</p>}
              {bundle.validationErrors.length > 0 && <ul className="replay-errors">{bundle.validationErrors.map((item, index) => <li key={index}>{item}</li>)}</ul>}
            </section>
            <section aria-labelledby="replay-steps-title">
              <h3 id="replay-steps-title">启动步骤</h3>
              {bundle.sourceFiles?.some(file => file.redacted) &&
                <p role="status">标注“已脱敏”的文件可能缺少代码，仅供阅读。请对照原文件补全后再运行。</p>}
              <ol>
                <li>在隔离的本地副本中按运行环境准备工具链。</li>
                <li>从下方逐个下载文件并按路径还原，检查脱敏内容。</li>
                {bundle.runtimeTemplate?.startsWith('node-typescript-') &&
                  <li>确认已还原 tsconfig.json，检查依赖和脚本后执行 pnpm install --frozen-lockfile 和 pnpm build。</li>}
                <li>{bundle.runtimeCommand ? '建议命令：' + bundle.runtimeCommand + '。请先核对项目脚本和依赖。' : '依据项目自身说明准备依赖，再人工检查和运行。'}</li>
              </ol>
              <small>导入器不会执行命令或脚本。模板版本：{bundle.runtimeLabel ?? '未知'}</small>
            </section>
            {bundle.sourceFiles?.length ? (
              <section aria-labelledby="replay-files-title">
                <h3 id="replay-files-title">源码文件</h3>
                {bundle.skippedSourceFiles ? <p>有 {bundle.skippedSourceFiles} 项因安全筛选或大小限制未附带。</p> : null}
                <div className="replay-source-layout">
                  <nav aria-label="复现包源码文件" className="replay-source-list">
                    {bundle.sourceFiles.map(file => (
                      <button type="button" key={file.path} aria-pressed={selectedPath === file.path} onClick={() => setSelectedPath(file.path)}>
                        {file.path}{file.redacted ? ' · 已脱敏' : ''}
                      </button>
                    ))}
                  </nav>
                  {selected && <div className="replay-source-view">
                    <div className="replay-source-toolbar">
                      <code>{selected.path}</code>
                      <button type="button" onClick={() => saveSource(selected)}><FileDown size={13} aria-hidden="true" />下载当前文件</button>
                    </div>
                    {selected.path === 'src/index.html' && <h4>静态预览</h4>}
                    {preview.html && selected.path === 'src/index.html'
                      ? <iframe title="源码静态预览" sandbox="" referrerPolicy="no-referrer" srcDoc={preview.html} />
                      : <pre>{selected.content}</pre>}
                    {preview.error && <p role="status">{preview.error}</p>}
                  </div>}
                </div>
              </section>
            ) : <p>此包未附带源码文件。</p>}
          </div>
        )}
      </dialog>
    </>
  );
}
