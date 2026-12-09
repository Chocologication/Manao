import { useState, type FormEvent } from 'react';
import { ApiRequestError } from '../../api/ApiRequestError';
import {
  RUNTIME_TEMPLATE_META,
  type CreateProjectRequest,
  type ProjectPublicPort,
  type ProjectSummary,
  type RuntimeTemplateId,
} from '../../contracts/project';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { useCheckProjectCreation, useCreateProject } from './projectQueries';
import { authSession } from '../../app/appRuntime';
import { ArrowLeft, ArrowRight, Check, Code2, Server, Settings2 } from 'lucide-react';

const NAME_MAX = 64;
const MAX_PUBLIC_PORTS = 3;
const TEMPLATES = Object.entries(RUNTIME_TEMPLATE_META).map(
  ([value, meta]) => ({ value: value as RuntimeTemplateId, label: meta.label }),
);

type PortRow = { targetPort: string; publicPort: string };

/** A fresh row starts from the template's primary port with a blank public port. */
function newRow(template: RuntimeTemplateId): PortRow {
  return { targetPort: String(RUNTIME_TEMPLATE_META[template].defaultTargetPort), publicPort: '' };
}

function isPort(value: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(value)) {
    return false;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max;
}

/**
 * Parses the rows exactly as entered. An empty public port is invalid instead of
 * substituted, so the request keeps the original values or the submission is blocked.
 */
function parsePortRows(rows: readonly PortRow[]): ProjectPublicPort[] | null {
  const seenPublicPorts = new Set<number>();
  const ports: ProjectPublicPort[] = [];
  for (const [index, row] of rows.entries()) {
    if (!isPort(row.targetPort, 1, 65535) || !isPort(row.publicPort, 30000, 31000)) {
      return null;
    }
    const publicPort = Number(row.publicPort);
    if (seenPublicPorts.has(publicPort)) {
      return null;
    }
    seenPublicPorts.add(publicPort);
    ports.push({ name: `port-${index + 1}`, targetPort: Number(row.targetPort), publicPort });
  }
  return ports;
}

/**
 * RFC 4122 v4 creation key. crypto.randomUUID only exists in secure contexts
 * (HTTPS or localhost), and the accepted deployment serves plain HTTP on a public
 * IP, so generation falls back to crypto.getRandomValues - which insecure origins
 * provide too - instead of throwing before the request is ever sent.
 */
