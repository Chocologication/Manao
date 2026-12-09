package com.manao.poc4.team;

import com.manao.poc4.api.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;

/** Team activity check for project entry points, including those already holding the project row. */
public final class TeamActivityGuard {
    /** Predicate for statements that alias the project row as p. */
    public static final String ACTIVE_PROJECT = """
        (p.team_id IS NULL OR EXISTS (
            SELECT 1 FROM team t JOIN team_member m ON m.team_id = t.id
            WHERE t.id = p.team_id AND m.user_id = p.owner_id
                AND t.state = 'ACTIVE' AND m.state = 'ACTIVE'
        ))
        """;

    private final JdbcTemplate jdbc;

    public TeamActivityGuard(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** When joining a project write transaction, the caller uses READ_COMMITTED. */
    public boolean isProjectTeamActive(String projectId) {
        return !jdbc.queryForList("SELECT p.id FROM project p WHERE p.id = ? AND " + ACTIVE_PROJECT,
            String.class, projectId).isEmpty();
    }

    public void requireProjectTeamActive(String projectId) {
        if (!isProjectTeamActive(projectId)) {
            throw new ApiException("PROJECT_LOCKED", 409, "Project is locked");
        }
    }
}
