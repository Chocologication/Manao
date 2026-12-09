import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Plus, UserPlus } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  cancelTeamInvitation, createTeamTask, disbandTeam, inviteTeamMember, leaveTeam,
  removeTeamMember, updateTeam,
} from '@/api/teamApi';
import { authSession } from '@/app/appRuntime';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { LoadingState } from '@/components/feedback/LoadingState';
import { AppChrome } from '@/components/shell/AppChrome';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RUNTIME_TEMPLATE_META } from '@/contracts/project';
import type { CreateTeamTaskRequest, TeamDetail, TeamMemberView } from '@/contracts/team';
import { TeamDialog } from './TeamDialog';
import { TeamFormFields } from './TeamFormFields';
import { TeamMaterials } from './TeamMaterials';
import { TeamTaskForm } from './TeamTaskForm';
import {
  isTeamNotFound, refreshTeamProjectLists, teamKeys, useTeam, useTeamInvitations, useTeamMaterials, useTeamTasks,
} from './teamQueries';
import { teamErrorMessage, teamField, teamPanel } from './teamPresentation';

export function TeamDetailPage() {
  const { teamId = '' } = useParams();
  const client = useQueryClient();
  const navigate = useNavigate();
  const detail = useTeam(teamId);
  const disbanding = detail.data?.team.state === 'DISBANDING';
  const gone = disbanding && isTeamNotFound(detail.error);

  useEffect(() => {
    if (!gone) return;
    void client.invalidateQueries({ queryKey: teamKeys.list });
    void refreshTeamProjectLists(client);
    void navigate('/teams', { replace: true });
  }, [client, gone, navigate]);

  return (
    <AppChrome title={detail.data && (!detail.isError || disbanding) ? detail.data.team.name : '团队详情'}>
      <Link className="inline-flex w-fit items-center gap-2 text-sm font-medium hover:underline" to="/teams">
        <ArrowLeft size={16} aria-hidden />返回我的团队
      </Link>
      {detail.isPending && <LoadingState label="正在加载团队详情" />}
      {detail.isError && !gone && (
        <InlineAlert>{teamErrorMessage(detail.error, disbanding ? '暂时无法更新清理进度，正在重试。' : '暂时无法加载团队。')}</InlineAlert>
      )}
      {disbanding && !gone && (
        <section className={teamPanel} aria-labelledby="disband-progress-title">
          <h2 id="disband-progress-title" className="mb-3 font-semibold">正在解散团队</h2>
          <progress className="h-2 w-full accent-primary" aria-label="团队解散进度" />
          {detail.data?.disbandProgress && (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              剩余项目 {detail.data.disbandProgress.remainingProjects} · 剩余资料 {detail.data.disbandProgress.remainingMaterials}
            </p>
          )}
        </section>
      )}
      {detail.isSuccess && !disbanding && <ActiveTeam key={teamId} detail={detail.data} />}
    </AppChrome>
  );
}

