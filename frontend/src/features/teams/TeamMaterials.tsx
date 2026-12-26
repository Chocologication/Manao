import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Upload } from 'lucide-react';
import { deleteTeamMaterial, downloadTeamMaterial, uploadTeamMaterial } from '@/api/teamApi';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { validateTeamMaterialFile, type TeamMaterialView, type TeamTaskView } from '@/contracts/team';
import { teamKeys } from './teamQueries';
import { teamErrorMessage, teamField, teamTextControl } from './teamPresentation';
import { TeamMaterialPreviewDialog } from './TeamMaterialPreviewDialog';

export function TeamMaterials({ teamId, materials, canManage = false, taskId, tasks }: {
  teamId: string;
  materials: TeamMaterialView[];
  canManage?: boolean;
  taskId?: string;
  tasks?: TeamTaskView[];
}) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewMaterial, setPreviewMaterial] = useState<TeamMaterialView | null>(null);
  const closePreview = useCallback(() => setPreviewMaterial(null), []);

  useEffect(() => {
    if (previewMaterial !== null && !materials.some((material) => material.id === previewMaterial.id)) {
      setPreviewMaterial(null);
    }
  }, [materials, previewMaterial]);

  function refreshMaterials() {
    void client.invalidateQueries({ queryKey: teamKeys.materials(teamId) });
    void client.invalidateQueries({ queryKey: teamKeys.tasks(teamId) });
    void client.invalidateQueries({ queryKey: teamKeys.detail(teamId), exact: true });
    void client.invalidateQueries({ queryKey: teamKeys.list });
  }

  const download = useMutation({
    mutationFn: (material: TeamMaterialView) => downloadTeamMaterial(teamId, material.id, material.filename),
    retry: false,
  });
  const upload = useMutation({
    mutationFn: (picked: File) => uploadTeamMaterial(teamId, picked, taskId ?? (selectedTaskId || undefined)),
    retry: false,
    onSuccess: () => {
      if (input.current) input.current.value = '';
      setFile(null);
      refreshMaterials();
    },
  });
  const remove = useMutation({
    mutationFn: (materialId: string) => deleteTeamMaterial(teamId, materialId),
    retry: false,
    onSuccess: refreshMaterials,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || upload.isPending) return;
    upload.reset();
    const validationCode = validateTeamMaterialFile(file);
    if (validationCode === 'TEAM_MATERIAL_UNSUPPORTED') {
      setValidationError('请选择 JPG、JPEG、PDF、DOCX 或 XLSX 文件。');
      return;
    }
    if (file.size === 0 || validationCode === 'TEAM_MATERIAL_TOO_LARGE') {
      setValidationError('文件必须包含内容，且大小不能超过 8 MiB。');
      return;
    }
    setValidationError(null);
    upload.mutate(file);
  }

  return (
    <div className="grid gap-4">
      {canManage && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className={teamField}>选择资料文件
            <Input ref={input} type="file" accept=".jpg,.jpeg,image/jpeg,.pdf,.docx,.xlsx" disabled={upload.isPending}
              onChange={(event) => {
                upload.reset();
                setValidationError(null);
                setFile(event.target.files?.[0] ?? null);
              }} />
          </label>
          {tasks && (
            <label className={teamField}>关联任务
              <select className={teamTextControl} value={selectedTaskId} disabled={upload.isPending}
                onChange={(event) => setSelectedTaskId(event.target.value)}>
                <option value="">团队通用资料</option>
                {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
              </select>
            </label>
          )}
          <Button type="submit" disabled={!file || upload.isPending}>
            <Upload />{upload.isPending ? '正在上传…' : '上传资料'}
          </Button>
        </form>
      )}
      {validationError && <InlineAlert>{validationError}</InlineAlert>}
      {upload.isError && <InlineAlert>{teamErrorMessage(upload.error, '上传资料失败，请刷新列表后重试。')}</InlineAlert>}
      {remove.isError && <InlineAlert>{teamErrorMessage(remove.error, '删除资料失败，请刷新列表后重试。')}</InlineAlert>}
      {download.isError && <InlineAlert>{teamErrorMessage(download.error, '下载资料失败，请重试。')}</InlineAlert>}
      {materials.length === 0 ? (
        <p className="text-sm text-muted-foreground">暂无资料。</p>
      ) : (
        <ul className="divide-y divide-border">
          {materials.map((material) => (
            <li key={material.id} className="flex flex-wrap items-center gap-3 py-3">
              <FileText size={18} className="shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="break-all text-sm font-medium">{material.filename}</p>
                <p className="text-xs text-muted-foreground">{Math.ceil(material.sizeBytes / 1024).toLocaleString()} KiB</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(/\.(jpe?g|pdf)$/i.test(material.filename) || material.previewAvailable) && (
                  <Button variant="outline" size="sm" aria-label={`预览 ${material.filename}`}
                    onClick={() => setPreviewMaterial(material)}>预览</Button>
                )}
                <Button variant="outline" size="sm" aria-label={`下载 ${material.filename}`}
                  disabled={download.isPending} onClick={() => download.mutate(material)}>
                  <Download />{download.isPending && download.variables?.id === material.id ? '正在下载…' : '下载'}
                </Button>
                {canManage && (
                  <Button variant="destructive-outline" size="sm" aria-label={`删除 ${material.filename}`}
                    disabled={remove.isPending} onClick={() => remove.mutate(material.id)}>删除</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {previewMaterial !== null && materials.some((material) => material.id === previewMaterial.id) && (
        <TeamMaterialPreviewDialog teamId={teamId} material={previewMaterial} onClose={closePreview} />
      )}
    </div>
  );
}
