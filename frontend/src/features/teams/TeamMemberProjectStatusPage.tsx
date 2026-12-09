import { useCallback, useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ApiRequestError } from '@/api/ApiRequestError';
import {
  createTeamProjectLogTicket,
  getCaptainActiveRun,
  getCaptainMemberProject,
  getCaptainMemberRun,
  listCaptainMemberRuns,
} from '@/api/teamApi';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { LoadingState } from '@/components/feedback/LoadingState';
import { RunHistory } from '@/components/runs/RunHistory';
import { RunLogView } from '@/components/runs/RunLogView';
import { AppChrome } from '@/components/shell/AppChrome';
import { Button } from '@/components/ui/button';
import { dependencyStateLabels, formatLabDate, runStateLabels } from '@/components/ui/labPresentation';
import type { ProjectSummary } from '@/contracts/project';
import { type RunId, type RunSummary } from '@/contracts/run';
import type { TeamMemberProjectView } from '@/contracts/team';
import { useAuth } from '@/features/auth/AuthProvider';
import { RunLogStore } from '@/features/logs/RunLogStore';
import { RunLogTransport } from '@/features/logs/RunLogTransport';
import { ACTIVE_RUN_POLL_MS, flattenRunHistoryPages, retryRunQuery } from '@/features/runs/runQueries';

type MemberProjectScope = {
  teamId: string;
  taskId: string;
  projectId: string;
  captainId: string;
};

const projectStateLabels: Record<ProjectSummary['state'], string> = {
  CREATING: '正在准备',
  READY: '已就绪',
  FAILED: '项目异常',
  DELETING: '正在删除',
};

function projectStatusKey({ teamId, taskId, projectId, captainId }: MemberProjectScope) {
  return ['teams', teamId, 'member-project-status', taskId, projectId, captainId] as const;
}

function BackToTask({ teamId, taskId }: Pick<MemberProjectScope, 'teamId' | 'taskId'>) {
  const taskUrl = `/teams/${encodeURIComponent(teamId)}/tasks/${encodeURIComponent(taskId)}`;
  return (
    <div className="lab-overview-actions">
      <Button variant="outline" render={<Link to={taskUrl} />}>返回任务</Button>
    </div>
  );
}

