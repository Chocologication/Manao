import type { ProjectState, ProjectSummary, RuntimeTemplateId } from './project';
import type { RunSummary } from './run';

export type { ProjectTeamContext } from './project';

export type TeamRole = 'CAPTAIN' | 'MEMBER';
export type TeamState = 'ACTIVE' | 'DISBANDING';
export type TeamMemberState = 'ACTIVE' | 'REMOVING';
export type TeamInvitationState = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';

export type CreateTeamRequest = { name: string; description?: string | null };
export type UpdateTeamRequest = { name?: string; description?: string | null };

export type TeamSummary = {
  id: string;
  name: string;
  description: string | null;
  captainId: string;
  role: TeamRole;
  state: TeamState;
  memberCount: number;
  taskCount: number;
  materialCount: number;
  createdAt: string;
  updatedAt: string;
};

export type TeamDetail = {
  team: TeamSummary;
  members: TeamMemberView[];
  pendingInvitationCount: number;
  disbandProgress?: DisbandProgress;
};

export type DisbandProgress = {
  teamId: string;
  state: 'DISBANDING';
  remainingProjects: number;
  remainingMaterials: number;
};

export type TeamMemberView = {
  userId: string;
  username: string;
  role: TeamRole;
  state: TeamMemberState;
  joinedAt: string;
};

export type TeamInvitationView = {
  id: string;
  teamId: string;
  teamName: string;
  inviterUsername: string;
  inviteeId: string;
  inviteeUsername: string;
  state: TeamInvitationState;
  createdAt: string;
  respondedAt: string | null;
};

export type CreateTeamTaskRequest = {
  title: string;
  description: string;
  templateId: RuntimeTemplateId;
};
export type UpdateTeamTaskRequest = { title?: string; description?: string };

export type TeamTaskView = {
  id: string;
  teamId: string;
  title: string;
  description: string;
  templateId: RuntimeTemplateId;
  createdBy: string;
  projectCount: number;
  myProjectId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TeamTaskDetail = {
  task: TeamTaskView;
  template: {
    id: RuntimeTemplateId;
    language: 'java' | 'python' | 'javascript' | 'typescript';
    service: boolean;
    defaultPort: number;
    displayCommand: string;
  };
  materials: TeamMaterialView[];
  myProject: Pick<ProjectSummary, 'id' | 'name' | 'state'> | null;
};

export type TeamMaterialView = {
  id: string;
  teamId: string;
  teamTaskId: string | null;
  uploadedBy: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  extractedTruncated: boolean;
  previewAvailable: boolean;
  createdAt: string;
};

export type TeamMaterialDocxBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'table'; rows: string[][] };

export type TeamMaterialXlsxSheet = {
  name: string;
  rows: string[][];
  truncated: boolean;
};

export type TeamMaterialStructuredPreview =
  | { kind: 'DOCX'; blocks: TeamMaterialDocxBlock[]; truncated: boolean }
  | { kind: 'XLSX'; sheets: TeamMaterialXlsxSheet[]; truncated: boolean };

const INVALID_TEAM_MATERIAL_PREVIEW = 'Invalid team material preview response';
const MAX_PREVIEW_SHEETS = 10;
const MAX_PREVIEW_ROWS = 200;
const MAX_PREVIEW_COLUMNS = 50;
const MAX_PREVIEW_TEXT_LENGTH = 60_000;
const MAX_DOCX_PREVIEW_BYTES = 256 * 1024;
const MAX_XLSX_PREVIEW_BYTES = 512 * 1024;

function invalidTeamMaterialPreview(): never {
  throw new Error(INVALID_TEAM_MATERIAL_PREVIEW);
}

function previewRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalidTeamMaterialPreview();
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))) {
    return invalidTeamMaterialPreview();
  }
  return record;
}

function previewString(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_PREVIEW_TEXT_LENGTH) {
    return invalidTeamMaterialPreview();
  }
  return value;
}

function previewFlag(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    return invalidTeamMaterialPreview();
  }
  return value;
}

