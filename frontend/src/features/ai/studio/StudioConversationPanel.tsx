import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, Clock3, Copy, FileCode2, History, ImagePlus, Maximize2, MessageSquare, Minimize2, Paperclip, Plus, Settings2, Sparkles, Square, Terminal, X } from 'lucide-react';
import { AgentConversationPanel, type AgentConversationPanelProps } from '../AgentConversationPanel';
import { getAgentToolCallResult } from '@/api/agentTaskApi';
import { getMe } from '@/api/authApi';
import { createUuid } from '@/lib/uuid';
import { listTeamMaterials } from '@/api/teamApi';
import type { ProjectTeamContext } from '@/contracts/project';
import type { TeamMaterialView } from '@/contracts/team';
import { authSession, connectionRegistry, handleSessionRevoked } from '@/app/appRuntime';
import { ApiRequestError } from '@/api/ApiRequestError';
import { useWorkspaceSession } from '@/features/editor/workspaceSession';
import { getWorkspaceRevision, useWorkspaceRevision } from '@/features/files/fileQueries';
import { reloadWorkspaceAfterTerminalRun } from '@/features/runs/workspaceReload';
import { useAgentLiveOutput } from '../useAgentLiveOutput';
import * as api from './api';
import { errorText, isActive, type Attachment, type Reference, type Turn, type TurnInput, type Validation } from './types';
import { ModelSettings } from './ModelSettings';
import { StudioMarkdown } from './StudioMarkdown';
import { ReviewChanges } from './ReviewChanges';
import { ToolProgress, ValidationResult } from './ToolProgress';
import { TaskOutcome } from './TaskOutcome';
import { AcceptanceChecklist } from './AcceptanceChecklist';
import { acceptanceCriteria } from './acceptanceEvidence';
import { TaskRun } from './TaskRun';
import { getTaskEvidence } from './taskEvidence';
import type { RuntimeTemplateId } from '@/contracts/project';
import { useTurnStop } from './useTurnStop';
import { containsSensitiveText, redactSensitiveText } from './studioPrivacy';
import { VisualTask, type VisualTarget } from '@/features/preview/VisualTask';
import { ReplayReader } from './ReplayReader';
import './Studio.css';

type Props = AgentConversationPanelProps & { layout: 'main' | 'side'; onLayoutChange(): void; onOpenRunPanel?(): void; teamContext?: ProjectTeamContext; runtimeTemplate?: RuntimeTemplateId; previewRun?: { id: string; url: string } };
type Draft = { target?: VisualTarget; text: string; mode: 'CHAT' | 'TASK'; policy: 'AUTO' | 'REVIEW'; attachments: Attachment[]; references: Reference[] };
const newDraft = (): Draft => ({ text: '', mode: 'CHAT', policy: 'REVIEW', attachments: [], references: [] });
const locationMarker = '\n\n[页面定位]\n';
function composePrompt(draft: Draft) {
  return draft.target ? draft.text.trim() + '\n\n' + draft.target.context : draft.text.trim();
}

function referencesFor(draft: Draft, path = draft.target?.path): Reference[] {
  if (!path || draft.references.some(r => r.kind === 'file' && r.path === path)) return draft.references;
  return [...draft.references, { kind: 'file', path }];
}

function PromptText({ text }: { text: string }) {
  const index = text.lastIndexOf(locationMarker);
  if (index < 0) return <p>{text}</p>;
  return <>
    <p>{text.slice(0, index)}</p>
    <details className="studio-location"><summary>查看页面定位</summary><p>{text.slice(index + locationMarker.length)}</p></details>
  </>;
}

function read<T>(key: string, fallback: T): T { try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } }
function sensitiveInput(text: string, refs: Reference[]) {
  return containsSensitiveText(text) || refs.some(ref => ref.text && containsSensitiveText(ref.text));
}
function write(key: string, value: unknown) { try { const draft = value as Partial<Draft> | null;
  if (draft && typeof draft.text === 'string' && sensitiveInput(draft.text, draft.references ?? [])) {
    sessionStorage.removeItem(key);
    return;
  }
  sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Drafts remain available in memory. */ } }
function readDraft(key: string): Draft {
  const value = read<Partial<Draft>>(key, {});
  if (!value || typeof value.text !== 'string' || !['CHAT', 'TASK'].includes(value.mode ?? '') || !['AUTO', 'REVIEW'].includes(value.policy ?? '')
    || !Array.isArray(value.attachments) || value.attachments.length > 8 || value.attachments.some(a => !a || typeof a.id !== 'string' || typeof a.name !== 'string' || typeof a.mediaType !== 'string' || !Number.isSafeInteger(a.size))
    || !Array.isArray(value.references) || value.references.length > 12 || value.references.some(r => !r || !['file', 'code', 'logs'].includes(r.kind) || typeof r.path !== 'string')) return newDraft();
  const target = value.target;
  if (target !== undefined && (!target || typeof target.context !== 'string' || !target.context.startsWith('[页面定位]\n')
    || typeof target.label !== 'string' || typeof target.revision !== 'string' || !target.revision
    || (target.path !== null && typeof target.path !== 'string') || value.mode !== 'TASK' || value.policy !== 'REVIEW'
    || containsSensitiveText(target.context))) return newDraft();
  return { ...value, text: value.text.slice(0, 24000) } as Draft;
}
function readIntent(key: string): TurnInput | null {
  const value = read<Partial<TurnInput> | null>(key, null);
  return value && typeof value.id === 'string' && typeof value.prompt === 'string' && typeof value.modelId === 'string'
    && typeof value.expectedRevision === 'string' && ['CHAT', 'TASK'].includes(value.mode ?? '') && ['AUTO', 'REVIEW'].includes(value.applyPolicy ?? '')
    && Array.isArray(value.attachmentIds) && Array.isArray(value.references) ? value as TurnInput : null;
}

