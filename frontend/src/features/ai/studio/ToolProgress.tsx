import { redactSensitiveText } from './studioPrivacy';
import { useState } from 'react';
import { CheckCircle2, ChevronRight, LoaderCircle, Terminal, AlertCircle } from 'lucide-react';
import { getAgentToolCallResult } from '@/api/agentTaskApi';
import { type Turn, type Validation, isActive } from './types';
import { getToolSteps, getValidationEvidence, toolLabel, validationVersion, type ValidationScope } from './taskEvidence';

const goals: Record<string, string> = { test: '运行测试', compile: '编译项目', package: '打包项目', build: '构建项目', verify: '验证项目' };
type ResultScope = ValidationScope & { incomplete?: boolean; applicationState?: string | null };

export function ValidationResult({ title, data, scope }: { title: string; data: Validation; scope?: ResultScope }) {
  const { pass: succeeded, label: result, python, reports } = getValidationEvidence(data);
  // Tool history can outlive the files it tested. Keep the output, but qualify old results.
  const version = scope && validationVersion(data.sourceRevision, scope);
  const warning = version === 'stale' ? '验证版本已过期'
    : version === 'unknown' ? '验证版本缺失'
    : scope?.incomplete ? '应用回执不完整'
    : scope?.applicationState === 'VALIDATION_FAILED' ? '应用后验证未通过' : '';
  const pass = succeeded && !warning;
  const label = succeeded && warning ? warning : result;
  return <details className={`studio-validation ${pass ? 'is-pass' : 'is-fail'}`}>
    <summary>{pass ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}<strong>{title}</strong><span>{label}</span><ChevronRight size={13} /></summary>
    <div>
      <p>{data.goal && Object.hasOwn(goals, data.goal) ? goals[data.goal] : '项目检查'} · {data.cleanupConfirmed === true ? '临时执行资源已清理' : '临时执行资源是否清理尚未确认'}</p>
      {typeof data.sourceRevision === 'string' && <p>源码版本：{data.sourceRevision}</p>}
      {python && <>
        {python.checkKind === 'syntax' ? <p>已检查文件：{python.filesChecked ?? '未知'}</p> : <>
          {python.testSummary && <p>测试：{python.testSummary.tests} · 失败：{python.testSummary.failures} · 错误：{python.testSummary.errors} · 跳过：{python.testSummary.skipped}</p>}
          <p>测试报告：{python.testSummary?.reportComplete ? '完整' : '未取得完整报告'}</p>
        </>}
        {python.errors.map((error, index) => <p key={index}>{error.path ? `${error.path}: ` : ''}{error.message}</p>)}
      </>}
      {reports.map((report, index) => <p key={index}>{report.testClass}：{report.tests} 项，失败 {report.failures + report.errors}，跳过 {report.skipped}</p>)}
      {!!data.error && <p>工具返回错误，请查看执行详情。</p>}
      <pre>{typeof data.output === 'string' && redactSensitiveText(data.output) || '没有输出记录。'}</pre>
    </div>
  </details>;
}
function TaskTool({ projectId, taskId, name, id, completed, proposal, scope }: { scope: ValidationScope; projectId: string; taskId: string; name: string; id: string; completed: boolean; proposal: boolean }) {
  const [data, setData] = useState<Validation | null>(null), [error, setError] = useState(false), [pending, setPending] = useState(false);
  return <details className="studio-tool" onToggle={event => { if (event.currentTarget.open && completed && !data && !pending) { setPending(true); void getAgentToolCallResult(projectId, taskId, id).then(result => { setData(result.data as Validation); setError(false); }).catch(() => setError(true)).finally(() => setPending(false)); } }}><summary>{completed ? <CheckCircle2 size={13} /> : <LoaderCircle size={13} className="studio-spin" />}<span>{toolLabel(name)}</span><small>{completed ? '已完成' : '进行中'}</small></summary><div>{pending ? '读取结果…' : error ? <button onClick={() => { setError(false); setPending(true); void getAgentToolCallResult(projectId, taskId, id).then(result => setData(result.data as Validation)).catch(() => setError(true)).finally(() => setPending(false)); }}>结果暂不可用，重试</button> : data ? name === 'build' ? <ValidationResult title={proposal ? '应用前验证' : '任务结果验证'} data={data} scope={scope} /> : <pre>{redactSensitiveText(JSON.stringify(data, null, 2))}</pre> : '结果将在执行完成后提供。'}</div></details>;
}
export function ToolProgress({ projectId, turn, scope }: { projectId: string; turn: Turn; scope: ValidationScope }) {
  const tools = getToolSteps(turn);
  if (!tools.length) return null;
  const active = isActive(turn); const done = tools.filter(t => t.completed).length;
  return <details className="studio-progress"><summary>{active ? <LoaderCircle size={14} className="studio-spin" /> : <Terminal size={14} />}<span>{active ? `${toolLabel(tools.at(-1)!.name)}…` : '执行过程'}</span><small>{done}/{tools.length} 步</small><ChevronRight size={14} /></summary><div>{tools.map(tool => turn.mode === 'TASK' ? <TaskTool scope={scope} key={tool.id} projectId={projectId} taskId={turn.id} {...tool} proposal={turn.applyPolicy === 'REVIEW'} /> : <details className="studio-tool" key={tool.id}><summary><CheckCircle2 size={13} />{toolLabel(tool.name)}<small>{tool.completed ? '已完成' : '进行中'}</small></summary><pre>{redactSensitiveText(turn.tools.find(t => t.id === tool.id)?.result ?? '读取中…')}</pre></details>)}</div></details>;
}
