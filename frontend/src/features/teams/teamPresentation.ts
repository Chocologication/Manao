import { ApiRequestError } from '@/api/ApiRequestError';
import type { ApiErrorCode } from '@/contracts/api';

export const teamPanel = 'min-w-0 rounded-xl border bg-card p-5 text-card-foreground sm:p-6';
export const teamField = 'grid min-w-0 gap-1.5 text-sm font-medium';
export const teamTextControl = 'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring';

const errorMessages: Partial<Record<ApiErrorCode, string>> = {
  TEAM_NOT_FOUND: '找不到团队，或你已失去访问权限。',
  TEAM_DISBANDING: '团队正在解散。请刷新团队详情查看进度。',
  TEAM_LIMIT_REACHED: '已达到可创建的团队数量上限。',
  TEAM_MEMBER_LIMIT_REACHED: '该团队已达到成员数量上限。',
  TEAM_INVITEE_NOT_FOUND: '找不到可邀请的用户。请核对用户名或邮箱。',
  TEAM_ALREADY_MEMBER: '该用户已是团队成员。',
  TEAM_MEMBER_REMOVING: '该用户的团队项目正在清理，请稍后再邀请。',
  TEAM_INVITATION_ALREADY_PENDING: '该用户已有待处理邀请。',
  TEAM_INVITATION_NOT_FOUND: '该邀请已不可用。',
  TEAM_INVITATION_NOT_PENDING: '该邀请已被处理。',
  TEAM_TASK_NOT_FOUND: '该任务已不可用。',
  TEAM_MATERIAL_NOT_FOUND: '该资料已不可用。',
  TEAM_MATERIAL_UNSUPPORTED: '文件格式不受支持，或内容与扩展名不符。仅支持真实 JPG/JPEG、PDF、DOCX 或 XLSX（如从网页保存或直接修改后缀的 PNG/WebP，请重新导出为 JPG）。',
  TEAM_MATERIAL_PREVIEW_UNSUPPORTED: '此资料格式暂不支持预览。',
  TEAM_MATERIAL_TOO_LARGE: '单份资料不能超过 8 MiB。',
  TEAM_MATERIAL_QUOTA_EXCEEDED: '团队资料已达到存储配额。',
  TEAM_MATERIAL_PARSE_FAILED: '无法读取文件内容，请检查文件是否完整或图片分辨率是否超出上限。',
  TEAM_MATERIAL_PARSER_BUSY: '资料处理繁忙，请稍后重试。',
};

export function teamErrorMessage(error: unknown, fallback: string): string {
  const code = error instanceof ApiRequestError ? error.body?.code : undefined;
  return (code && errorMessages[code]) || fallback;
}