function ProjectStatus({ member, project }: TeamMemberProjectView) {
  return (
    <>
      <dl className="lab-overview-summary">
        <div><dt>项目成员</dt><dd><strong>{member.username}</strong></dd></div>
        <div><dt>项目状态</dt><dd><strong>{projectStateLabels[project.state]}</strong></dd></div>
        <div><dt>创建时间</dt><dd>{formatLabDate(project.createdAt)}</dd></div>
      </dl>
      <div className="lab-overview-columns">
        <section className="lab-overview-section">
          <div className="lab-section-heading"><h2>依赖状态</h2></div>
          {project.dependencies ? (
            <dl className="lab-overview-runtime">
              <dt>MySQL</dt><dd>{dependencyStateLabels[project.dependencies.mysql]}</dd>
              <dt>Redis</dt><dd>{dependencyStateLabels[project.dependencies.redis]}</dd>
            </dl>
          ) : <p className="text-sm text-muted-foreground">依赖状态未提供</p>}
        </section>
        <section className="lab-overview-section">
          <div className="lab-section-heading"><h2>应用访问地址</h2></div>
          {project.endpoints?.length ? (
            <ul>
              {project.endpoints.map((endpoint) => (
                <li key={endpoint.name} className="lab-overview-endpoint">
                  <span>{endpoint.name} · {endpoint.targetPort} → {endpoint.publicPort}</span>
                  {endpoint.url && /^https?:\/\//i.test(endpoint.url) ? (
                    <a href={endpoint.url} target="_blank" rel="noreferrer" className="break-all">{endpoint.url}</a>
                  ) : <span>访问地址待确认</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {project.endpointState === 'UNKNOWN' ? '访问地址待确认' : '暂无公开访问地址'}
            </p>
          )}
        </section>
      </div>
    </>
  );
}

function RunDetails({ run }: { run: RunSummary }) {
  return (
    <dl className="lab-overview-runtime mx-3 break-all">
      <dt>状态</dt><dd>{runStateLabels[run.state]}</dd>
      <dt>运行 ID</dt><dd><code>{run.id}</code></dd>
      <dt>创建时间</dt><dd>{formatLabDate(run.createdAt)}</dd>
      <dt>开始时间</dt><dd>{run.startedAt ? formatLabDate(run.startedAt) : '—'}</dd>
      <dt>结束时间</dt><dd>{run.finishedAt ? formatLabDate(run.finishedAt) : '—'}</dd>
      <dt>退出码</dt><dd>{run.exitCode ?? '—'}</dd>
      {run.terminationReason === 'TEAM_DISBANDED' && <><dt>结束原因</dt><dd>团队已解散</dd></>}
      <dt>执行命令</dt><dd><code>{run.policy.command}</code></dd>
    </dl>
  );
}

function MemberRunLog({
  scope, runId, onAccessDenied,
}: {
  scope: MemberProjectScope;
  runId: RunId;
  onAccessDenied: () => void;
}) {
  const { teamId, taskId, projectId, captainId } = scope;
  const queryClient = useQueryClient();
  const [store, setStore] = useState<RunLogStore | null>(null);

  useEffect(() => {
    const scopedKey = projectStatusKey({ teamId, taskId, projectId, captainId });
    const log = new RunLogStore({ projectId, runId });
    const transport = new RunLogTransport({
      projectId,
      runId,
      store: log,
      createTicket: (_, watchedRunId, signal) =>
        createTeamProjectLogTicket(teamId, taskId, projectId, watchedRunId, signal),
      onAccessDenied,
      onRunState: (run) => {
        queryClient.setQueryData([...scopedKey, 'detail', run.id], run);
        void queryClient.invalidateQueries({ queryKey: [...scopedKey, 'active'] });
        void queryClient.invalidateQueries({ queryKey: [...scopedKey, 'history'] });
      },
    });
    setStore(log);
    transport.connect();
    return () => {
      transport.dispose();
      log.dispose();
    };
  }, [teamId, taskId, projectId, captainId, runId, queryClient, onAccessDenied]);

  return <RunLogView store={store} />;
}

function ProjectStatusMonitor({
  scope, onAccessDenied,
}: {
  scope: MemberProjectScope;
  onAccessDenied: () => void;
}) {
  const { teamId, taskId, projectId } = scope;
  const key = projectStatusKey(scope);
  const [selection, setSelection] = useState<RunId | null>(null);

  async function read<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (!signal.aborted && error instanceof ApiRequestError && [401, 403, 404].includes(error.status)) {
        onAccessDenied();
      }
      throw error;
    }
  }

  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => read(signal, () => getCaptainMemberProject(teamId, taskId, projectId, signal)),
    gcTime: 0,
    refetchOnMount: 'always',
    refetchInterval: ACTIVE_RUN_POLL_MS,
    retry: retryRunQuery,
  });
  const view = query.isFetchedAfterMount ? query.data : undefined;
  const history = useInfiniteQuery({
    queryKey: [...key, 'history'],
    queryFn: ({ pageParam, signal }) => read(signal, () => listCaptainMemberRuns(teamId, taskId, projectId, pageParam, signal)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: view !== undefined,
    gcTime: 0,
    retry: retryRunQuery,
  });
  const active = useQuery({
    queryKey: [...key, 'active'],
    queryFn: ({ signal }) => read(signal, () => getCaptainActiveRun(teamId, taskId, projectId, signal)),
    enabled: view !== undefined,
    gcTime: 0,
    refetchInterval: ACTIVE_RUN_POLL_MS,
    retry: retryRunQuery,
  });
  const runs = flattenRunHistoryPages(history.data?.pages ?? []);
  const activeRun = active.data?.run;
  const selectedRunId = selection ?? activeRun?.id ?? (active.isPending ? null : runs[0]?.id ?? null);
  const detail = useQuery({
    queryKey: [...key, 'detail', selectedRunId],
    queryFn: ({ signal }) => {
      if (selectedRunId === null) throw new Error('Run selection required');
      return read(signal, () => getCaptainMemberRun(teamId, taskId, projectId, selectedRunId, signal));
    },
    enabled: view !== undefined && selectedRunId !== null,
    gcTime: 0,
    retry: retryRunQuery,
  });

  return (
    <AppChrome title={view?.project.name ?? '队员项目状态'} readOnly>
      <BackToTask teamId={teamId} taskId={taskId} />
      {query.isError && (
        <div className="mb-4 flex items-center gap-3">
          <InlineAlert>无法读取成员项目状态</InlineAlert>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>重试</Button>
        </div>
      )}
      {!view && !query.isError && <LoadingState label="正在加载成员项目状态" />}
      {view && (
        <>
          <ProjectStatus {...view} />
          <section className="lab-overview-section">
            <div className="lab-section-heading">
              <h2>运行监控</h2>
              {!active.isError && activeRun && <span>当前运行 · {runStateLabels[activeRun.state]}</span>}
              {!active.isError && activeRun === null && <span>当前没有运行</span>}
            </div>
            {active.isError && <InlineAlert className="mb-3">无法读取当前运行状态</InlineAlert>}
            <div className="lab-run-body flex overflow-hidden rounded-md border">
              <RunHistory
                items={runs}
                selectedRunId={selectedRunId}
                isPending={history.isPending}
                isError={history.isError}
                hasNextPage={history.hasNextPage}
                isFetchingNextPage={history.isFetchingNextPage}
                onSelect={setSelection}
                onLoadMore={() => void history.fetchNextPage()}
                onRetry={() => void history.refetch()}
              />
              {selectedRunId !== null && (
                <section aria-labelledby="team-run-details" className="flex min-w-0 flex-1 flex-col">
                  <h3 id="team-run-details" className="p-3 text-sm font-medium">运行详情</h3>
                  {detail.isError ? (
                    <div className="flex items-center gap-3 p-3">
                      <InlineAlert>无法读取运行详情</InlineAlert>
                      <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>重试</Button>
                    </div>
                  ) : detail.data ? (
                    <>
                      <RunDetails run={detail.data} />
                      <div className="flex h-96 min-w-0 border-t">
                        <MemberRunLog key={selectedRunId} scope={scope} runId={selectedRunId} onAccessDenied={onAccessDenied} />
                      </div>
                    </>
                  ) : <LoadingState label="正在加载运行详情" />}
                </section>
              )}
            </div>
          </section>
        </>
      )}
    </AppChrome>
  );
}

function MemberProjectStatus({ scope }: { scope: MemberProjectScope }) {
  const [accessDenied, setAccessDenied] = useState(false);
  const onAccessDenied = useCallback(() => setAccessDenied(true), []);
  if (accessDenied) {
    return (
      <AppChrome title="队员项目状态" readOnly>
        <BackToTask teamId={scope.teamId} taskId={scope.taskId} />
        <InlineAlert>无法访问此成员项目</InlineAlert>
      </AppChrome>
    );
  }
  return <ProjectStatusMonitor scope={scope} onAccessDenied={onAccessDenied} />;
}

export function TeamMemberProjectStatusPage() {
  const { teamId, taskId, projectId } = useParams();
  const { snapshot } = useAuth();
  if (!teamId || !taskId || !projectId || snapshot.status !== 'authenticated') return null;

  const scope = { teamId, taskId, projectId, captainId: snapshot.user.id };
  return <MemberProjectStatus key={JSON.stringify(projectStatusKey(scope))} scope={scope} />;
}
