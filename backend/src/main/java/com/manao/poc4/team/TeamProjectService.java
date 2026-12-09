package com.manao.poc4.team;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.project.ProjectCreationService;
import com.manao.poc4.project.ProjectRuntimeSpec;
import com.manao.poc4.project.ProjectRuntimeSpec.Port;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.team.TeamContracts.ProjectTeamContext;
import com.manao.poc4.team.TeamContracts.TeamTaskView;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

public final class TeamProjectService {
    private final JdbcTeamStore teams;
    private final TeamTaskService tasks;
    private final TeamProperties properties;
    private final ProjectService projects;
    private final ProjectCreationService creation;

    public TeamProjectService(JdbcTeamStore teams, TeamTaskService tasks, TeamProperties properties,
                              ProjectService projects, ProjectCreationService creation) {
        this.teams = teams;
        this.tasks = tasks;
        this.properties = properties;
        this.projects = projects;
        this.creation = creation;
    }

    public ProjectService.Project createTaskProject(String userId, String teamId, String taskId,
                                                    CreateTeamProjectRequest request) {
        tasks.requireActiveMember(userId, teams.findTeam(teamId));
        TeamTaskView task = tasks.requireTask(userId, teamId, taskId);
        requireMatchingTemplate(request.templateId(), task.templateId());
        ProjectRuntimeSpec runtime = new ProjectRuntimeSpec(task.templateId(), Boolean.TRUE.equals(request.mysql()),
            Boolean.TRUE.equals(request.redis()), request.publicPorts());
        String key = request.creationKey();
        String digest = runtime.creationDigest(task.teamId(), task.id());

        // The shared creator performs cluster calls outside both database callbacks.
        return creation.create(userId, key, runtime,
            () -> teams.inTransaction(() -> {
                tasks.requireActiveMember(userId, teams.lockTeam(teamId));
                TeamTaskView current = tasks.requireTask(userId, teamId, taskId);
                requireMatchingTemplate(runtime.templateId(), current.templateId());
                return projects.findReplay(userId, key, digest);
            }),
            () -> teams.inTransaction(() -> {
                var team = tasks.requireActiveMember(userId, teams.lockTeam(teamId));
                TeamTaskView current = tasks.requireTask(userId, teamId, taskId);
                requireMatchingTemplate(runtime.templateId(), current.templateId());
                var replay = projects.findReplay(userId, key, digest);
                if (replay.isPresent()) {
                    return new ProjectService.Creation(replay.get(), true);
                }
                if (current.myProjectId() != null) {
                    throw new ApiException("TEAM_TASK_PROJECT_ALREADY_EXISTS", 409,
                        "You already have a project for this team task");
                }
                if (tasks.countTeamProjects(teamId) >= properties.maxProjectsPerTeam()) {
                    throw new ApiException("TEAM_PROJECT_LIMIT_REACHED", 409, "Team project limit reached");
                }
                return projects.createTeamProject(userId, request.name(), key, runtime,
                    new ProjectTeamContext(team.id(), team.name(), current.id(), current.title()));
            }));
    }

    private static void requireMatchingTemplate(String requested, String locked) {
        if (requested != null && !locked.equals(requested)) {
            throw new ApiException("TEAM_TEMPLATE_LOCKED", 409, "Project template must match the team task template");
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreateTeamProjectRequest(
        @NotBlank @Size(max = 160) String name,
        @NotBlank @Size(max = 36) String creationKey,
        String templateId,
        Boolean mysql,
        Boolean redis,
        List<@NotNull Port> publicPorts) {}
}
