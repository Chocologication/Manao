import { useState, type ChangeEvent, type ReactNode } from 'react';
import { Activity, BookOpenCheck, Check, CheckCircle2, ChevronRight, ClipboardCopy, FileCode2, FlaskConical, LoaderCircle, RotateCcw, XCircle } from 'lucide-react';
import { getTaskEvidence, toolLabel, type TaskEvidence } from './taskEvidence';
import type { Turn, Validation } from './types';
import type { RuntimeTemplateId } from '@/contracts/project';
import { TaskReplayExport } from './TaskReplayExport';
import { TurnRollback } from './TurnRollback.tsx';
import './TaskOutcome.css';

const bounded = (text: string, limit: number) => text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

type Props = {
  turn: Turn;
  userId?: string;
  projectId: string;
  runtimeTemplate?: RuntimeTemplateId;
  onBusy?(pending: boolean, confirmed?: boolean): void;
  build?: Validation;
  loading: boolean;
  buildError?: boolean;
  currentRevision?: string | null;
  onRetryBuild?(): void;
  onRepair(): void;
  onQuiz?(): void;
  onPractice?(): void;
  teamTaskTitle?: string;
  children?: ReactNode;
  runAction?: ReactNode;
  rollbackBlocked?: boolean;
  disabled: boolean;
};

function resultSentence(evidence: TaskEvidence, pending: boolean, buildError: boolean) {
  const { applicationState, paths, check, version } = evidence;
  if (applicationState === 'APPLYING') return '正在应用所选修改…';
  if (applicationState === 'VALIDATING') return '正在检查修改后的项目…';
  if (applicationState === 'REJECTED') return '已拒绝修改，项目文件未改变。';
  if (evidence.stopped) return '任务已停止，最终结果未确认。';
  if (pending || evidence.active) return '任务正在处理，完成后会显示结果。';
  if (evidence.failedTask) return check?.failed && version !== 'stale' ? '任务未完成，验证未通过。' : '任务未完成，请查看失败原因。';
  if (evidence.incomplete) return '修改已应用，但变更记录不完整。';

  const files = paths.length === 1 ? bounded(paths[0], 52) : `${paths.length} 个文件`;
  // A proposal may have passed its own checks while the workspace is still unchanged.
  if (evidence.policy === 'REVIEW' && !applicationState) {
    if (evidence.failed) return '修改方案未通过检查，文件还没改动。';
    if (paths.length) return `${files} 的修改方案已准备好，文件还没改动。`;
    return '这次没有生成修改方案。';
  }
  const change = evidence.partial ? '已应用部分修改' : paths.length ? `已修改 ${files}` : '未记录到文件改动';
  if (version === 'stale') return `${change}，验证版本已过期，当前结果无法确认。`;
  if (evidence.failed) return `${change}，${check?.failed ? check.goal : '检查'}未通过。`;
  if (buildError) return `${change}，暂时无法读取检查结果。`;
  if (!check) return `${change}，没有检查记录。`;
  if (version === 'unknown') return `${change}，无法确认检查结果对应哪个版本。`;
  if (!evidence.passed) return `${change}，${check.label}。`;
  if (check.python?.checkKind === 'syntax' || !check.totals.tests) return `${change}，${check.description}。`;
  const { tests, skipped } = check.totals;
  return `${change}，${tests - skipped} 项测试通过${skipped ? `，${skipped} 项跳过` : ''}。`;
}