export function StudioConversationPanel(props: Props) {
  return <ConversationLayout key={JSON.stringify([props.userId, props.projectId])} {...props} />;
}
function ConversationLayout(props: Props) {
  const key = `manao.studio.legacy.${props.userId}.${props.projectId}`;
  const [legacy, setLegacy] = useState(() => read<boolean>(key, false) === true);
  const choose = (value: boolean) => { write(key, value); setLegacy(value); };
  return legacy ? <div className="studio"><button className="studio-configure" onClick={() => choose(false)}>返回新版对话</button><AgentConversationPanel {...props} /></div> : <StudioPanel {...props} onLegacy={() => choose(true)} />;
}

function StudioPanel(props: Props & { onLegacy(): void }) {
  const { userId, projectId } = props; const client = useQueryClient();
  const prefix = `manao.studio.${userId}.${projectId}`;
  const [selected, setSelected] = useState<string | null>(() => { const value = read<unknown>(`${prefix}.selected`, null); return typeof value === 'string' ? value : null; });
  const [activated, setActivated] = useState(!!props.uiActive);
  useEffect(() => { if (props.uiActive) setActivated(true); }, [props.uiActive]);
  const [draft, setDraft] = useState<Draft>(() => readDraft(`${prefix}.draft.${selected ?? 'new'}`));
  const [modelId, setModelId] = useState<string>(() => read(`manao.studio.model.${userId}`, ''));
  const [settings, setSettings] = useState(false), [historyOpen, setHistoryOpen] = useState(false), [search, setSearch] = useState('');
  const [sending, setSending] = useState(false), [uploading, setUploading] = useState(false), [importingTeamMaterial, setImportingTeamMaterial] = useState(false), [error, setError] = useState('');
  const [pendingIntent, setPendingIntent] = useState<TurnInput | null>(() => readIntent(`${prefix}.intent.${selected}`));
  const [retryStream, setRetryStream] = useState(0), [connection, setConnection] = useState('');
  const [referenceKind, setReferenceKind] = useState<'code' | 'logs' | null>(null), [referenceText, setReferenceText] = useState('');
  const [nearBottom, setNearBottom] = useState(true), [creating, setCreating] = useState(false);
  const scroller = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null), textarea = useRef<HTMLTextAreaElement>(null);
  const sendGuard = useRef(false), scope = useRef({ alive: true, selected }); scope.current.selected = selected;
  const propsRef = useRef(props); propsRef.current = props;
  const teamContext = props.teamContext;
  useEffect(() => {
    const current = scope.current;
    current.alive = true;
    return () => { current.alive = false; };
  }, []);
  const models = useQuery({ queryKey: api.studioKeys.models(userId), queryFn: api.listModels, enabled: activated && !!userId, retry: false });
  const teamMaterials = useQuery({ queryKey: ['studio-team-materials', teamContext?.teamId],
    queryFn: ({ signal }) => teamContext ? listTeamMaterials(teamContext.teamId, undefined, signal) : Promise.resolve([]),
    select: materials => teamContext ? materials.filter(material =>
      material.teamTaskId === null || material.teamTaskId === teamContext.teamTaskId) : [],
    enabled: !!teamContext, retry: false });
  const conversations = useQuery({ queryKey: api.studioKeys.conversations(userId, projectId), queryFn: () => api.listConversations(projectId), enabled: activated && !!userId, retry: false });
  const turns = useQuery({ queryKey: api.studioKeys.turns(userId, projectId, selected), queryFn: ({ signal }) => api.listTurns(projectId, selected!, signal), enabled: activated && !!selected && !!userId, retry: false,
    refetchInterval: query => query.state.data?.some(t => isActive(t) || ['APPLYING', 'VALIDATING'].includes(t.application?.state ?? '')) ? 2000 : false });
  const revision = useWorkspaceRevision(projectId);
  const activePath = useWorkspaceSession(s => s.activePath), dirtyCount = useWorkspaceSession(s => s.dirtyPaths.size);
  const active = turns.data?.find(isActive); const model = models.data?.find(m => m.id === modelId) ?? models.data?.[0];
  useEffect(() => { if (model && model.id !== modelId) setModelId(model.id); }, [model, modelId]);
  useEffect(() => write(`manao.studio.model.${userId}`, modelId), [modelId, userId]);
  useEffect(() => write(`${prefix}.draft.${selected ?? 'new'}`, draft), [draft, prefix, selected]);
  const choose = useCallback((id: string) => {
    if (sending || uploading || importingTeamMaterial) return;
    write(`${prefix}.draft.${selected ?? 'new'}`, draft); write(`${prefix}.selected`, id);
    setDraft(readDraft(`${prefix}.draft.${id}`)); setSelected(id); setPendingIntent(readIntent(`${prefix}.intent.${id}`));
    setError(''); setHistoryOpen(false); setNearBottom(true);
  }, [draft, importingTeamMaterial, prefix, selected, sending, uploading]);
  // A deleted conversation must not be reselected from a stale list after a 404.
  const initialSelection = useRef(selected === null);
  useEffect(() => {
    if (!initialSelection.current || !conversations.data || sending || uploading || importingTeamMaterial) return;
    initialSelection.current = false;
    if (!selected && conversations.data[0]) choose(conversations.data[0].id);
  }, [choose, conversations.data, selected, sending, uploading, importingTeamMaterial]);
  useEffect(() => {
    if (selected && turns.error instanceof ApiRequestError && turns.error.status === 404) {
      write(`${prefix}.selected`, null); setSelected(null); setPendingIntent(null);
      setError('会话已不可用，草稿已保留；可新建会话继续。');
    }
  }, [selected, turns.error, prefix]);
  const lastTask = useRef('');
  const updateTurn = useCallback((turn: Turn) => {
    if (!scope.current.alive || turn.conversationId !== scope.current.selected) return;
    client.setQueryData<Turn[]>(api.studioKeys.turns(userId, projectId, turn.conversationId), old => {
      const previous = old?.find(t => t.id === turn.id);
      if (previous && previous.version > turn.version) return old;
      return previous ? old!.map(t => t.id === turn.id ? turn : t) : [...old ?? [], turn];
    });
    if (turn.task) { const signature = JSON.stringify(turn.task); if (signature !== lastTask.current) { lastTask.current = signature; propsRef.current.onTaskAccepted(turn.task); } }
  }, [client, userId, projectId]);
  useEffect(() => {
    if (!pendingIntent || !turns.data?.some(t => t.id === pendingIntent.id)) return;
    write(`${prefix}.intent.${selected}`, null); setPendingIntent(null);
  }, [pendingIntent, turns.data, prefix, selected]);
  const stopControl = useTurnStop(projectId, active, updateTurn);
  // One stream per active turn; reconnects reuse the turn id and replace monotonic snapshots.
  const chatId = active?.mode === 'CHAT' ? active.id : null;
  useEffect(() => {
    if (!chatId) { setConnection(''); return; }
    const controller = new AbortController(), snapshot = authSession.getSnapshot(); let timer: ReturnType<typeof setTimeout>; let attempts = 0;
    const unregister = connectionRegistry.register(() => controller.abort());
    const connect = async () => {
      setConnection(attempts ? '正在重连…' : '正在连接…');
      try {
        const response = await api.openEvents(projectId, chatId, controller.signal);
        setConnection('正在回复');
        await api.consumeEvents(response, turn => { if (turn.id !== chatId || turn.conversationId !== selected) throw new Error('Stream identity mismatch'); updateTurn(turn); }, controller.signal);
        if (!controller.signal.aborted) {
          const latest = await api.getTurn(projectId, chatId); updateTurn(latest);
          if (isActive(latest)) timer = setTimeout(() => { void connect(); }, 700);
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        try { await getMe({ suppressUnauthorized: true }); }
        catch (authFailure) { if (authFailure instanceof ApiRequestError && authFailure.status === 401) handleSessionRevoked(snapshot); setConnection('连接中断'); return; }
        if (failure instanceof Error && failure.message === 'AUTH_REVOKED') { handleSessionRevoked(snapshot); return; }
        setConnection('连接中断，已保存收到的内容');
        if (++attempts <= 3) timer = setTimeout(() => { void connect(); }, 800 * 2 ** attempts);
      }
    };
    void connect(); return () => { controller.abort(); unregister(); clearTimeout(timer); };
  }, [chatId, projectId, selected, retryStream, updateTurn]);
  useEffect(() => {
    const element = scroller.current; if (!element || !nearBottom) return;
    element.scrollTop = element.scrollHeight;
    // Follow streamed output only. Opening a finished task's details must keep its heading in view.
    if (!active || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => { element.scrollTop = element.scrollHeight; });
    if (element.firstElementChild) observer.observe(element.firstElementChild); return () => observer.disconnect();
  }, [selected, nearBottom, active, turns.data?.length]);
  const create = async () => {
    if (creating || sending || uploading || importingTeamMaterial) return;
    setCreating(true); setError('');
    try { const conversation = await api.createConversation(projectId, createUuid()); if (!scope.current.alive) return; await client.invalidateQueries({ queryKey: api.studioKeys.conversations(userId, projectId) }); choose(conversation.id); }
    catch (failure) { if (scope.current.alive) setError(errorText(failure)); } finally { if (scope.current.alive) setCreating(false); }
  };
  const updateDraft = (next: Partial<Draft>) => setDraft(old => ({ ...old, ...next }));
  const prepareFollowUp = (text: string, policy: Draft['policy']) => {
    if (sending || pendingIntent || importingTeamMaterial || uploading) {
      setError('请等待当前请求确认后再继续修复。');
      return;
    }
    const next = draft.text.trim() ? `${draft.text}\n\n${text}` : text;
    if (next.length > 6000) {
      setError('加入修复说明后会超过 6000 字，请先精简草稿。');
      textarea.current?.focus();
      return;
    }
    updateDraft({ target: undefined, text: next, mode: 'TASK', policy });
    setError('');
    textarea.current?.focus();
  };
  const prompt = composePrompt(draft);
  const references = referencesFor(draft);
  const taskBlocked = props.pollFailed || props.writePending || props.reloading || !props.runAuthorityKnown || !!props.task?.writesLocked || dirtyCount > 0 || revision == null || prompt.length > 6000 || references.length > 12;
  const send = async (retry?: TurnInput) => {
    if (sendGuard.current || active || uploading || importingTeamMaterial || !retry && (!model || !!pendingIntent || !draft.text.trim()) || !retry && draft.mode === 'TASK' && (taskBlocked || !model?.tools)) return;
    if (sensitiveInput(retry?.prompt ?? prompt, retry?.references ?? references)) {
      setError('检测到疑似密钥。请先删除或脱敏，再发送。');
      return;
    }
    if (!retry && draft.target && (draft.target.revision !== getWorkspaceRevision(client, projectId)
      || draft.mode !== 'TASK' || draft.policy !== 'REVIEW')) {
      setError('选取后项目版本或审阅方式已变化，请重新点选元素。');
      return;
    }
    sendGuard.current = true; setSending(true); setError('');
    const mode = retry?.mode ?? draft.mode;
    if (mode === 'TASK') props.onSubmissionPendingChange?.(true);
    let conversationId = selected;
    try {
      if (!conversationId) { const created = await api.createConversation(projectId, createUuid()); conversationId = created.id; scope.current.selected = conversationId; write(`${prefix}.selected`, conversationId); setSelected(conversationId); }
      const input: TurnInput = retry ?? { id: createUuid(), prompt, mode, applyPolicy: draft.policy, modelId: model!.id,
        expectedRevision: draft.target?.revision ?? getWorkspaceRevision(client, projectId) ?? revision ?? '0', attachmentIds: draft.attachments.map(a => a.id), references };
      // Lost responses are reconciled against this exact request, including its original revision.
      sessionStorage.setItem(`${prefix}.intent.${conversationId}`, JSON.stringify(input)); setPendingIntent(input);
      let turn: Turn;
      if (retry) { try { turn = await api.getTurn(projectId, input.id); } catch (failure) { if (!(failure instanceof ApiRequestError) || failure.status !== 404) throw failure; turn = await api.sendTurn(projectId, conversationId, input); } }
      else turn = await api.sendTurn(projectId, conversationId, input);
      if (!scope.current.alive || scope.current.selected !== conversationId) return;
      updateTurn(turn); setDraft(old => ({ ...old, target: undefined, text: '', references: [], attachments: [] })); setPendingIntent(null); write(`${prefix}.intent.${conversationId}`, null);
      void client.invalidateQueries({ queryKey: api.studioKeys.conversations(userId, projectId) }); setNearBottom(true); textarea.current?.focus();
    } catch (failure) {
      if (scope.current.alive) {
        setError(errorText(failure));
        // A definite rejection permits editing. Ambiguous transport outcomes keep the original intent.
        if (failure instanceof ApiRequestError && failure.status >= 400 && failure.status < 500 && failure.body?.code !== 'AI_TASK_MISMATCH') {
          write(`${prefix}.intent.${conversationId}`, null); setPendingIntent(null);
        }
      }
    }
    finally { sendGuard.current = false; if (scope.current.alive) setSending(false); if (mode === 'TASK') propsRef.current.onSubmissionPendingChange?.(false); }
  };
  const upload = async (files: FileList | File[]) => {
    if (uploading || importingTeamMaterial || sending) return;
    const list = Array.from(files);
    if (draft.attachments.length + list.length > 8 || list.some(f => f.size > 8 * 1024 * 1024 || f.size === 0) || draft.attachments.reduce((n, f) => n + f.size, 0) + list.reduce((n, f) => n + f.size, 0) > 16 * 1024 * 1024) { setError('最多 8 个附件，单个 8 MiB，总计 16 MiB。'); return; }
    setUploading(true); setError('');
    try {
      for (const file of list) {
        const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]!); reader.onerror = () => reject(new Error('Read failed')); reader.readAsDataURL(file); });
        const saved = await api.uploadAttachment(projectId, { name: file.name, mediaType: file.type, base64 });
        if (scope.current.alive) setDraft(old => ({ ...old, attachments: [...old.attachments, saved] }));
      }
    } catch (failure) { if (scope.current.alive) setError(errorText(failure)); }
    finally { if (scope.current.alive) setUploading(false); if (fileInput.current) fileInput.current.value = ''; }
  };
  const importTeamMaterial = async (material: TeamMaterialView | undefined) => {
    if (!material || uploading || importingTeamMaterial || sending) return;
    const currentSize = draft.attachments.reduce((total, attachment) => total + attachment.size, 0);
    if (draft.attachments.length >= 8 || material.sizeBytes <= 0 || material.sizeBytes > 8 * 1024 * 1024
      || currentSize + material.sizeBytes > 16 * 1024 * 1024) {
      setError('最多 8 个附件，单个 8 MiB，总计 16 MiB。');
      return;
    }
    setImportingTeamMaterial(true); setError('');
    try {
      const imported = await api.importTeamMaterialAttachment(projectId, material.id);
      if (scope.current.alive) setDraft(old => ({ ...old, attachments: [...old.attachments, imported] }));
    } catch (failure) { if (scope.current.alive) setError(errorText(failure)); }
    finally { if (scope.current.alive) setImportingTeamMaterial(false); }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } };
  const history = <div className="studio-history-list"><label><span className="sr-only">搜索会话</span><input placeholder="搜索会话…" value={search} onChange={e => setSearch(e.target.value)} /></label><button className="studio-new-conversation" disabled={creating || sending || uploading || importingTeamMaterial} onClick={() => { void create(); }}><Plus size={15} />新建会话</button>{conversations.data?.filter(c => c.title.toLowerCase().includes(search.toLowerCase())).map(c => <button key={c.id} aria-current={selected === c.id ? 'page' : undefined} disabled={sending || uploading || importingTeamMaterial} onClick={() => choose(c.id)}><MessageSquare size={14} /><span>{c.title}<small>{new Date(c.updatedAt).toLocaleDateString('zh-CN')}</small></span></button>)}{conversations.isError && <button onClick={() => { void conversations.refetch(); }}>会话加载失败，重试</button>}</div>;
  return <section className="studio" data-layout={props.layout} aria-label="Manao AI 对话">
    <header className="studio-header"><div className="studio-title"><span className="studio-logo"><Sparkles size={19} /></span><div><strong>Manao AI</strong><span>想法，从这里开始</span></div></div><div className="studio-header-actions">
      <VisualTask projectId={projectId} revision={revision ?? null} run={props.previewRun} runtimeTemplate={props.runtimeTemplate}
        activePath={activePath} disabled={sending || uploading || importingTeamMaterial || !!pendingIntent || !!active || dirtyCount > 0}
        onPrepare={(target: VisualTarget) => {
          if (composePrompt({ ...draft, target }).length > 6000) return '加入页面位置后将超过 6000 字，请精简草稿。';
          if (getWorkspaceRevision(client, projectId) !== target.revision || pendingIntent) return '项目版本或任务状态已变化，请重新点选。';
          if (referencesFor(draft, target.path).length > 12) return '文件引用已满，请先移除一个引用。';
          updateDraft({ mode: 'TASK', policy: 'REVIEW', target });
          setError('');
          requestAnimationFrame(() => textarea.current?.focus());
          return null;
        }} />
      <ReplayReader />
      <button className="studio-icon" title="新建会话" aria-label="新建会话" disabled={creating || sending || uploading} onClick={() => { void create(); }}><Plus size={18} /></button><button className="studio-icon" title="会话历史" aria-label="会话历史" aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}><History size={17} /></button><button className="studio-icon" title="模型设置" aria-label="模型设置" onClick={() => setSettings(true)}><Settings2 size={17} /></button><button className="studio-icon" title={props.layout === 'main' ? '切换到右侧面板' : '切换到主区域'} aria-label={props.layout === 'main' ? '切换到右侧面板' : '切换到主区域'} onClick={props.onLayoutChange}>{props.layout === 'main' ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button></div></header>
    {historyOpen && <div className="studio-history-popover" role="region" aria-label="会话历史列表">{history}<button className="studio-configure" onClick={props.onLegacy}>查看旧版会话</button></div>}
    {props.historyTarget && createPortal(history, props.historyTarget)}
    {props.task?.writesLocked && props.task.taskId !== active?.id && <div className="studio-notice">项目任务尚未结束，结束后才能继续修改文件。<button disabled={props.closePending} onClick={props.onClose}>{props.closePending ? '结束中…' : '结束当前任务'}</button></div>}
    <div className="studio-scroll" ref={scroller} tabIndex={0} aria-label="对话消息" onScroll={e => { const el = e.currentTarget; setNearBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 100); }}><div className="studio-message-list">
      {turns.isPending && selected ? <p className="studio-muted studio-loading">正在加载会话…</p> : turns.isError ? <div role="alert" className="studio-error">会话加载失败。<button onClick={() => { void turns.refetch(); }}>重新加载</button></div> : !turns.data?.length && <div className="studio-welcome"><span className="studio-welcome-icon"><Sparkles size={31} /></span><span className="studio-eyebrow">围绕项目，展开对话</span><h2>从一个想法开始</h2><p>聊一聊思路，或把任务交给我。<br />项目上下文、代码和执行结果，都在同一个对话里。</p><div className="studio-suggestions"><button disabled={!!draft.target} onClick={() => updateDraft({ mode: 'CHAT', text: '帮我梳理当前项目的结构和主要功能' })}><MessageSquare size={17} /><strong>理解这个项目</strong><span>读取项目，理清结构与思路</span></button><button disabled={!!draft.target} onClick={() => updateDraft({ mode: 'TASK', text: '检查当前项目，提出可审阅的改进并运行验证' })}><FileCode2 size={17} /><strong>一起完成任务</strong><span>审阅代码变更后再应用</span></button></div></div>}
      {turns.data?.map(turn => <TurnMessage key={turn.id} turn={turn} currentRevision={revision ?? null} userId={userId} projectId={projectId} runtimeTemplate={props.runtimeTemplate} teamTaskTitle={props.teamContext?.teamTaskTitle} blocked={props.pollFailed || !!active || sending || props.writePending || props.reloading || !props.runAuthorityKnown || props.hasActiveRun || dirtyCount > 0 || !!props.task?.writesLocked && props.task.taskId !== turn.application?.taskId} onOpenRunPanel={props.onOpenRunPanel} onFollowUp={prepareFollowUp} onUpdate={updateTurn} onBusy={(pending, confirmed) => { propsRef.current.onSubmissionPendingChange?.(pending); if (!pending && confirmed) void reloadWorkspaceAfterTerminalRun({ projectId, queryClient: client }).catch(() => setError('变更已提交，工作区重新加载失败，请刷新页面核对。')); }} onRetry={() => { const index = turn.prompt.lastIndexOf(locationMarker);
        updateDraft({ target: undefined, text: index < 0 ? turn.prompt : turn.prompt.slice(0, index), mode: turn.mode, policy: turn.applyPolicy, references: turn.references, attachments: turn.attachments ?? [] });
        if (index >= 0) setError('请重新点选网页元素，核对当前版本后再发送。'); textarea.current?.focus(); }} />)}
    </div></div>
    {!nearBottom && <button className="studio-jump" onClick={() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); setNearBottom(true); }}><ArrowDown size={14} />回到最新消息</button>}
    <div className="studio-composer-wrap">
      {error && <p role="alert" className="studio-error">{error}<button className="studio-icon" aria-label="关闭错误提示" onClick={() => setError('')}><X size={13} /></button></p>}
      {stopControl.stopError && <p role="alert" className="studio-error">{stopControl.stopError}</p>}
      {pendingIntent && !active && <div className="studio-notice">上次发送的结果尚未确认。<button disabled={sending} onClick={() => { void send(pendingIntent); }}>检查上次发送结果</button></div>}
      <div className="studio-composer" onDragOver={e => { e.preventDefault(); }} onDrop={e => { e.preventDefault(); void upload(e.dataTransfer.files); }}>
        <div className="studio-composer-top"><div className="studio-mode" role="group" aria-label="对话模式"><button aria-pressed={draft.mode === 'CHAT'} disabled={sending || !!draft.target} onClick={() => updateDraft({ mode: 'CHAT' })}><MessageSquare size={14} />聊天</button><button aria-pressed={draft.mode === 'TASK'} disabled={sending} onClick={() => updateDraft({ mode: 'TASK' })}><Terminal size={14} />任务</button></div>{draft.mode === 'TASK' ? <select aria-label="变更应用方式" value={draft.policy} disabled={sending || !!draft.target} onChange={e => updateDraft({ policy: e.target.value as Draft['policy'] })}><option value="REVIEW">审阅后应用</option><option value="AUTO">自动应用</option></select> : <span className="studio-read-only">项目只读</span>}</div>
        {draft.target && <div className="studio-picked-target">
          <span>已选中 <strong>{draft.target.label}</strong>{draft.target.path && <code>{draft.target.path}</code>}</span>
          <button type="button" disabled={sending} onClick={() => updateDraft({ target: undefined })}>解除定位</button>
        </div>}
        {(draft.references.length > 0 || draft.attachments.length > 0) && <div className="studio-chips">{draft.references.map((ref, i) => <span key={`${ref.kind}${i}`}><FileCode2 size={12} />{ref.kind === 'code' ? '代码片段' : ref.kind === 'logs' ? '日志片段' : ref.path}<button aria-label={`移除引用 ${ref.path}`} disabled={sending} onClick={() => updateDraft({ references: draft.references.filter((_, n) => i !== n) })}><X size={11} /></button></span>)}{draft.attachments.map(file => <span key={file.id}>{file.mediaType.startsWith('image/') ? <ImagePlus size={12} /> : <Paperclip size={12} />}{file.name}{file.truncated && '（已截断）'}<button disabled={sending || uploading || importingTeamMaterial} aria-label={`移除附件 ${file.name}`} onClick={() => updateDraft({ attachments: draft.attachments.filter(f => f.id !== file.id) })}><X size={11} /></button></span>)}</div>}
        <textarea ref={textarea} aria-label="消息输入" placeholder={draft.target ? '想怎么改？例如，把这个按钮改成绿色' : draft.mode === 'CHAT' ? '聊聊想法，或询问当前项目…' : '描述要完成的任务…'} value={draft.text} maxLength={draft.target ? Math.max(0, 5998 - draft.target.context.length) : draft.mode === 'TASK' ? 6000 : 24000} disabled={sending} onChange={e => updateDraft({ text: e.target.value })} onKeyDown={onKeyDown} onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void upload(e.clipboardData.files); } }} />
        <div className="studio-composer-bottom"><div className="studio-composer-tools"><button className="studio-icon" aria-label="上传附件" title="图片、PDF、Word、Excel、文本" disabled={uploading || importingTeamMaterial || sending} onClick={() => fileInput.current?.click()}><Paperclip size={17} /></button><input ref={fileInput} className="sr-only" type="file" aria-label="选择附件" multiple accept="image/png,image/jpeg,image/webp,.pdf,.docx,.xlsx,.txt,.md,.log,.java,.py,.ts,.tsx,.js,.json,.xml,.yaml,.yml,.csv,.css,.html,.sql" onChange={e => { if (e.target.files) void upload(e.target.files); }} />
          {props.teamContext && <select aria-label="从团队资料添加" value="" disabled={uploading || importingTeamMaterial || sending || teamMaterials.isPending || teamMaterials.isError || !teamMaterials.data?.length}
            onChange={event => { const material = teamMaterials.data?.find(item => item.id === event.target.value); event.target.value = ''; void importTeamMaterial(material); }}>
            <option value="">{importingTeamMaterial ? '正在添加团队资料…' : '从团队资料添加'}</option>
            {teamMaterials.data?.map(material => <option key={material.id} value={material.id}>{material.filename}</option>)}
          </select>}
          <button className="studio-icon" aria-label="引用当前文件" title="引用当前文件" disabled={!activePath || sending || references.length >= 12 || draft.target?.path === activePath} onClick={() => { if (activePath && !draft.references.some(r => r.kind === 'file' && r.path === activePath)) updateDraft({ references: [...draft.references, { kind: 'file', path: activePath }] }); }}><FileCode2 size={17} /></button><button className="studio-icon" aria-label="添加代码引用" title="添加代码引用" disabled={sending || references.length >= 12} onClick={() => { setReferenceKind('code'); setReferenceText(''); }}><span className="studio-code-symbol">{'</>'}</span></button><button className="studio-icon" aria-label="添加日志引用" title="添加日志引用" disabled={sending || references.length >= 12} onClick={() => { setReferenceKind('logs'); setReferenceText(''); }}><Clock3 size={16} /></button>
          <select aria-label="选择模型" value={model?.id ?? ''} onChange={e => setModelId(e.target.value)} disabled={sending || models.isPending}>{!models.data?.length && <option value="">配置模型后开始</option>}{models.data?.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></div>
          {active ? <button className="studio-stop" aria-label="停止生成" disabled={stopControl.stopping || active.state === 'STOPPING' && !stopControl.stopError} onClick={stopControl.stop}><Square size={12} fill="currentColor" />{active.state === 'STOPPING' ? '正在停止…' : '停止'}</button> : <button className="studio-send" aria-label="发送消息" title="Enter 发送，Shift + Enter 换行" disabled={sending || uploading || importingTeamMaterial || !draft.text.trim() || !model || !!pendingIntent || draft.mode === 'TASK' && (taskBlocked || !model.tools)} onClick={() => { void send(); }}><ArrowUp size={18} /></button>}
        </div>
      </div>
      <div className="studio-composer-hint"><span>{uploading ? '附件上传中…' : importingTeamMaterial ? '正在添加团队资料…' : active ? connection || (active.state === 'STOPPING' ? '正在停止任务，结束后恢复编辑权限' : '任务正在执行') : draft.mode === 'TASK' && dirtyCount ? '请先保存编辑器中的修改' : draft.mode === 'TASK' ? draft.policy === 'REVIEW' ? '先生成变更方案，经审阅后应用到项目文件' : '任务将直接修改当前项目' : '按需读取项目上下文，不修改文件或执行命令'}</span>{props.teamContext && teamMaterials.isLoading && <span role="status">正在加载团队资料…</span>}{props.teamContext && teamMaterials.isError && <button onClick={() => { void teamMaterials.refetch(); }}>团队资料加载失败，重试</button>}{active?.mode === 'CHAT' && connection.includes('中断') ? <button onClick={() => setRetryStream(n => n + 1)}>重连</button> : <span>Enter 发送 · Shift + Enter 换行</span>}</div>
      {!models.isPending && !models.data?.length && <button className="studio-configure" onClick={() => setSettings(true)}>{models.isError ? '模型列表加载失败，打开设置重试' : '添加你的 API 地址、Key 和模型'}</button>}
    </div>
    {settings && <ModelSettings models={models.data ?? []} onClose={() => setSettings(false)} onSaved={saved => { void client.invalidateQueries({ queryKey: api.studioKeys.models(userId) }); if (saved) { setModelId(saved.id); setSettings(false); } }} />}
    {referenceKind && <ReferenceDialog kind={referenceKind} text={referenceText} setText={setReferenceText} onClose={() => setReferenceKind(null)} onAdd={() => { if (referenceText.trim()) updateDraft({ references: [...draft.references, { kind: referenceKind, path: referenceKind === 'code' ? activePath ?? '代码片段' : '日志片段', text: referenceText }] }); setReferenceKind(null); }} />}
  </section>;
}

