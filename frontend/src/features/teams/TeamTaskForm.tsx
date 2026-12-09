import { useState, type FormEvent } from 'react';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RUNTIME_TEMPLATE_META, type RuntimeTemplateId } from '@/contracts/project';
import type { TeamTaskView } from '@/contracts/team';
import { TeamDialog } from './TeamDialog';
import { teamField, teamTextControl } from './teamPresentation';

export function TeamTaskForm({ task, pending, error, onClose, onSubmit }: {
  task?: TeamTaskView;
  pending: boolean;
  error: string | null;
  onClose(): void;
  onSubmit(request: { title: string; description: string; templateId: RuntimeTemplateId }): void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [templateId, setTemplateId] = useState<RuntimeTemplateId>(task?.templateId ?? 'java-console');
  const canSubmit = Boolean(title.trim() && description.trim()) && !pending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) onSubmit({ title: title.trim(), description: description.trim(), templateId });
  }

  return (
    <TeamDialog title={task ? '编辑任务' : '发布团队任务'} busy={pending} onClose={onClose}>
      <form className="grid gap-4" onSubmit={submit}>
        <label className={teamField}>任务标题
          <Input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className={teamField}>任务描述
          <textarea required rows={5} maxLength={16000} className={teamTextControl} value={description}
            onChange={(event) => setDescription(event.target.value)} />
        </label>
        <label className={teamField}>项目模板
          <select className={teamTextControl} value={templateId} disabled={Boolean(task)}
            onChange={(event) => setTemplateId(event.target.value as RuntimeTemplateId)}>
            {Object.entries(RUNTIME_TEMPLATE_META).map(([id, template]) => (
              <option key={id} value={id}>{template.label}</option>
            ))}
          </select>
        </label>
        {error && <InlineAlert>{error}</InlineAlert>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={!canSubmit}>{task ? '保存' : '发布'}</Button>
        </div>
      </form>
    </TeamDialog>
  );
}
