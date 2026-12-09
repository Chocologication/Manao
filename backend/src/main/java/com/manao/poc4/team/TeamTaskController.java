package com.manao.poc4.team;

import com.manao.poc4.config.SecurityConfig;
import com.manao.poc4.project.ProjectController;
import com.manao.poc4.project.ProjectController.ProjectView;
import com.manao.poc4.team.TeamContracts.TeamTaskView;
import com.manao.poc4.team.TeamProjectService.CreateTeamProjectRequest;
import com.manao.poc4.team.TeamTaskService.CreateTeamTaskRequest;
import com.manao.poc4.team.TeamTaskService.TeamTaskDetail;
import com.manao.poc4.team.TeamTaskService.UpdateTeamTaskRequest;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Conditional(SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1/teams/{teamId}/tasks")
public final class TeamTaskController {
    private final TeamTaskService tasks;
    private final TeamProjectService teamProjects;
    private final ProjectController projects;

    public TeamTaskController(TeamTaskService tasks, TeamProjectService teamProjects, ProjectController projects) {
        this.tasks = tasks;
        this.teamProjects = teamProjects;
        this.projects = projects;
    }

    @PostMapping
    public ResponseEntity<TeamTaskView> create(Authentication authentication, @PathVariable String teamId,
                               @Valid @RequestBody CreateTeamTaskRequest request) {
        return privateResponse(HttpStatus.CREATED, tasks.createTask(authentication.getName(), teamId, request));
    }

    @GetMapping
    public ResponseEntity<List<TeamTaskView>> list(Authentication authentication, @PathVariable String teamId) {
        return privateResponse(HttpStatus.OK, tasks.listTasks(authentication.getName(), teamId));
    }

    @GetMapping("/{taskId}")
    public ResponseEntity<TeamTaskDetail> get(Authentication authentication, @PathVariable String teamId,
                                              @PathVariable String taskId) {
        return privateResponse(HttpStatus.OK, tasks.getTask(authentication.getName(), teamId, taskId));
    }

    @PatchMapping("/{taskId}")
    public ResponseEntity<TeamTaskView> update(Authentication authentication, @PathVariable String teamId, @PathVariable String taskId,
                               @Valid @RequestBody UpdateTeamTaskRequest request) {
        return privateResponse(HttpStatus.OK, tasks.updateTask(authentication.getName(), teamId, taskId, request));
    }

    @PostMapping("/{taskId}/projects")
    public ResponseEntity<ProjectView> createProject(Authentication authentication, @PathVariable String teamId,
                                     @PathVariable String taskId, @Valid @RequestBody CreateTeamProjectRequest request) {
        return privateResponse(HttpStatus.CREATED,
            projects.view(teamProjects.createTaskProject(authentication.getName(), teamId, taskId, request)));
    }

    private static <T> ResponseEntity<T> privateResponse(HttpStatus status, T body) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(body);
    }
}