function previewRows(
  value: unknown,
  maxRows = MAX_PREVIEW_ROWS,
  maxColumns = MAX_PREVIEW_COLUMNS,
): string[][] {
  if (!Array.isArray(value) || value.length > maxRows) {
    return invalidTeamMaterialPreview();
  }
  return value.map((row) => {
    if (!Array.isArray(row) || row.length > maxColumns) {
      return invalidTeamMaterialPreview();
    }
    return row.map(previewString);
  });
}

export function parseTeamMaterialStructuredPreview(value: unknown): TeamMaterialStructuredPreview {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalidTeamMaterialPreview();
  }
  const kind = (value as Record<string, unknown>).kind;
  if (kind === 'DOCX' || kind === 'XLSX') {
    const serialized = JSON.stringify(value);
    const maxBytes = kind === 'DOCX' ? MAX_DOCX_PREVIEW_BYTES : MAX_XLSX_PREVIEW_BYTES;
    if (typeof serialized !== 'string' || new TextEncoder().encode(serialized).byteLength > maxBytes) {
      return invalidTeamMaterialPreview();
    }
  }
  if (kind === 'DOCX') {
    const record = previewRecord(value, ['kind', 'blocks', 'truncated']);
    if (!Array.isArray(record.blocks) || record.blocks.length > MAX_PREVIEW_TEXT_LENGTH) {
      return invalidTeamMaterialPreview();
    }
    const blocks = record.blocks.map((block): TeamMaterialDocxBlock => {
      if (typeof block !== 'object' || block === null || Array.isArray(block)) {
        return invalidTeamMaterialPreview();
      }
      if ((block as Record<string, unknown>).type === 'paragraph') {
        const paragraph = previewRecord(block, ['type', 'text']);
        return { type: 'paragraph', text: previewString(paragraph.text) };
      }
      if ((block as Record<string, unknown>).type === 'table') {
        const table = previewRecord(block, ['type', 'rows']);
        return { type: 'table', rows: previewRows(table.rows, MAX_DOCX_PREVIEW_BYTES, MAX_DOCX_PREVIEW_BYTES) };
      }
      return invalidTeamMaterialPreview();
    });
    return { kind, blocks, truncated: previewFlag(record.truncated) };
  }
  if (kind === 'XLSX') {
    const record = previewRecord(value, ['kind', 'sheets', 'truncated']);
    if (!Array.isArray(record.sheets) || record.sheets.length < 1 || record.sheets.length > MAX_PREVIEW_SHEETS) {
      return invalidTeamMaterialPreview();
    }
    const sheets = record.sheets.map((sheet): TeamMaterialXlsxSheet => {
      const entry = previewRecord(sheet, ['name', 'rows', 'truncated']);
      const name = previewString(entry.name);
      if (name.length === 0) return invalidTeamMaterialPreview();
      return { name, rows: previewRows(entry.rows), truncated: previewFlag(entry.truncated) };
    });
    return { kind, sheets, truncated: previewFlag(record.truncated) };
  }
  return invalidTeamMaterialPreview();
}

export type TeamMemberProjectView = {
  member: TeamMemberView;
  project: ProjectSummary;
};

export type TaskMemberBoardItem = {
  member: TeamMemberView;
  state: ProjectState | 'NOT_CREATED';
  project: ProjectSummary | null;
  latestRun: RunSummary | null;
};

export type TeamMaterialValidationCode = 'TEAM_MATERIAL_UNSUPPORTED' | 'TEAM_MATERIAL_TOO_LARGE';

export function validateTeamMaterialFile(file: Pick<File, 'name' | 'size'>): TeamMaterialValidationCode | null {
  if (!/\.(jpe?g|pdf|docx|xlsx)$/i.test(file.name)) {
    return 'TEAM_MATERIAL_UNSUPPORTED';
  }
  return file.size > 8 * 1024 * 1024 ? 'TEAM_MATERIAL_TOO_LARGE' : null;
}