function ReferenceDialog({ kind, text, setText, onClose, onAdd }: { kind: string; text: string; setText(text: string): void; onClose(): void; onAdd(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="studio-reference-dialog" onCancel={onClose}><h2>添加{kind === 'code' ? '代码' : '日志'}引用</h2><textarea aria-label="引用内容" value={text} maxLength={32000} onChange={e => setText(e.target.value)} autoFocus /><footer><button onClick={onClose}>取消</button><button className="studio-primary" disabled={!text.trim()} onClick={onAdd}>添加引用</button></footer></dialog>;
}
function TurnMessage({ turn, userId, projectId, runtimeTemplate, currentRevision, teamTaskTitle, blocked, onOpenRunPanel, onFollowUp, onUpdate, onBusy, onRetry }: { turn: Turn; userId: string; projectId: string; runtimeTemplate?: RuntimeTemplateId; currentRevision: string | null; teamTaskTitle?: string; blocked: boolean; onOpenRunPanel?: () => void; onFollowUp(text: string, policy: Turn['applyPolicy']): void; onUpdate(turn: Turn): void; onBusy(pending: boolean, confirmed?: boolean): void; onRetry(): void }) {
  const active = isActive(turn); const [copied, setCopied] = useState(false);
  const buildScope = { revision: turn.task?.workspaceRevision ?? null, workspace: currentRevision };
  const live = useAgentLiveOutput({ userId, projectId, conversationId: turn.id, taskId: turn.mode === 'TASK' && active ? turn.id : null, enabled: turn.mode === 'TASK' && active });
  const taskText = live.latest?.current?.blocks.filter(b => b.kind === 'text').map(b => b.text).join('') || turn.task?.progress.filter(p => p.kind === 'message').at(-1)?.text;
  const reply = redactSensitiveText(turn.mode === 'TASK' && active ? taskText || turn.reply : turn.reply);
  const reasoning = turn.reasoning || live.latest?.current?.blocks.filter(b => b.kind === 'thinking').map(b => b.text).join('');
  const lastBuild = turn.task?.progress.filter(p => p.kind === 'tool_end' && p.text.startsWith('build ')).at(-1)?.text.split(' ')[1];
  const build = useQuery({ queryKey: ['studio-build', userId, projectId, turn.id, lastBuild], queryFn: () => getAgentToolCallResult(projectId, turn.id, lastBuild!), enabled: !!lastBuild, retry: false });
  const error = turn.error ? errorText({ body: { code: turn.error } }) : '';
  const buildData = build.data?.data as Validation | undefined;
  const taskEvidence = turn.mode === 'TASK' && !active ? getTaskEvidence(turn, buildData, currentRevision) : null;
  const canOpenRun = taskEvidence?.applied && !taskEvidence.incomplete && taskEvidence.paths.length > 0;
  const [applying, setApplying] = useState(false);
  const reviewPending = turn.applyPolicy === 'REVIEW' && !['COMPLETED', 'REJECTED', 'VALIDATION_FAILED'].includes(turn.application?.state ?? '');
  // Keep the review controls mounted until the final receipt has been fetched.
  const showReview = !taskEvidence || reviewPending || applying;
  const review = turn.files.length > 0 && <ReviewChanges userId={userId} projectId={projectId} turn={turn}
    blocked={blocked} evidence={taskEvidence} onUpdate={onUpdate}
    onBusy={(pending, confirmed) => { setApplying(pending); onBusy(pending, confirmed); }} />;
  const progress = <>
    {reasoning && <details className="studio-thinking"><summary>思考过程{active ? ' · 进行中' : ''}</summary><p>{redactSensitiveText(reasoning)}</p></details>}
    <ToolProgress turn={turn} projectId={projectId} scope={buildScope} />
  </>;
  const validation = build.data && <ValidationResult title={turn.applyPolicy === 'REVIEW' ? '应用前验证' : '任务结果验证'} data={build.data.data} scope={buildScope} />;
  // An applied subset can differ from the original proposal. Never present the proposal as a receipt.
  const archiveReply = !!taskEvidence && !reviewPending && (turn.files.length > 0 || taskEvidence.paths.length > 0);
  const answer = reply && <StudioMarkdown text={reply} streaming={active} />;
  const copyReply = reply && <button type="button" aria-label={archiveReply ? '复制原回复' : '复制回复'}
    onClick={() => { void navigator.clipboard.writeText(reply).then(() => setCopied(true)).catch(() => setCopied(false)); }}>
    {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? '已复制' : archiveReply ? '复制原回复' : '复制'}
  </button>;
  const repair = () => {
    if (!taskEvidence) return;
    const context = [
      `请继续修复这个任务：${turn.prompt.slice(0, 4000)}`,
      taskEvidence.summary,
      '请先检查当前项目和这次任务的实际结果，定位原因后再修改，并重新运行相关验证。',
    ].join('\n');
    onFollowUp(context, turn.applyPolicy);
  };
  return <article className="studio-turn" data-turn-id={turn.id}>
    <div className="studio-user"><div className="studio-user-meta"><span>{turn.mode === 'TASK' ? '任务' : '聊天'}</span>{turn.mode === 'TASK' && <span>{turn.applyPolicy === 'REVIEW' ? '审阅后应用' : '自动应用'}</span>}<time>{new Date(turn.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time></div><PromptText text={redactSensitiveText(turn.prompt)} />{((turn.attachments?.length ?? 0) > 0 || turn.references.length > 0) && <div className="studio-sent-context">{turn.references.map((r, i) => <span key={i}><FileCode2 size={12} />{r.path}</span>)}{turn.attachments?.map(a => <span key={a.id}><Paperclip size={12} />{a.name}</span>)}</div>}</div>
    <div className="studio-assistant"><span className="studio-avatar"><Sparkles size={16} /></span><div className="studio-assistant-body">
      <div className="studio-assistant-meta"><strong>Manao</strong>{!taskEvidence && <span>{active ? turn.state === 'ATTENTION' ? '等待处理' : '正在处理' : turn.state === 'STOPPED' ? '已停止' : turn.state === 'FAILED' ? '未完成' : '已完成'}</span>}</div>
      {!taskEvidence && progress}
      {!archiveReply && answer}
      {!reply && !taskEvidence && (active ? <div className="studio-generating" role="status"><span /><span /><span /><small>{turn.state === 'STOPPING' ? '正在确认停止…' : '正在准备回复…'}</small></div> : <p className="studio-muted">没有生成回复内容。</p>)}
      {error && <p className="studio-error" role="alert">{error} <code>{turn.error}</code></p>}
      {taskEvidence && <TaskOutcome turn={turn} userId={userId} projectId={projectId} runtimeTemplate={runtimeTemplate} onBusy={onBusy} build={buildData} loading={!!lastBuild && build.isPending}
        buildError={!!lastBuild && build.isError} currentRevision={currentRevision} onRetryBuild={() => { void build.refetch(); }}
        onRepair={repair} teamTaskTitle={teamTaskTitle} disabled={applying} rollbackBlocked={blocked}
        runAction={onOpenRunPanel && canOpenRun && <TaskRun onOpenRunPanel={onOpenRunPanel} disabled={blocked || applying} />}>
        {archiveReply && reply && <div className="studio-original-reply">
          <div className="studio-message-actions"><strong>{turn.applyPolicy === 'REVIEW' ? '应用前的原始方案' : '原始回复'}</strong>{copyReply}</div>
          {answer}
        </div>}
        {!showReview && review}
        {validation}
        {progress}
      </TaskOutcome>}
      {showReview && review}
      {!taskEvidence && validation}
      {taskEvidence && <AcceptanceChecklist turn={turn} build={buildData} userId={userId} projectId={projectId} criteria={acceptanceCriteria(taskEvidence)} currentRevision={currentRevision} onFix={description => onFollowUp(`请依据下列验收记录继续修复，并重新验证。\n\n${description}`, turn.applyPolicy)} disabled={applying || blocked} />}
      {!active && <div className="studio-message-actions">{!archiveReply && copyReply}<button onClick={onRetry}>再次编辑</button></div>}
    </div></div>
  </article>;
}
