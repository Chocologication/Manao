import { Input } from '@/components/ui/input';
import { teamField, teamTextControl } from './teamPresentation';

export function TeamFormFields({ name, description, onNameChange, onDescriptionChange }: {
  name: string;
  description: string;
  onNameChange(name: string): void;
  onDescriptionChange(description: string): void;
}) {
  return (
    <>
      <label className={teamField}>团队名称
        <Input autoFocus required maxLength={100} value={name} onChange={(event) => onNameChange(event.target.value)} />
      </label>
      <label className={teamField}>团队简介
        <textarea rows={3} maxLength={2000} className={teamTextControl} value={description}
          onChange={(event) => onDescriptionChange(event.target.value)} />
      </label>
    </>
  );
}
