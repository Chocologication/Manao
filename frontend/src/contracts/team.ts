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
