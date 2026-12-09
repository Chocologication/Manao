import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, Users } from 'lucide-react';
import { Link } from 'react-router';
import { acceptTeamInvitation, createTeam, declineTeamInvitation } from '@/api/teamApi';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { LoadingState } from '@/components/feedback/LoadingState';
import { AppChrome } from '@/components/shell/AppChrome';
import { Button } from '@/components/ui/button';
import { TeamDialog } from './TeamDialog';
import { TeamFormFields } from './TeamFormFields';
import { teamKeys, useMyPendingInvitations, useTeams } from './teamQueries';
import { teamErrorMessage, teamPanel } from './teamPresentation';

export function TeamsPage() {
  const client = useQueryClient();
  const teams = useTeams();
  const invitations = useMyPendingInvitations();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const create = useMutation({
    mutationFn: createTeam,
    retry: false,
    onSuccess: () => {
      setCreateOpen(false);
      setName('');
      setDescription('');
      return client.invalidateQueries({ queryKey: teamKeys.list });
    },
  });
  const respond = useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      if (accept) await acceptTeamInvitation(id);
      else await declineTeamInvitation(id);
    },
    retry: false,
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: teamKeys.myInvitations }),
      client.invalidateQueries({ queryKey: teamKeys.list }),
    ]),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() && !create.isPending) {
      create.mutate({ name: name.trim(), description: description.trim() });
    }
  }

  return (
    <AppChrome title="我的团队">
      <div className="lab-console-intro">
        <p>进入团队查看成员、任务和资料。每人默认可创建 5 个团队。</p>
        <Button onClick={() => { create.reset(); setCreateOpen(true); }}><Plus />创建团队</Button>
      </div>
      <section id="invitations" aria-labelledby="team-invitations-title" className={teamPanel}>
        <h2 id="team-invitations-title" className="mb-3 text-base font-semibold">待处理邀请</h2>
        {invitations.isPending && <LoadingState label="正在加载邀请" />}
        {invitations.isError && <InlineAlert>{teamErrorMessage(invitations.error, '暂时无法加载邀请。')}</InlineAlert>}
        {respond.isError && <InlineAlert>{teamErrorMessage(respond.error, '暂时无法处理邀请，请重试。')}</InlineAlert>}
        {invitations.isSuccess && (
          invitations.data.length === 0 ? <p className="text-sm text-muted-foreground">暂无待处理邀请。</p> : (
            <ul className="divide-y divide-border">
              {invitations.data.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{invite.teamName}</p>
                    <p className="break-words text-sm text-muted-foreground">来自 {invite.inviterUsername}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" disabled={respond.isPending}
                      onClick={() => respond.mutate({ id: invite.id, accept: false })}>拒绝</Button>
                    <Button disabled={respond.isPending} onClick={() => respond.mutate({ id: invite.id, accept: true })}>接受</Button>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}
      </section>
      <section aria-labelledby="team-list-title">
        <h2 id="team-list-title" className="mb-3 text-base font-semibold">团队列表</h2>
        {teams.isPending && <LoadingState label="正在加载团队" />}
        {teams.isError && <InlineAlert>{teamErrorMessage(teams.error, '暂时无法加载团队。')}</InlineAlert>}
        {teams.isSuccess && (
          teams.data.length === 0 ? <p className="text-sm text-muted-foreground">你还未加入任何团队。</p> : (
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
              {teams.data.map((team) => (
                <li key={team.id} className={teamPanel}>
                  <div className="flex items-start gap-3">
                    <Users size={20} className="mt-1 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-semibold">
                        <Link to={`/teams/${team.id}`}
                          className="inline-flex items-center gap-2 break-all hover:underline focus-visible:underline">
                          {team.name}<ArrowRight size={15} className="shrink-0" aria-hidden />
                        </Link>
                      </h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {team.role === 'CAPTAIN' ? '队长' : '队员'} · {team.memberCount} 名成员 · {team.taskCount} 项任务
                      </p>
                      {team.state === 'DISBANDING' && <p className="mt-2 text-sm text-destructive">正在解散</p>}
                      {team.description && <p className="mt-2 line-clamp-2 break-words text-sm">{team.description}</p>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}
      </section>
      {createOpen && (
        <TeamDialog title="创建团队" busy={create.isPending} onClose={() => setCreateOpen(false)}>
          <form className="grid gap-4" onSubmit={submit}>
            <TeamFormFields name={name} description={description} onNameChange={setName} onDescriptionChange={setDescription} />
            {create.isError && <InlineAlert>{teamErrorMessage(create.error, '创建团队失败，请刷新团队列表确认后再试。')}</InlineAlert>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={create.isPending} onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={!name.trim() || create.isPending}>创建</Button>
            </div>
          </form>
        </TeamDialog>
      )}
    </AppChrome>
  );
}
