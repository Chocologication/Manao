package com.manao.poc4.team;

import com.manao.poc4.auth.AuthContracts;
import com.manao.poc4.config.SecurityConfig;
import com.manao.poc4.log.RunLogController.TicketResponse;
import com.manao.poc4.run.RunController.ActiveRunResponse;
import com.manao.poc4.run.RunController.RunListResponse;
import com.manao.poc4.run.RunSummary;
import com.manao.poc4.team.TeamMonitoringService.TaskMemberBoardItem;
import com.manao.poc4.team.TeamMonitoringService.TeamMemberProjectView;
import java.util.List;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Conditional(SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1/teams/{teamId}/tasks/{taskId}/projects")
public final class TeamMonitoringController {
    private final TeamMonitoringService monitoring;

    public TeamMonitoringController(TeamMonitoringService monitoring) {
        this.monitoring = monitoring;
    }

    @GetMapping
    public ResponseEntity<List<TaskMemberBoardItem>> board(Authentication auth, @PathVariable String teamId,
                                                           @PathVariable String taskId) {
        return privateResponse(monitoring.taskBoard(auth.getName(), teamId, taskId));
    }

    @GetMapping("/{projectId}")
    public ResponseEntity<TeamMemberProjectView> project(Authentication auth, @PathVariable String teamId,
                                                         @PathVariable String taskId, @PathVariable String projectId) {
        return privateResponse(monitoring.getMemberProject(auth.getName(), teamId, taskId, projectId));
    }

    @GetMapping("/{projectId}/runs")
    public ResponseEntity<RunListResponse> runs(Authentication auth, @PathVariable String teamId,
                                                @PathVariable String taskId, @PathVariable String projectId,
                                                @RequestParam(required = false) String cursor,
                                                @RequestParam(defaultValue = "20") int limit) {
        var page = monitoring.listMemberRuns(auth.getName(), teamId, taskId, projectId, cursor, limit);
        return privateResponse(new RunListResponse(page.items(), page.nextCursor()));
    }

    @GetMapping("/{projectId}/runs/active")
    public ResponseEntity<ActiveRunResponse> active(Authentication auth, @PathVariable String teamId,
                                                    @PathVariable String taskId, @PathVariable String projectId) {
        return privateResponse(monitoring.activeMemberRun(auth.getName(), teamId, taskId, projectId));
    }

    @GetMapping("/{projectId}/runs/{runId}")
    public ResponseEntity<RunSummary> run(Authentication auth, @PathVariable String teamId,
                                          @PathVariable String taskId, @PathVariable String projectId,
                                          @PathVariable String runId) {
        return privateResponse(monitoring.getMemberRun(auth.getName(), teamId, taskId, projectId, runId));
    }

    @PostMapping("/{projectId}/runs/{runId}/log-ticket")
    public ResponseEntity<TicketResponse> ticket(Authentication auth, @PathVariable String teamId,
                                                  @PathVariable String taskId, @PathVariable String projectId,
                                                  @PathVariable String runId) {
        var identity = AuthContracts.identity(auth);
        var issued = monitoring.issueCaptainLogTicket(identity.userId(), identity.authVersion(),
            teamId, taskId, projectId, runId);
        return privateResponse(new TicketResponse(issued.ticket(), issued.expiresAt().toString()));
    }

    private static <T> ResponseEntity<T> privateResponse(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