function newCreationKey(): string {
  const cryptoRef = globalThis.crypto;
  if (typeof cryptoRef?.randomUUID === 'function') {
    return cryptoRef.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof cryptoRef?.getRandomValues === 'function') {
    cryptoRef.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function describeSubmitted(request: CreateProjectRequest): string {
  const parts: string[] = [];
  if (request.templateId !== undefined) {
    parts.push(request.templateId);
  }
  if (request.mysql === true) {
    parts.push('MySQL');
  }
  if (request.redis === true) {
    parts.push('Redis');
  }
  for (const port of request.publicPorts ?? []) {
    parts.push(`port ${port.targetPort} → public ${port.publicPort}`);
  }
  return `Created ${request.name} · ${parts.join(' · ')}`;
}

function isNetworkError(error: unknown): boolean {
  return error instanceof Error && /network request failed/i.test(error.message);
}

export type TeamTaskCreateContext = { teamId: string; taskId: string; taskTitle: string };

export function CreateProjectForm({
  locked,
  limitReached,
  guided = false,
  lockedTemplateId,
  teamTaskContext,
  onCreated,
}: {
  locked: boolean;
  limitReached: boolean;
  guided?: boolean;
  lockedTemplateId?: RuntimeTemplateId;
  teamTaskContext?: TeamTaskCreateContext;
  onCreated?: (project: ProjectSummary) => void;
}) {
  const [step, setStep] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const useSteps = guided && !advanced && !lockedTemplateId;
  const [name, setName] = useState('');
  const [selectedTemplate, setTemplate] = useState<RuntimeTemplateId>('java-console');
  const template = lockedTemplateId ?? selectedTemplate;
  const [mysql, setMysql] = useState(false);
  const [redis, setRedis] = useState(false);
  const [publicAccess, setPublicAccess] = useState(false);
  const [portRows, setPortRows] = useState<PortRow[]>(() => [newRow(template)]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // The key of the last unresolved attempt; a lost response keeps it so an explicit
  // retry continues the same creation instead of silently starting a new one.
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const create = useCreateProject(teamTaskContext);
  const check = useCheckProjectCreation();

  const trimmed = name.trim();
  const nameValid = trimmed.length >= 1 && trimmed.length <= NAME_MAX;
  const webTemplate = RUNTIME_TEMPLATE_META[template].web;
  const portsActive = webTemplate && publicAccess;
  const parsedPorts = portsActive ? parsePortRows(portRows) : [];
  const submitDisabled =
    locked ||
    limitReached ||
    !nameValid ||
    create.isPending ||
    check.isPending ||
    (portsActive && parsedPorts === null);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitDisabled || parsedPorts === null) {
      return;
    }
    const creationKey = pendingKey ?? newCreationKey();
    // The key is fixed before sending so a lost response keeps querying the same creation.
    setPendingKey(creationKey);
    // Dependency selections exist only with the web templates: a switch back to a console
    // template masks the hidden flags instead of submitting configuration nobody sees.
    const request: CreateProjectRequest = {
      name: trimmed,
      creationKey,
      templateId: template,
      mysql: webTemplate && mysql,
      redis: webTemplate && redis,
      publicPorts: parsedPorts,
    };
    setError(null);
    setSuccess(null);
    const session = authSession.getSnapshot();
    try {
      const project = await create.mutateAsync(request);
      if (authSession.getSnapshot() !== session) return;
      setPendingKey(null);
      setAwaitingConfirmation(false);
      // The submitted original values stay visible in the result status; the inputs reset
      // so a second creation starts clean instead of resubmitting the same form.
      setName('');
      setSuccess(describeSubmitted(request));
      onCreated?.(project);
    } catch (reason) {
      if (reason instanceof ApiRequestError) {
        if (reason.body?.code === 'PROJECT_LIMIT_REACHED') {
          setError('Project limit reached');
          setPendingKey(null);
          setAwaitingConfirmation(false);
          return;
        }
        if (reason.body?.code === 'PUBLIC_ENDPOINT_UNCONFIRMED') {
          setError('Creation result is not confirmed. Check the creation status before retrying.');
          setAwaitingConfirmation(true);
          return;
        }
        if (reason.body?.code === 'PUBLIC_PORT_PREFLIGHT_UNAVAILABLE') {
          // Uncertain preflight: the port is neither occupied nor free and nothing was
          // created, so the inputs and the creation key stay valid for the retry.
          setError('Public port availability cannot be verified right now. Try again in a moment.');
          setAwaitingConfirmation(false);
          return;
        }
        setError(reason.body?.message ?? 'Unable to create project');
        setPendingKey(null);
        setAwaitingConfirmation(false);
        return;
      }
      if (isNetworkError(reason)) {
        setError('Network request failed');
        setAwaitingConfirmation(true);
        return;
      }
      setError('Unable to create project');
      setPendingKey(null);
      setAwaitingConfirmation(false);
    }
  }

  async function onCheckCreation(): Promise<void> {
    if (pendingKey === null || check.isPending) {
      return;
    }
    setError(null);
    setSuccess(null);
    const session = authSession.getSnapshot();
    try {
      const project = await check.mutateAsync(pendingKey);
      if (authSession.getSnapshot() !== session) return;
      setPendingKey(null);
      setAwaitingConfirmation(false);
      setName('');
      setSuccess(`Created ${project.name}`);
      onCreated?.(project);
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.body?.code === 'ENTRY_NOT_FOUND') {
        setError(
          'Creation is not confirmed yet. The same request can be submitted again with the same key.',
        );
        return;
      }
      setError(isNetworkError(reason) ? 'Network request failed' : 'Unable to check the creation status');
    }
  }

  function updateRow(index: number, update: Partial<PortRow>): void {
    setPortRows((rows) => rows.map((row, current) => (current === index ? { ...row, ...update } : row)));
  }

  function selectTemplate(next: RuntimeTemplateId): void {
    if (lockedTemplateId) return;
    setTemplate(next);
    // Each web template owns its primary-port default (8080 Java, 8000 Python); switching
    // clears the previous template's rows instead of carrying stale inputs over.
    setPortRows([newRow(next)]);
    clearFeedback();
  }

  function clearFeedback(): void {
    if (error) {
      setError(null);
    }
    if (success) {
      setSuccess(null);
    }
  }

  return (
    <div className="lab-create-form flex flex-col gap-2">
      {guided && !lockedTemplateId && <div className="lab-creation-mode"><nav className="lab-create-steps" aria-label="创建项目步骤">{['项目名称', '运行模板', '资源配置'].map((label, index) => <button key={label} type="button" disabled={index > step || create.isPending || check.isPending || advanced} aria-current={!advanced && index === step ? 'step' : undefined} onClick={() => setStep(index)}><span>{index < step ? <Check size={14} /> : index + 1}</span>{label}</button>)}</nav><Button size="sm" variant="ghost" disabled={create.isPending || check.isPending} onClick={() => setAdvanced(!advanced)}>{advanced ? '分步配置' : '所有配置'}</Button></div>}
      <form className="lab-create-fields flex flex-wrap items-end gap-4" onSubmit={(event) => { if (useSteps && step < 2) { event.preventDefault(); if (nameValid) setStep(step + 1); } else { void onSubmit(event); } }}>
        {(!useSteps || step === 0) && <>
        <div className="w-80 max-w-full">
          <label htmlFor="project-name" className="mb-1 block text-sm">
            项目名称
          </label>
          <Input
            id="project-name"
            name="project-name"
            aria-label="Project name"
            placeholder="例如：我的第一个 Python 实验"
            value={name}
            maxLength={NAME_MAX}
            disabled={locked || limitReached || create.isPending}
            onChange={(event) => {
              setName(event.target.value);
              clearFeedback();
            }}
          />
        </div>
        </>}
        {(!useSteps || step === 1) && <>
        <div className="w-56 max-w-full">
          <label htmlFor="project-template" className="mb-1 block text-sm">
            运行模板
          </label>
          <select
            id="project-template"
            aria-label="Template"
            className="h-9 w-full rounded-lg border border-input bg-background px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64 sm:h-8 sm:text-sm"
            value={template}
            disabled={Boolean(lockedTemplateId) || locked || limitReached || create.isPending}
            onChange={(event) => {
              selectTemplate(event.target.value as RuntimeTemplateId);
            }}
          >
            {TEMPLATES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
          {lockedTemplateId && <p className="mt-1 text-xs text-muted-foreground">由队长指定，不可修改</p>}
        </div>
        {guided && !lockedTemplateId && <div className="lab-template-options">{TEMPLATES.map((entry) => <button key={entry.value} type="button" aria-pressed={template === entry.value} onClick={() => selectTemplate(entry.value)} disabled={locked || limitReached || create.isPending}>{RUNTIME_TEMPLATE_META[entry.value].web ? <Server size={21} /> : <Code2 size={21} />}<strong>{entry.label}</strong><span>{RUNTIME_TEMPLATE_META[entry.value].web ? 'Web 服务' : '命令行程序'}</span></button>)}</div>}
        </>}
        {(!useSteps || step === 2) && <>
        {guided && <div className="lab-create-summary"><Settings2 size={17} /><strong>{trimmed}</strong><span>{RUNTIME_TEMPLATE_META[template].label}</span></div>}
        {webTemplate ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="project-public-access" className="flex items-center gap-2 text-sm">
              <input
                id="project-public-access"
                type="checkbox"
                checked={publicAccess}
                disabled={locked || limitReached || create.isPending}
                onChange={(event) => {
                  setPublicAccess(event.target.checked);
                  clearFeedback();
                }}
              />
              Public access
            </label>
            <label htmlFor="project-mysql" className="flex items-center gap-2 text-sm">
              <input
                id="project-mysql"
                type="checkbox"
                checked={mysql}
                disabled={locked || limitReached || create.isPending}
                onChange={(event) => {
                  setMysql(event.target.checked);
                  clearFeedback();
                }}
              />
              MySQL
            </label>
            <label htmlFor="project-redis" className="flex items-center gap-2 text-sm">
              <input
                id="project-redis"
                type="checkbox"
                checked={redis}
                disabled={locked || limitReached || create.isPending}
                onChange={(event) => {
                  setRedis(event.target.checked);
                  clearFeedback();
                }}
              />
              Redis
            </label>
          </div>
        ) : null}
        </>}
        <div className="lab-create-navigation">
        {useSteps && step > 0 && <Button variant="outline" disabled={create.isPending || check.isPending} onClick={() => setStep(step - 1)}><ArrowLeft />上一步</Button>}
        <Button type="submit" aria-label={useSteps && step < 2 ? '下一步' : 'Create project'} disabled={useSteps && step < 2 ? locked || limitReached || !nameValid || create.isPending || check.isPending : submitDisabled}>
          {useSteps && step < 2 ? <><ArrowRight />下一步</> : <><Check />{create.isPending ? '正在提交创建请求' : '创建项目'}</>}
        </Button>
        </div>
      </form>
      {portsActive && (!useSteps || step === 2) ? (
        <div className="flex flex-col gap-2">
          {portRows.map((row, index) => (
            <div key={index} className="flex flex-wrap items-end gap-2">
              <div className="w-40 max-w-full">
                <label htmlFor={`container-port-${index + 1}`} className="mb-1 block text-sm">
                  Container port {index + 1}
                </label>
                <Input
                  id={`container-port-${index + 1}`}
                  type="number"
                  value={row.targetPort}
                  min={1}
                  max={65535}
                  disabled={locked || limitReached || create.isPending}
                  onChange={(event) => {
                    updateRow(index, { targetPort: event.target.value });
                    clearFeedback();
                  }}
                />
              </div>
              <div className="w-40 max-w-full">
                <label htmlFor={`public-port-${index + 1}`} className="mb-1 block text-sm">
                  Public port {index + 1}
                </label>
                <Input
                  id={`public-port-${index + 1}`}
                  type="number"
                  value={row.publicPort}
                  placeholder="30000-31000"
                  min={30000}
                  max={31000}
                  disabled={locked || limitReached || create.isPending}
                  onChange={(event) => {
                    updateRow(index, { publicPort: event.target.value });
                    clearFeedback();
                  }}
                />
              </div>
            </div>
          ))}
          {portRows.length < MAX_PUBLIC_PORTS ? (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={locked || limitReached || create.isPending}
                onClick={() => {
                  setPortRows((rows) => [...rows, newRow(template)]);
                  clearFeedback();
                }}
              >
                Add port
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {limitReached ? (
        <p className="text-sm text-muted-foreground">Project limit reached</p>
      ) : (
        <p className="text-sm text-muted-foreground">1–64 characters. Display name only.</p>
      )}
      {success ? (
        <>
        <p role="status" aria-label="Create result" className="text-sm">
          {success}
        </p>
        {useSteps && <div><Button variant="outline" onClick={() => { setStep(0); setSuccess(null); }}>创建另一个项目</Button></div>}
        </>
      ) : null}
      {awaitingConfirmation && pendingKey !== null ? (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={check.isPending}
            onClick={() => void onCheckCreation()}
          >
            Check creation status
          </Button>
        </div>
      ) : null}
      {error ? <InlineAlert>{error}</InlineAlert> : null}
    </div>
  );
}
