import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronRight, CircleAlert, ImagePlus, RotateCcw, XCircle } from 'lucide-react';
import { isActive, type Turn, type Validation } from './types';
import { getAcceptanceEvidence, type AcceptanceCriterion } from './acceptanceEvidence';
import { getTaskEvidence } from './taskEvidence';
import './AcceptanceChecklist.css';

export type { AcceptanceCriterion } from './acceptanceEvidence';

type ItemState = { status: 'pending' | 'met' | 'fix'; observation: string; screenshot?: string };
type StoredState = Record<string, ItemState>;
type Props = {
  turn: Turn;
  build?: Validation;
  userId: string;
  projectId: string;
  criteria: AcceptanceCriterion[];
  currentRevision?: string | null;
  onFix(description: string): void;
  disabled: boolean;
};

const storagePrefix = 'manao.studio.acceptance';
const encodeKey = (value: string) => encodeURIComponent(value || 'unknown');
const itemKey = (criterion: AcceptanceCriterion, index: number) => `${index}|${criterion.title}|${criterion.path}|${criterion.test}`;
const maxScreenshotBytes = 1024 * 1024;
const dataUrlPattern = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const validScreenshotDataUrl = (value: unknown) => {
  if (typeof value !== 'string') return false;
  const match = dataUrlPattern.exec(value);
  if (!match) return false;
  const payload = match[2];
  const bytes = Math.ceil(payload.length / 4) * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
  if (!payload.length || bytes > maxScreenshotBytes) return false;
  try {
    const decoded = atob(payload.slice(0, 32));
    if (match[1] === 'png') return decoded.startsWith('\x89PNG\r\n\x1a\n');
    if (match[1] === 'jpeg') return decoded.startsWith('\xff\xd8\xff');
    return decoded.length >= 12 && decoded.slice(0, 4) === 'RIFF' && decoded.slice(8, 12) === 'WEBP';
  } catch { return false; }
};
const readScreenshotFile = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(reader.error ?? new Error('Unable to read screenshot'));
  reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Unable to read screenshot'));
  reader.readAsDataURL(file);
});
function hasEarlierRevision(prefix: string, currentKey: string) {
  try {
    for (let index = 0; index < window.sessionStorage.length; index++) {
      const key = window.sessionStorage.key(index);
      if (key?.startsWith(`${prefix}.`) && key !== currentKey) return true;
    }
  } catch { return false; }
  return false;
}
const readStored = (key: string): StoredState => {
  try {
    if (typeof window === 'undefined') return {};
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const result: StoredState = {};
    for (const [itemKey, raw] of Object.entries(parsed)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Partial<ItemState>;
      if (!['pending', 'met', 'fix'].includes(item.status ?? '') || typeof item.observation !== 'string') continue;
      const screenshot = item.screenshot && validScreenshotDataUrl(item.screenshot) ? item.screenshot : undefined;
      result[itemKey] = { status: item.status as ItemState['status'], observation: item.observation.slice(0, 4000), ...(screenshot ? { screenshot } : {}) };
    }
    return result;
  } catch {
    try { window.sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
    return {};
  }
};
const writeStored = (key: string, value: StoredState) => {
  try {
    if (Object.keys(value).length === 0) { window.sessionStorage.removeItem(key); return true; }
    window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
};

export function AcceptanceChecklist({ turn, build, userId, projectId, criteria, currentRevision, onFix, disabled }: Props) {
  const visible = turn.mode === 'TASK' && !isActive(turn);
  const revision = currentRevision ?? (turn.applyPolicy === 'REVIEW' ? turn.application?.workspaceRevision : turn.task?.workspaceRevision ?? turn.expectedRevision) ?? 'unknown';
  const storageKey = `${storagePrefix}.${encodeKey(userId)}.${encodeKey(projectId)}.${encodeKey(turn.id)}.${encodeKey(revision)}`;
  const revisionPrefix = `${storagePrefix}.${encodeKey(userId)}.${encodeKey(projectId)}.${encodeKey(turn.id)}`;
  const [state, setState] = useState<StoredState>(() => readStored(storageKey));
  const [stateKey, setStateKey] = useState(storageKey);
  const [screenshotErrors, setScreenshotErrors] = useState<Record<string, string>>({});
  const [storageError, setStorageError] = useState('');
  const storageKeyRef = useRef(storageKey);
  const screenshotRequestRef = useRef(new Map<string, number>());
  storageKeyRef.current = storageKey;
  const visibleState = useMemo(() => stateKey === storageKey ? state : {}, [state, stateKey, storageKey]);
  useEffect(() => {
    const stored = readStored(storageKey);
    setState(stored);
    setStateKey(storageKey);
    setScreenshotErrors({});
  }, [storageKey]);
  useEffect(() => {
    if (stateKey !== storageKey) return;
    if (writeStored(storageKey, state)) setStorageError(previous => previous ? '' : previous);
    else setStorageError('本地记录空间不足，观察内容或截图未保存。');
  }, [state, stateKey, storageKey]);

  const rows = useMemo(() => {
    if (!visible || !criteria.length) return [];
    const task = getTaskEvidence(turn, build, currentRevision ?? null);
    return criteria.slice(0, 6).map((criterion, index) => ({
      criterion, key: itemKey(criterion, index), evidence: getAcceptanceEvidence(task, criterion),
    }));
  }, [visible, criteria, turn, build, currentRevision]);
  const hasOlderRecord = useMemo(() => hasEarlierRevision(revisionPrefix, storageKey), [revisionPrefix, storageKey]);
  const statusSummary = useMemo(() => {
    const items = rows.map(row => visibleState[row.key] ?? { status: 'pending', observation: '' });
    const recorded = items.filter(item => item.status !== 'pending' || item.observation.trim() || item.screenshot);
    if (!recorded.length) return '人工验收（可选）';
    const fix = items.filter(item => item.status === 'fix').length;
    const met = items.filter(item => item.status === 'met').length;
    if (fix) return `人工验收 · ${fix} 项需修复`;
    if (met === rows.length) return `人工验收 · ${rows.length} 项已符合`;
    if (met) return `人工验收 · ${met}/${rows.length} 项已符合`;
    return `人工验收 · 已记录 ${recorded.length} 项，待确认`;
  }, [rows, visibleState]);
  const update = (key: string, next: Partial<ItemState>) => {
    setState(previous => {
      const current = previous[key] ?? { status: 'pending' as const, observation: '' };
      return { ...previous, [key]: { ...current, ...next } };
    });
  };
  const setScreenshotError = (key: string, message: string) => {
    setScreenshotErrors(previous => message ? { ...previous, [key]: message } : Object.fromEntries(Object.entries(previous).filter(([itemKey]) => itemKey !== key)));
  };
  const nextScreenshotRequest = (key: string) => {
    const request = (screenshotRequestRef.current.get(key) ?? 0) + 1;
    screenshotRequestRef.current.set(key, request);
    return request;
  };
  const screenshotRequestCurrent = (key: string, request: number, capturedStorageKey: string) =>
    storageKeyRef.current === capturedStorageKey && screenshotRequestRef.current.get(key) === request;
  const selectScreenshot = async (key: string, file: File) => {
    const request = nextScreenshotRequest(key);
    const capturedKey = storageKey;
    if (file.size > maxScreenshotBytes || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setScreenshotError(key, '请选择不超过 1 MiB 的 PNG、JPEG 或 WebP 图片。');
      return;
    }
    setScreenshotError(key, '');
    try {
      const dataUrl = await readScreenshotFile(file);
      if (!screenshotRequestCurrent(key, request, capturedKey)) return;
      if (!validScreenshotDataUrl(dataUrl)) {
        setScreenshotError(key, '截图格式无效，未保存本次图片。');
        return;
      }
      update(key, { screenshot: dataUrl });
    } catch {
      if (screenshotRequestCurrent(key, request, capturedKey)) setScreenshotError(key, '无法读取截图，请重新选择图片。');
    }
  };
  const fixDescription = (criterion: AcceptanceCriterion, evidence: ReturnType<typeof getAcceptanceEvidence>, item: ItemState) => [
    `验收项：${criterion.title}`,
    criterion.path && `${!evidence.applied && evidence.proposalPaths.includes(criterion.path) ? '方案文件' : '实际文件'}：${criterion.path}`,
    criterion.test && `精确测试类名：${criterion.test}`,
    `证据：${evidence.reportDetail}`,
    item.observation.trim() && `人工观察：${item.observation.trim()}`,
  ].filter(Boolean).join('\n');

  if (!visible || rows.length === 0) return null;
  return <section className="studio-acceptance" aria-label="验收清单" data-revision={revision}>
    <details className="studio-acceptance-panel">
      <summary className="studio-acceptance-head">
        <span className="studio-acceptance-chevron"><ChevronRight size={15} /></span>
        <div>
          <strong>{statusSummary}</strong>
          {hasOlderRecord && <span>工作区已更新，请重新核对</span>}
          {storageError && <span>记录保存失败，请展开查看</span>}
        </div>
      </summary>
      <div className="studio-acceptance-content">
        <div className="studio-acceptance-items">
          {rows.map(({ criterion, key, evidence }, index) => {
            const item = visibleState[key] ?? { status: 'pending', observation: '' };
            const actualPath = criterion.path ? evidence.paths.includes(criterion.path) : false;
            const proposedPath = criterion.path ? evidence.proposalPaths.includes(criterion.path) : false;
            const pathState = actualPath ? '已包含在实际改动中' : proposedPath ? '方案涉及该文件，尚未应用' : evidence.paths.length ? '实际改动中未找到该文件' : '暂无实际改动记录';
            const EvidenceIcon = evidence.reportState === 'pass' ? CheckCircle2 : evidence.reportState === 'fail' ? XCircle : CircleAlert;
            return <details className={`studio-acceptance-item is-${item.status}`} key={key}>
              <summary>
                <span className="studio-acceptance-chevron"><ChevronRight size={14} /></span>
                <span className="studio-acceptance-item-title">{criterion.title || `验收项 ${index + 1}`}</span>
                <span className={`studio-acceptance-status status-${item.status}`}>{item.status === 'met' ? '已符合' : item.status === 'fix' ? '需修复' : '待核对'}</span>
              </summary>
              <div className="studio-acceptance-item-body">
                <dl className="studio-acceptance-facts">
                  {criterion.path && <div><dt>实际改动文件</dt><dd><code>{criterion.path}</code><span className={actualPath ? 'is-good' : 'is-muted'}>{pathState}</span></dd></div>}
                  <div><dt>应用后验证</dt><dd className={`studio-acceptance-evidence evidence-${evidence.reportState}`}><EvidenceIcon size={13} /><span>{evidence.reportDetail}</span></dd></div>
                  {evidence.revision && <div><dt>关联版本</dt><dd><code>{evidence.sourceRevision ?? evidence.revision}</code>{evidence.version === 'current' ? <span className="is-good">{evidence.sourceRevision ? '当前版本' : '应用回执版本'}</span> : <span className="is-muted">{evidence.version === 'stale' ? '版本过期' : '无法确认'}</span>}</dd></div>}
                </dl>
                <label className="studio-acceptance-observation">实际观察<textarea aria-label={`实际观察 ${criterion.title || `验收项 ${index + 1}`}`} value={item.observation} disabled={disabled} maxLength={4000} placeholder="记录页面或功能的实际观察…" onChange={event => update(key, { observation: event.target.value })} /></label>
                <label className="studio-acceptance-screenshot">
                  <ImagePlus size={13} /><span>页面截图（可选，仅当前标签页，最多 1 MiB）</span>
                  <input aria-label={`选择页面截图 ${criterion.title || `验收项 ${index + 1}`}`} type="file"
                    accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={event => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (file) void selectScreenshot(key, file);
                    }} />
                </label>
                {item.screenshot && <div className="studio-acceptance-preview"><img src={item.screenshot} alt={`页面截图预览 ${criterion.title || `验收项 ${index + 1}`}`} /><button type="button" disabled={disabled} onClick={() => { nextScreenshotRequest(key); setScreenshotError(key, ''); update(key, { screenshot: undefined }); }}>移除截图</button></div>}
                {screenshotErrors[key] && <span className="studio-acceptance-screenshot-error" role="status">{screenshotErrors[key]}</span>}
                <div className="studio-acceptance-actions">
                  <button type="button" disabled={disabled} aria-pressed={item.status === 'pending'} className={item.status === 'pending' ? 'is-selected' : ''} onClick={() => update(key, { status: 'pending' })}>待核对</button>
                  <button type="button" disabled={disabled} aria-pressed={item.status === 'met'} className={item.status === 'met' ? 'is-selected is-pass' : ''} onClick={() => update(key, { status: 'met' })}><Check size={13} />已符合</button>
                  <button type="button" disabled={disabled} aria-pressed={item.status === 'fix'} className={item.status === 'fix' ? 'is-selected is-fix' : ''} onClick={() => update(key, { status: 'fix' })}><XCircle size={13} />需修复</button>
                  {item.status === 'fix' && <button type="button" disabled={disabled} className="studio-acceptance-fix" onClick={() => onFix(fixDescription(criterion, evidence, item))}><RotateCcw size={13} />继续修复此项</button>}
                </div>
              </div>
            </details>;
          })}
        </div>
        {hasOlderRecord && <p className="studio-acceptance-stale" role="status">工作区版本已变化，旧验收记录未沿用，请重新核对。</p>}
        {storageError && <p className="studio-acceptance-screenshot-error" role="status">{storageError}</p>}
        <p className="studio-acceptance-note">自动测试证据只用于关联版本，最终验收以人工观察记录为准。</p>
      </div>
    </details>
  </section>;
}