export function TaskOutcome({ turn, userId, projectId, runtimeTemplate, onBusy, rollbackBlocked, build, loading, onRetryBuild, buildError, currentRevision, onRepair, onQuiz, onPractice, teamTaskTitle, children, runAction, disabled }: Props) {
  const [copyState, setCopyState] = useState<{ report: string; failed: boolean }>();
  const [learning, setLearning] = useState<'quiz' | 'practice' | null>(null);
  const [practiceCopied, setPracticeCopied] = useState(false);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const answerProps = (index: number) => ({
    value: answers[index],
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
      const text = event.currentTarget.value;
      setAnswers(previous => previous.map((answer, i) => i === index ? text : answer));
    },
  });
  const evidence = getTaskEvidence(turn, build, currentRevision);
  const toolSteps = children == null ? evidence.tools : [];
  const Icon = evidence.passed ? CheckCircle2 : evidence.failed ? XCircle : Activity;
  const report = ['Manao 任务成果单', teamTaskTitle && `团队任务：${bounded(teamTaskTitle, 100)}`, evidence.summary].filter(Boolean).join('\n');
  const copied = copyState?.report === report && !copyState.failed;
  const copyFailed = copyState?.report === report && copyState.failed;
  const taskGoal = bounded(turn.prompt, 240);
  const practicePrompt = [
    `练习目标：围绕“${taskGoal}”完成一次小范围复盘和改进。`,
    `本次结果：${evidence.changes}${evidence.paths.length ? `，涉及 ${evidence.paths.join('、')}` : ''}。`,
    `当前验证记录：${evidence.verification}${evidence.details ? `；${evidence.details}` : ''}。`,
    '请先说明要检查的文件和原因，再提出一个可验证的小改进，写出测试步骤和预期结果。不要假设当前验证已经覆盖未展示的功能。',
  ].join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopyState({ report, failed: false });
    } catch {
      // Clipboard access needs a secure context. Keep the same text selectable on HTTP.
      setCopyState({ report, failed: true });
    }
  };
  const copyPractice = async () => {
    try {
      await navigator.clipboard.writeText(practicePrompt);
      setPracticeCopied(true);
    } catch {
      setPracticeCopied(false);
    }
  };
  const needsBuild = !evidence.applicationState;
  const pending = needsBuild && loading;
  const busy = disabled || pending || evidence.active;
  const unavailable = needsBuild && !pending && !!buildError;
  const plainSummary = resultSentence(evidence, pending, unavailable);
  return <section className={`studio-outcome${evidence.passed ? ' is-pass' : evidence.failed ? ' is-fail' : ''}`} aria-label="任务成果">
    <header className="studio-outcome-head">
      <span className="studio-outcome-icon"><Icon size={17} /></span>
      <strong className="studio-outcome-plain" aria-live="polite">{plainSummary}</strong>
      {teamTaskTitle && <small className="studio-outcome-team-title">{teamTaskTitle}</small>}
      {unavailable && onRetryBuild && <button type="button" onClick={onRetryBuild}>重试读取</button>}
    </header>
    <details className="studio-outcome-details">
      <summary><ChevronRight size={14} />查看详情</summary>
      {children}
      <div className="studio-outcome-detail-section">
        <strong><FileCode2 size={13} />修改记录</strong>
        <p>{evidence.changes} · 起始版本 {turn.expectedRevision}{evidence.revision && evidence.revision !== turn.expectedRevision ? ` → ${evidence.revision}` : ''}</p>
        <p>{evidence.verification}{evidence.details && ` · ${evidence.details}`}</p>
        {evidence.paths.length > 0 && <ul>{evidence.paths.slice(0, 12).map(path => <li key={path}><code>{path}</code></li>)}</ul>}
        {evidence.paths.length > 12 && <p>另有 {evidence.paths.length - 12} 个文件</p>}
        <button className="studio-outcome-copy" type="button" disabled={pending} onClick={copy} aria-label="复制成果单">
          <ClipboardCopy size={14} /><span aria-live="polite">{copied ? '已复制' : '复制成果单'}</span>
        </button>
        {copyFailed && <label className="studio-outcome-copy-state" role="status">复制失败，请手动复制下方文本
          <textarea className="studio-outcome-report" value={report} readOnly onFocus={event => event.currentTarget.select()} aria-label="成果单文本" />
        </label>}
        <TaskReplayExport projectId={projectId} turn={turn} runtimeTemplate={runtimeTemplate} build={build} />
      </div>
      {toolSteps.length > 0 && <div className="studio-outcome-detail-section">
        <strong><Activity size={13} />处理步骤</strong>
        <ol>{toolSteps.slice(0, 12).map(step => <li key={step.id}>
          {step.completed ? <Check size={13} /> : <LoaderCircle size={13} className="studio-outcome-step-pending" />}
          <span>{toolLabel(step.name)}</span><small>{step.completed ? '已完成' : '进行中'}</small>
        </li>)}</ol>
        {toolSteps.length > 12 && <p>另有 {toolSteps.length - 12} 个步骤</p>}
      </div>}
      <TurnRollback userId={userId} projectId={projectId} turn={turn} currentRevision={currentRevision} disabled={disabled || !!rollbackBlocked} onBusy={onBusy} />
    </details>
    <div className="studio-outcome-actions">
      {runAction}
      {evidence.failed && <button type="button" disabled={busy} onClick={onRepair}><RotateCcw size={14} />继续修复</button>}
      <button type="button" aria-expanded={learning === 'quiz'} disabled={busy} onClick={() => { setLearning(mode => mode === 'quiz' ? null : 'quiz'); onQuiz?.(); }}><BookOpenCheck size={14} />理解自测</button>
      <button type="button" aria-expanded={learning === 'practice'} disabled={busy} onClick={() => { setLearning(mode => mode === 'practice' ? null : 'practice'); setPracticeCopied(false); onPractice?.(); }}><FlaskConical size={14} />针对练习</button>
    </div>
    {learning === 'quiz' && <section className="studio-outcome-learning" aria-label="理解自测">
      <strong>用本次真实结果检查理解</strong>
      <label>1. 用自己的话说明任务目标<textarea {...answerProps(0)} maxLength={1000} placeholder={taskGoal} /></label>
      <label>2. 结合涉及文件，说明改动和目标的关系<textarea {...answerProps(1)} maxLength={1000} placeholder={evidence.paths.join('、') || evidence.changes} /></label>
      <label>3. 解释验证结论，并指出还未覆盖的部分<textarea {...answerProps(2)} maxLength={1000} placeholder={evidence.verification} /></label>
      <p>核对依据来自当前任务和验证记录。它不代表额外的测试已经运行。</p>
    </section>}
    {learning === 'practice' && <section className="studio-outcome-learning" aria-label="针对练习">
      <strong>基于本次任务的练习要求</strong>
      <p>先检查所列文件和验证范围，再自行设计一个小改进。提交练习前应写清测试方式与预期结果。</p>
      <button type="button" onClick={() => { void copyPractice(); }}><ClipboardCopy size={13} /><span aria-live="polite">{practiceCopied ? '已复制' : '复制练习要求'}</span></button>
      {!practiceCopied && <textarea aria-label="练习要求文本" value={practicePrompt} readOnly onFocus={event => event.currentTarget.select()} />}
    </section>}
  </section>;
}
