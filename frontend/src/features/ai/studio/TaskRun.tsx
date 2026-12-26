import { Play } from 'lucide-react';
import './TaskRun.css';

export type TaskRunProps = {
  onOpenRunPanel(): void;
  disabled?: boolean;
};

/** Routes an applied AI task to the workbench's guarded run controls and logs. */
export function TaskRun({ onOpenRunPanel, disabled = false }: TaskRunProps) {
  return (
    <button className="studio-task-run" type="button" title="打开运行面板，选择启动项目或查看日志" disabled={disabled} onClick={onOpenRunPanel}>
      <Play size={14} aria-hidden="true" />
      运行项目
    </button>
  );
}
