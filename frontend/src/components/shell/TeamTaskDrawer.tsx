import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { Button } from '@/components/ui/button';
import type { ProjectTeamContext } from '@/contracts/project';
import { TeamMaterials } from '@/features/teams/TeamMaterials';
import { useTeamTask } from '@/features/teams/teamQueries';

export function TeamTaskDrawer({ context, onClose }: { context: ProjectTeamContext; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { teamId, teamTaskId } = context;
  const taskUrl = `/teams/${encodeURIComponent(teamId)}/tasks/${encodeURIComponent(teamTaskId)}`;
  const query = useTeamTask(teamId, teamTaskId);

  useEffect(() => {
    const current = dialog.current;
    if (!current) return;
    if (typeof current.showModal === 'function') current.showModal();
    else current.setAttribute('open', '');
    return () => {
      if (typeof current.close === 'function') current.close();
      else current.removeAttribute('open');
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="workbench-team-task-title"
      className="fixed inset-y-0 right-0 h-full max-h-full w-[min(30rem,100vw)] overflow-y-auto border-l bg-background p-6 text-foreground shadow-xl backdrop:bg-black/45"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="flex items-start justify-between gap-3">
        <h2 id="workbench-team-task-title" className="text-lg font-semibold">任务要求与团队资料</h2>
        <Button variant="ghost" onClick={onClose}>关闭</Button>
      </div>
      <p className="mt-3 break-words text-sm text-muted-foreground">{context.teamName} · {context.teamTaskTitle}</p>
      {query.isPending && <p role="status" className="mt-4">正在读取任务…</p>}
      {query.isError && <InlineAlert>无法读取团队任务，请确认你仍有访问权限。</InlineAlert>}
      {query.data && !query.isError && (
        <>
          <p className="my-4 whitespace-pre-wrap break-words">{query.data.task.description}</p>
          <Link className="text-sm text-primary underline underline-offset-4" to={taskUrl}>打开任务详情</Link>
          <section className="mt-6 border-t pt-4" aria-label="关联团队资料">
            <h3 className="font-semibold">关联团队资料</h3>
            <TeamMaterials teamId={teamId} materials={query.data.materials} />
          </section>
        </>
      )}
    </dialog>
  );
}
