package com.manao.poc4.team;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.log.LogTicketService;
import com.manao.poc4.project.ProjectController;
import com.manao.poc4.project.ProjectController.ProjectView;
import com.manao.poc4.run.RunController.ActiveRunResponse;
import com.manao.poc4.run.RunService;
import com.manao.poc4.run.RunSummary;
import com.manao.poc4.team.TeamContracts.TeamMemberView;
import java.util.List;

/** Captain monitoring reads project and Run views without recovering a workspace. */
public final class TeamMonitoringService {
    private final TeamProjectAccessService access;
    private final ProjectController projects;
    private final RunService runs;
    private final LogTicketService tickets;

    public TeamMonitoringService(TeamProjectAccessService access, ProjectController projects,
                                 RunService runs, LogTicketService tickets) {
        this.access = access;
        this.projects = projects;
        this.runs = runs;
        this.tickets = tickets;
    }

    public List<TaskMemberBoardItem> taskBoard(String captainId, String teamId, String taskId) {
        return access.requireCaptainTaskBoard(captainId, teamId, taskId).stream().map(member -> {
            if (member.project() == null) {
                return new TaskMemberBoardItem(member.member(), "NOT_CREATED", null, null);
            }
            ProjectView project = projects.view(member.project());
            RunSummary latestRun = member.latestRunId() == null ? null : runs.findSummaryById(member.latestRunId());
            return new TaskMemberBoardItem(member.member(), project.state(), project, latestRun);
        }).toList();
    }

    public TeamMemberProjectView getMemberProject(String captainId, String teamId, String taskId, String projectId) {
        var authorized = access.requireCaptainProjectAccess(captainId, teamId, taskId, projectId);
        return new TeamMemberProjectView(authorized.member(), projects.view(authorized.project()));
    }

    public RunService.RunList listMemberRuns(String captainId, String teamId, String taskId, String projectId,
                                            String cursor, int limit) {
        var authorized = access.requireCaptainProjectAccess(captainId, teamId, taskId, projectId);
        if (limit < 1 || limit > 100) {
            throw new ApiException("VALIDATION_ERROR", 422, "Request validation failed");
        }
        return runs.listByProjectId(authorized.project().id(), cursor, limit);
    }

    public ActiveRunResponse activeMemberRun(String captainId, String teamId, String taskId, String projectId) {
        var authorized = access.requireCaptainProjectAccess(captainId, teamId, taskId, projectId);
        return new ActiveRunResponse(runs.activeByProjectId(authorized.project().id()).orElse(null));
    }

    public RunSummary getMemberRun(String captainId, String teamId, String taskId, String projectId, String runId) {
        var authorized = access.requireCaptainProjectAccess(captainId, teamId, taskId, projectId);
        return runs.getByProjectId(authorized.project().id(), runId).orElseThrow(TeamProjectAccessService::notFound);
    }

    public LogTicketService.IssuedTicket issueCaptainLogTicket(String captainId, long authVersion, String teamId,
                                                              String taskId, String projectId, String runId) {
        var authorized = access.requireCaptainProjectAccess(captainId, teamId, taskId, projectId);
        var project = authorized.project();
        if (runs.getByProjectId(project.id(), runId).isEmpty()) throw TeamProjectAccessService.notFound();
        return tickets.issueForAuthorizedViewer(captainId, authVersion, project.id(), runId);
    }

    public record TeamMemberProjectView(TeamMemberView member, ProjectView project) {}

    public record TaskMemberBoardItem(TeamMemberView member, String state, ProjectView project, RunSummary latestRun) {}
}
