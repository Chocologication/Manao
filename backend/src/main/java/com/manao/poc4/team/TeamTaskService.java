package com.manao.poc4.team;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.project.RuntimeTemplate;
import com.manao.poc4.team.JdbcTeamStore.TeamRow;
import com.manao.poc4.team.TeamContracts.TeamMaterialView;
import com.manao.poc4.team.TeamContracts.TeamTaskView;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

public final class TeamTaskService {
    private static final String TASK_VIEWS = """
        SELECT t.id, t.team_id, t.title, t.description, t.template_id, t.created_by, t.created_at, t.updated_at,
            (SELECT COUNT(*) FROM project p WHERE p.team_id = t.team_id AND p.team_task_id = t.id) AS project_count,
            member_project.id AS my_project_id
        FROM team_task t
        LEFT JOIN project member_project
            ON member_project.team_id = t.team_id AND member_project.team_task_id = t.id
                AND member_project.owner_id = ?
        WHERE t.team_id = ?
        """;

    private final JdbcTeamStore teams;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    public TeamTaskService(JdbcTeamStore teams, JdbcTemplate jdbc, Clock clock) {
        this.teams = teams;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    public TeamTaskView createTask(String captainId, String teamId, CreateTeamTaskRequest request) {
        return teams.inTransaction(() -> {
            requireCaptain(captainId, teamId);
            String templateId = RuntimeTemplate.fromId(request.templateId()).id();
            String taskId = UUID.randomUUID().toString();
            Timestamp now = Timestamp.from(clock.instant());
            jdbc.update("""
                INSERT INTO team_task(id, team_id, title, description, template_id, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, taskId, teamId, request.title(), request.description(), templateId, captainId, now, now);
            return requireTask(captainId, teamId, taskId);
        });
    }

    public List<TeamTaskView> listTasks(String userId, String teamId) {
        requireActiveMember(userId, teams.findTeam(teamId));
        return jdbc.query(TASK_VIEWS + " ORDER BY t.created_at DESC, t.id DESC",
            TeamTaskService::taskView, userId, teamId);
    }

    public TeamTaskDetail getTask(String userId, String teamId, String taskId) {
        requireActiveMember(userId, teams.findTeam(teamId));
        TeamTaskView task = requireTask(userId, teamId, taskId);
        RuntimeTemplate template = RuntimeTemplate.fromId(task.templateId());
        List<TeamMaterialView> materials = jdbc.query("""
            SELECT id, team_id, team_task_id, uploaded_by, filename, media_type, size_bytes, sha256,
                extracted_truncated, preview_json IS NOT NULL AS preview_available, created_at
            FROM team_material
            WHERE team_id = ? AND team_task_id = ?
            ORDER BY created_at DESC, id DESC
            """, (rs, row) -> new TeamMaterialView(rs.getString("id"), rs.getString("team_id"),
                rs.getString("team_task_id"), rs.getString("uploaded_by"), rs.getString("filename"),
                rs.getString("media_type"), rs.getLong("size_bytes"), rs.getString("sha256"),
                rs.getBoolean("extracted_truncated"), rs.getBoolean("preview_available"),
                rs.getTimestamp("created_at").toInstant()), teamId, taskId);
        return new TeamTaskDetail(task, new TemplateView(template.id(), template.language(), template.isService(),
            template.defaultPort(), template.displayCommand()), materials, ownProject(task.myProjectId(), userId));
    }

    public TeamTaskView updateTask(String captainId, String teamId, String taskId, UpdateTeamTaskRequest request) {
        return teams.inTransaction(() -> {
            requireCaptain(captainId, teamId);
            TeamTaskView current = requireTask(captainId, teamId, taskId);
            if ((request.title() == null && request.description() == null)
                || (request.title() != null && request.title().isBlank())
                || (request.description() != null && request.description().isBlank())) {
                throw new ApiException("VALIDATION_ERROR", 422, "Request validation failed");
            }
            jdbc.update("""
                UPDATE team_task SET title = ?, description = ?, updated_at = ? WHERE team_id = ? AND id = ?
                """, request.title() == null ? current.title() : request.title(),
                request.description() == null ? current.description() : request.description(),
                Timestamp.from(clock.instant()), teamId, taskId);
            return requireTask(captainId, teamId, taskId);
        });
    }

    TeamRow requireActiveMember(String userId, Optional<TeamRow> candidate) {
        TeamRow team = candidate.orElseThrow(TeamTaskService::teamNotFound);
        if (teams.findMember(team.id(), userId).filter(member -> "ACTIVE".equals(member.state())).isEmpty()) {
            throw teamNotFound();
        }
        if (!"ACTIVE".equals(team.state())) {
            throw new ApiException("TEAM_DISBANDING", 409, "Team is being disbanded");
        }
        return team;
    }

    TeamTaskView requireTask(String userId, String teamId, String taskId) {
        return jdbc.query(TASK_VIEWS + " AND t.id = ?", TeamTaskService::taskView, userId, teamId, taskId)
            .stream().findFirst()
            .orElseThrow(() -> new ApiException("TEAM_TASK_NOT_FOUND", 404, "Team task not found"));
    }

    int countTeamProjects(String teamId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM project WHERE team_id = ?", Integer.class, teamId);
    }

    private void requireCaptain(String captainId, String teamId) {
        TeamRow team = teams.lockTeam(teamId)
            .filter(candidate -> captainId.equals(candidate.captainId()))
            .orElseThrow(TeamTaskService::teamNotFound);
        requireActiveMember(captainId, Optional.of(team));
    }

    private static ApiException teamNotFound() {
        return new ApiException("TEAM_NOT_FOUND", 404, "Team not found");
    }

    private static TeamTaskView taskView(ResultSet rs, int row) throws SQLException {
        return new TeamTaskView(rs.getString("id"), rs.getString("team_id"), rs.getString("title"),
            rs.getString("description"), rs.getString("template_id"), rs.getString("created_by"),
            rs.getInt("project_count"), rs.getString("my_project_id"), rs.getTimestamp("created_at").toInstant(),
            rs.getTimestamp("updated_at").toInstant());
    }

    private TaskProjectSummary ownProject(String projectId, String userId) {
        if (projectId == null) {
            return null;
        }
        return jdbc.query("SELECT id, name, state FROM project WHERE id = ? AND owner_id = ?",
            (rs, row) -> new TaskProjectSummary(rs.getString("id"), rs.getString("name"), rs.getString("state")),
            projectId, userId).stream().findFirst().orElse(null);
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreateTeamTaskRequest(
        @NotBlank @Size(max = 160) String title,
        @NotBlank @Size(max = 16000) String description,
        @NotBlank @Size(max = 64) String templateId) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record UpdateTeamTaskRequest(@Size(max = 160) String title, @Size(max = 16000) String description) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TeamTaskDetail(TeamTaskView task, TemplateView template,
                                 List<TeamMaterialView> materials, TaskProjectSummary myProject) {
        public TeamTaskDetail {
            materials = List.copyOf(materials);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TemplateView(String id, String language, boolean service, int defaultPort, String displayCommand) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TaskProjectSummary(String id, String name, String state) {}
}
