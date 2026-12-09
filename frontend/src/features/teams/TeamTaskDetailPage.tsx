import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, LockKeyhole } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { updateTeamTask } from '@/api/teamApi';
import { authSession } from '@/app/appRuntime';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { LoadingState } from '@/components/feedback/LoadingState';
import { AppChrome } from '@/components/shell/AppChrome';
import { Button, buttonVariants } from '@/components/ui/button';
import { dependencyStateLabels, runStateLabel } from '@/components/ui/labPresentation';
import { RUNTIME_TEMPLATE_META, type ProjectSummary } from '@/contracts/project';
import type { TeamTaskDetail } from '@/contracts/team';
import { CreateProjectForm } from '@/features/projects/CreateProjectForm';
import { TeamMaterials } from './TeamMaterials';
import { TeamTaskForm } from './TeamTaskForm';
import { refreshTeamProjectLists, teamKeys, useTeam, useTeamTask, useTeamTaskBoard } from './teamQueries';
import { teamErrorMessage, teamPanel } from './teamPresentation';

const PROJECT_STATES: Record<string, string> = {
  NOT_CREATED: '未创建', CREATING: '创建中', READY: '已就绪', FAILED: '创建失败', DELETING: '清理中',
};

export function TeamTaskDetailPage() {
  const { teamId = '', taskId = '' } = useParams();
  const team = useTeam(teamId);
  const active = team.isSuccess && team.data.team.state === 'ACTIVE';
  const task = useTeamTask(teamId, taskId, active);
  const ready = active && task.isSuccess;

  return (
    <AppChrome title={ready ? task.data.task.title : '任务详情'}>
      <Link className="inline-flex w-fit items-center gap-2 text-sm font-medium hover:underline" to={`/teams/${teamId}`}>
        <ArrowLeft size={16} aria-hidden />返回团队
      </Link>
      {(team.isPending || (active && task.isPending)) && <LoadingState label="正在加载团队任务" />}
      {team.isError && <InlineAlert>{teamErrorMessage(team.error, '暂时无法加载团队。')}</InlineAlert>}
      {team.isSuccess && !active && <InlineAlert>团队正在解散，团队任务已关闭。</InlineAlert>}
      {active && task.isError && <InlineAlert>{teamErrorMessage(task.error, '暂时无法加载任务。')}</InlineAlert>}
      {ready && <TaskContent key={taskId} detail={task.data} captain={team.data.team.role === 'CAPTAIN'} />}
    </AppChrome>
  );
}

function TaskContent({ detail, captain }: { detail: TeamTaskDetail; captain: boolean }) {
  const { task, materials, myProject } = detail;
  const teamId = task.teamId;
  const taskId = task.id;
  const client = useQueryClient();
  const session = authSession.getSnapshot();
  const [editing, setEditing] = useState(false);
  const board = useTeamTaskBoard(teamId, taskId, captain);
  const edit = useMutation({
    mutationFn: (request: { title: string; description: string }) => updateTeamTask(teamId, taskId, request),
    retry: false,
    onSuccess: () => {
      setEditing(false);
      void client.invalidateQueries({ queryKey: teamKeys.tasks(teamId) });
      void refreshTeamProjectLists(client);
    },
  });

  function handleProjectCreated(project: ProjectSummary) {
    if (session !== authSession.getSnapshot()) return;
    client.setQueryData<TeamTaskDetail>(teamKeys.task(teamId, taskId), (current) => current && ({
      ...current,
      myProject: { id: project.id, name: project.name, state: project.state },
    }));
    void client.invalidateQueries({ queryKey: teamKeys.tasks(teamId) });
    void refreshTeamProjectLists(client);
  }

  return (
    <>
      <section aria-labelledby="task-description-title" className={teamPanel}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="task-description-title" className="text-base font-semibold">任务要求</h2>
          {captain && <Button variant="outline" onClick={() => { edit.reset(); setEditing(true); }}>编辑任务</Button>}
        </div>
        <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-sm font-medium">
          <LockKeyhole size={15} aria-hidden />锁定模板 · {RUNTIME_TEMPLATE_META[task.templateId].label}
        </p>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{task.description}</p>
      </section>
      <section aria-labelledby="task-materials-title" className={teamPanel}>
        <h2 id="task-materials-title" className="mb-4 text-base font-semibold">关联资料</h2>
        <TeamMaterials teamId={teamId} materials={materials} canManage={captain} taskId={taskId} />
      </section>
      <section aria-labelledby="task-project-title" className={teamPanel}>
        <h2 id="task-project-title" className="mb-4 text-base font-semibold">
          {myProject ? '我的团队项目' : '创建我的团队项目'}
        </h2>
        {myProject ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="break-words font-medium">{myProject.name}</p>
              <p className="mt-1 text-sm text-muted-foreground">{PROJECT_STATES[myProject.state]}</p>
            </div>
            <Link to={`/projects/${myProject.id}`} className={buttonVariants({ variant: 'outline' })}>
              打开我的团队项目<ArrowRight />
            </Link>
          </div>
        ) : (
          <CreateProjectForm locked={false} limitReached={false} lockedTemplateId={task.templateId}
            teamTaskContext={{ teamId, taskId, taskTitle: task.title }} onCreated={handleProjectCreated} />
        )}
      </section>
      {captain && (
        <section aria-labelledby="task-board-title" className={teamPanel}>
          <h2 id="task-board-title" className="mb-4 text-base font-semibold">成员运行情况看板</h2>
          {board.isPending && <LoadingState label="正在加载成员运行情况" />}
          {board.isError && <InlineAlert>{teamErrorMessage(board.error, '暂时无法加载成员运行情况。')}</InlineAlert>}
          {board.isSuccess && (
            board.data.length === 0 ? <p className="text-sm text-muted-foreground">暂无成员状态。</p> : (
              <ul className="divide-y divide-border">
                {board.data.map(({ member, state, project, latestRun }) => (
                  <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">
                        {member.username} <span className="text-muted-foreground">· {member.role === 'CAPTAIN' ? '队长' : '队员'}</span>
                      </p>
                      <p className="mt-1 break-words text-sm text-muted-foreground">
                        {project && `${project.name} · `}{PROJECT_STATES[state] ?? state}
                        {latestRun && ` · 最近运行 ${runStateLabel(latestRun.state)}`}
                      </p>
                      {project?.dependencies && (project.runtime?.mysql || project.runtime?.redis) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {project.runtime.mysql && `MySQL ${dependencyStateLabels[project.dependencies.mysql]}`}
                          {project.runtime.mysql && project.runtime.redis && ' · '}
                          {project.runtime.redis && `Redis ${dependencyStateLabels[project.dependencies.redis]}`}
                        </p>
                      )}
                      {project?.endpoints?.map((endpoint) => (
                        <p key={endpoint.name} className="mt-1 break-all text-xs text-muted-foreground">
                          {endpoint.url ?? `公开端口 ${endpoint.publicPort}`}
                        </p>
                      ))}
                    </div>
                    {project && (
                      <Link to={`/teams/${teamId}/tasks/${taskId}/projects/${project.id}/status`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        aria-label={`查看 ${member.username} 的运行情况`}>
                        查看运行情况<ArrowRight />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )
          )}
        </section>
      )}
      {editing && (
        <TeamTaskForm task={task} pending={edit.isPending}
          error={edit.isError ? teamErrorMessage(edit.error, '保存任务失败，请重试。') : null}
          onClose={() => setEditing(false)} onSubmit={({ title, description }) => edit.mutate({ title, description })} />
      )}
    </>
  );
}