function ActiveTeam({ detail }: { detail: TeamDetail }) {
  const { team, members } = detail;
  const teamId = team.id;
  const captain = team.role === 'CAPTAIN';
  const client = useQueryClient();
  const navigate = useNavigate();
  const tasks = useTeamTasks(teamId, true);
  const materials = useTeamMaterials(teamId, true);
  const invitations = useTeamInvitations(teamId, captain);
  const [taskOpen, setTaskOpen] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description ?? '');
  const [disbandOpen, setDisbandOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [removal, setRemoval] = useState<TeamMemberView | 'self' | null>(null);
  const detailFilter = { queryKey: teamKeys.detail(teamId), exact: true };

  const invite = useMutation({
    mutationFn: (value: string) => inviteTeamMember(teamId, value),
    retry: false,
    onSuccess: async () => {
      setIdentifier('');
      await Promise.all([
        client.invalidateQueries({ queryKey: teamKeys.invitations(teamId) }),
        client.invalidateQueries(detailFilter),
      ]);
    },
  });
  const cancelInvite = useMutation({
    mutationFn: (id: string) => cancelTeamInvitation(teamId, id),
    retry: false,
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: teamKeys.invitations(teamId) }),
      client.invalidateQueries(detailFilter),
    ]),
  });
  const publish = useMutation({
    mutationFn: (request: CreateTeamTaskRequest) => createTeamTask(teamId, request),
    retry: false,
    onSuccess: async () => {
      setTaskOpen(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: teamKeys.tasks(teamId) }),
        client.invalidateQueries(detailFilter),
        client.invalidateQueries({ queryKey: teamKeys.list }),
      ]);
    },
  });
  const edit = useMutation({
    mutationFn: (request: { name: string; description: string }) => updateTeam(teamId, request),
    retry: false,
    onSuccess: async () => {
      setEditOpen(false);
      await Promise.all([
        client.invalidateQueries(detailFilter),
        client.invalidateQueries({ queryKey: teamKeys.list }),
        refreshTeamProjectLists(client),
      ]);
    },
  });
  const remove = useMutation({
    mutationFn: async (target: TeamMemberView | 'self') => {
      const session = authSession.getSnapshot();
      if (target === 'self') await leaveTeam(teamId);
      else await removeTeamMember(teamId, target.userId);
      if (session !== authSession.getSnapshot()) return;
      setRemoval(null);
      void client.invalidateQueries({ queryKey: teamKeys.list });
      void refreshTeamProjectLists(client);
      if (target === 'self') {
        void navigate('/teams', { replace: true });
      } else {
        void client.invalidateQueries(detailFilter);
      }
    },
    retry: false,
    onError: () => client.invalidateQueries(detailFilter),
  });
  const disband = useMutation({
    mutationFn: async (exactName: string) => {
      const session = authSession.getSnapshot();
      const progress = await disbandTeam(teamId, exactName);
      if (session !== authSession.getSnapshot()) return;
      await client.cancelQueries({ queryKey: teamKeys.detail(teamId) });
      if (session !== authSession.getSnapshot()) return;
      client.setQueryData<TeamDetail>(teamKeys.detail(teamId), (current) => current && ({
        ...current,
        team: { ...current.team, state: 'DISBANDING' },
        disbandProgress: progress,
      }));
      void client.invalidateQueries({ queryKey: teamKeys.list });
      void refreshTeamProjectLists(client);
    },
    retry: false,
    onError: () => client.invalidateQueries(detailFilter),
  });

  function submitInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identifier.trim() && !invite.isPending) invite.mutate(identifier.trim());
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{team.description}</p>
        {captain && (
          <Button variant="outline" onClick={() => {
            edit.reset();
            setName(team.name);
            setDescription(team.description ?? '');
            setEditOpen(true);
          }}>编辑团队</Button>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section aria-labelledby="team-tasks-title" className={teamPanel}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="team-tasks-title" className="text-base font-semibold">团队任务</h2>
              <p className="mt-1 text-sm text-muted-foreground">团队默认最多 5 个项目，每项任务每人可创建 1 个项目。</p>
            </div>
            {captain && (
              <Button onClick={() => { publish.reset(); setTaskOpen(true); }}><Plus />发布任务</Button>
            )}
          </div>
          {tasks.isPending && <LoadingState label="正在加载任务" />}
          {tasks.isError && <InlineAlert>{teamErrorMessage(tasks.error, '暂时无法加载任务。')}</InlineAlert>}
          {tasks.isSuccess && (
            tasks.data.length === 0 ? <p className="text-sm text-muted-foreground">暂无团队任务。</p> : (
              <ul className="divide-y divide-border">
                {tasks.data.map((task) => (
                  <li key={task.id} className="py-3">
                    <h3 className="font-medium">
                      <Link className="inline-flex items-center gap-2 break-all hover:underline"
                        to={`/teams/${teamId}/tasks/${task.id}`}>
                        {task.title}<ArrowRight size={15} className="shrink-0" aria-hidden />
                      </Link>
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {RUNTIME_TEMPLATE_META[task.templateId].label} · {task.projectCount} 个项目
                    </p>
                  </li>
                ))}
              </ul>
            )
          )}
        </section>

        <section aria-labelledby="team-members-title" className={teamPanel}>
          <h2 id="team-members-title" className="text-base font-semibold">团队成员</h2>
          <p className="mt-1 text-sm text-muted-foreground">{team.memberCount} 名成员 · 默认上限 5 人</p>
          <ul className="mt-3 divide-y divide-border">
            {members.map((member) => (
              <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="break-all text-sm font-medium">{member.username}</p>
                  <p className="text-xs text-muted-foreground">
                    {member.role === 'CAPTAIN' ? '队长' : '队员'}{member.state === 'REMOVING' ? ' · 正在清理项目' : ''}
                  </p>
                </div>
                {captain && member.role === 'MEMBER' && member.state === 'ACTIVE' && (
                  <Button variant="destructive-outline" size="sm" aria-label={`移出 ${member.username}`}
                    onClick={() => { remove.reset(); setRemoval(member); }}>移出</Button>
                )}
              </li>
            ))}
          </ul>

          {captain && (
            <div className="mt-3 border-t pt-4">
              <form className="flex flex-wrap items-end gap-3" onSubmit={submitInvite}>
                <label className={`${teamField} grow`}>用户名或邮箱
                  <Input required maxLength={254} value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
                </label>
                <Button variant="outline" type="submit" disabled={!identifier.trim() || invite.isPending}>
                  <UserPlus />发送邀请
                </Button>
              </form>
              {invite.isSuccess && <p className="mt-2 text-sm" role="status">邀请已发送。</p>}
              {invite.isError && <InlineAlert>{teamErrorMessage(invite.error, '发送邀请失败，请重试。')}</InlineAlert>}
              {cancelInvite.isError && <InlineAlert>{teamErrorMessage(cancelInvite.error, '撤回邀请失败，请重试。')}</InlineAlert>}
              {invitations.isError && <InlineAlert>{teamErrorMessage(invitations.error, '暂时无法加载已发出的邀请。')}</InlineAlert>}
              <h3 className="mt-4 text-sm font-medium">待处理邀请（{detail.pendingInvitationCount}）</h3>
              {invitations.isPending && <p className="mt-2 text-sm text-muted-foreground" role="status">正在加载邀请…</p>}
              {invitations.isSuccess && (
                <ul className="divide-y divide-border">
                  {invitations.data.filter((invitation) => invitation.state === 'PENDING').map((invitation) => (
                    <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                      <span className="min-w-0 break-all text-sm">{invitation.inviteeUsername}</span>
                      <Button variant="ghost" size="sm" disabled={cancelInvite.isPending}
                        onClick={() => cancelInvite.mutate(invitation.id)}>撤回邀请</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      <section aria-labelledby="team-materials-title" className={teamPanel}>
        <h2 id="team-materials-title" className="mb-4 text-base font-semibold">团队资料</h2>
        {materials.isPending && <LoadingState label="正在加载资料" />}
        {materials.isError && <InlineAlert>{teamErrorMessage(materials.error, '暂时无法加载团队资料。')}</InlineAlert>}
        {materials.isSuccess && (
          <TeamMaterials teamId={teamId} materials={materials.data} canManage={captain} tasks={tasks.data ?? []} />
        )}
      </section>

      <div className="flex justify-end">
        {captain ? (
          <Button variant="destructive-outline" onClick={() => {
            disband.reset();
            setConfirmName('');
            setDisbandOpen(true);
          }}>解散团队</Button>
        ) : (
          <Button variant="destructive-outline" onClick={() => { remove.reset(); setRemoval('self'); }}>退出团队</Button>
        )}
      </div>

      {taskOpen && (
        <TeamTaskForm pending={publish.isPending}
          error={publish.isError ? teamErrorMessage(publish.error, '发布任务失败，请刷新任务列表确认后再试。') : null}
          onClose={() => setTaskOpen(false)} onSubmit={(request) => publish.mutate(request)} />
      )}
      {editOpen && (
        <TeamDialog title="编辑团队" busy={edit.isPending} onClose={() => setEditOpen(false)}>
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !edit.isPending) edit.mutate({ name: name.trim(), description: description.trim() });
          }}>
            <TeamFormFields name={name} description={description} onNameChange={setName} onDescriptionChange={setDescription} />
            {edit.isError && <InlineAlert>{teamErrorMessage(edit.error, '保存团队信息失败，请重试。')}</InlineAlert>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={edit.isPending} onClick={() => setEditOpen(false)}>取消</Button>
              <Button type="submit" disabled={!name.trim() || edit.isPending}>保存</Button>
            </div>
          </form>
        </TeamDialog>
      )}
      {removal && (
        <TeamDialog title={removal === 'self' ? '退出团队' : '移出队员'} busy={remove.isPending} onClose={() => setRemoval(null)}>
          <p className="text-sm text-muted-foreground">
            {removal === 'self' ? '退出后，你在本团队创建的项目将被清理。'
              : `移出 ${removal.username} 后，该成员在本团队创建的项目将被清理。`}
          </p>
          {remove.isError && <InlineAlert>{teamErrorMessage(remove.error, '成员操作失败，请刷新团队后重试。')}</InlineAlert>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" disabled={remove.isPending} onClick={() => setRemoval(null)}>取消</Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(removal)}>
              {removal === 'self' ? '确认退出' : '确认移出'}
            </Button>
          </div>
        </TeamDialog>
      )}
      {disbandOpen && (
        <TeamDialog title="解散团队" busy={disband.isPending} onClose={() => setDisbandOpen(false)}>
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault();
            if (confirmName === team.name && !disband.isPending) disband.mutate(confirmName);
          }}>
            <p className="break-words text-sm text-muted-foreground">
              团队的项目、任务和资料将被永久删除。请输入完整团队名称 <strong className="text-foreground">{team.name}</strong>。
            </p>
            <label className={teamField}>确认团队名称
              <Input autoFocus value={confirmName} onChange={(event) => setConfirmName(event.target.value)} />
            </label>
            {disband.isError && <InlineAlert>{teamErrorMessage(disband.error, '暂时无法确认解散请求，请刷新团队状态后重试。')}</InlineAlert>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={disband.isPending} onClick={() => setDisbandOpen(false)}>取消</Button>
              <Button type="submit" variant="destructive" disabled={confirmName !== team.name || disband.isPending}>确认解散</Button>
            </div>
          </form>
        </TeamDialog>
      )}
    </>
  );
}
