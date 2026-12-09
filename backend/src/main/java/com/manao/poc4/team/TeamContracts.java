package com.manao.poc4.team;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;

public final class TeamContracts {
    private TeamContracts() {
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreateTeamRequest(@NotBlank @Size(max = 100) String name,
                                    @Size(max = 2000) String description) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record UpdateTeamRequest(@Size(max = 100) String name,
                                    @Size(max = 2000) String description) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record InviteMemberRequest(@NotBlank @Size(max = 254) String identifier) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record DisbandTeamRequest(@NotBlank @Size(max = 100) String confirmName) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamSummary(String id, String name, String description, String captainId,
                              String role, String state, int memberCount, int taskCount, int materialCount,
                              Instant createdAt, Instant updatedAt) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamDetail(TeamSummary team, List<TeamMemberView> members, int pendingInvitationCount,
                             @JsonInclude(JsonInclude.Include.NON_NULL) DisbandProgress disbandProgress) {
        public TeamDetail {
            members = List.copyOf(members);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record DisbandProgress(String teamId, String state, int remainingProjects, int remainingMaterials) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamMemberView(String userId, String username, String role, String state, Instant joinedAt) {}

    public enum MemberRemovalOutcome {
        REMOVED, REMOVING
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamInvitationView(String id, String teamId, String teamName, String inviterUsername,
                                     String inviteeId, String inviteeUsername, String state,
                                     Instant createdAt, Instant respondedAt) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamTaskView(String id, String teamId, String title, String description, String templateId,
                               String createdBy, int projectCount, String myProjectId,
                               Instant createdAt, Instant updatedAt) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamMaterialView(String id, String teamId, String teamTaskId, String uploadedBy,
                                   String filename, String mediaType, long sizeBytes, String sha256,
                                   boolean extractedTruncated, boolean previewAvailable, Instant createdAt) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record ProjectTeamContext(String teamId, String teamName, String teamTaskId, String teamTaskTitle) {}
}
