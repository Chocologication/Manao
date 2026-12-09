package com.manao.poc4.team;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.project.ProjectService.Project;
import com.manao.poc4.team.TeamContracts.ProjectTeamContext;
import com.manao.poc4.team.TeamContracts.TeamMemberView;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;

/** Reads task and project records only when the current captain can monitor them. */
public final class TeamProjectAccessService {
    private static final String MEMBER_PROJECT_COLUMNS = """
        SELECT tm.user_id, u.username, tm.role, tm.state AS member_state, tm.joined_at,
               p.id AS project_id, p.name AS project_name, p.state AS project_state,
               p.created_at, p.failure_reason, t.id AS team_id, t.name AS team_name,
               tt.id AS task_id, tt.title AS task_title
        """;
    private static final String CAPTAIN_TASK = """
          FROM team t
          JOIN team_task tt ON tt.team_id = t.id AND tt.id = ?
          JOIN team_member captain ON captain.team_id = t.id AND captain.user_id = t.captain_id
              AND captain.role = 'CAPTAIN' AND captain.state = 'ACTIVE'
          JOIN team_member tm ON tm.team_id = t.id AND tm.state = 'ACTIVE'
          JOIN app_user u ON u.id = tm.user_id
        """;
    private static final String CAPTAIN_FILTER = "WHERE t.id = ? AND t.captain_id = ? AND t.state = 'ACTIVE'";

    private final JdbcTemplate jdbc;

    public TeamProjectAccessService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public TeamAuthorizedProject requireCaptainProjectAccess(String captainId, String teamId, String taskId,
                                                              String projectId) {
        return jdbc.query(MEMBER_PROJECT_COLUMNS + CAPTAIN_TASK + """
            JOIN project p ON p.team_id = t.id AND p.team_task_id = tt.id
                AND p.owner_id = tm.user_id AND p.id = ?
            """ + CAPTAIN_FILTER, (rs, row) -> new TeamAuthorizedProject(member(rs), project(rs)),
            taskId, projectId, teamId, captainId).stream().findFirst().orElseThrow(TeamProjectAccessService::notFound);
    }

    List<BoardMember> requireCaptainTaskBoard(String captainId, String teamId, String taskId) {
        List<BoardMember> members = jdbc.query(MEMBER_PROJECT_COLUMNS + """
            , (SELECT r.id FROM run r WHERE r.project_id = p.id
                ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS latest_run_id
            """ + CAPTAIN_TASK + """
            LEFT JOIN project p ON p.team_id = t.id AND p.team_task_id = tt.id AND p.owner_id = tm.user_id
            """ + CAPTAIN_FILTER + " ORDER BY tm.joined_at, tm.user_id",
            (rs, row) -> new BoardMember(member(rs), project(rs), rs.getString("latest_run_id")),
            taskId, teamId, captainId);
        if (members.isEmpty()) throw notFound();
        return members;
    }

    /** Re-evaluates the viewer's authority when a previously issued ticket is used. */
    public boolean canStreamProjectLogs(String viewerUserId, String projectId) {
        return !jdbc.queryForList("""
            SELECT p.id FROM project p
             WHERE p.id = ? AND (
                 (p.team_id IS NULL AND p.owner_id = ?)
                 OR EXISTS (
                     SELECT 1 FROM team t
                     JOIN team_member owner_member ON owner_member.team_id = t.id
                         AND owner_member.user_id = p.owner_id AND owner_member.state = 'ACTIVE'
                     JOIN team_member viewer ON viewer.team_id = t.id
                         AND viewer.user_id = ? AND viewer.state = 'ACTIVE'
                     WHERE t.id = p.team_id AND t.state = 'ACTIVE'
                         AND (viewer.user_id = p.owner_id OR
                              (viewer.role = 'CAPTAIN' AND viewer.user_id = t.captain_id))
                 )
             )
            """, String.class, projectId, viewerUserId, viewerUserId).isEmpty();
    }

    private static TeamMemberView member(ResultSet rs) throws SQLException {
        return new TeamMemberView(rs.getString("user_id"), rs.getString("username"), rs.getString("role"),
            rs.getString("member_state"), rs.getTimestamp("joined_at").toInstant());
    }

    private static Project project(ResultSet rs) throws SQLException {
        String id = rs.getString("project_id");
        if (id == null) return null;
        var context = new ProjectTeamContext(rs.getString("team_id"), rs.getString("team_name"),
            rs.getString("task_id"), rs.getString("task_title"));
        return new Project(id, rs.getString("user_id"), rs.getString("project_name"),
            rs.getString("project_state"), rs.getTimestamp("created_at").toInstant(),
            rs.getString("failure_reason"), context);
    }

    static ApiException notFound() {
        return new ApiException("ENTRY_NOT_FOUND", 404, "Entry not found");
    }

    public record TeamAuthorizedProject(TeamMemberView member, Project project) {}

    record BoardMember(TeamMemberView member, Project project, String latestRunId) {}
}
