package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.manao.poc4.persistence.JdbcStoreTestSupport;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

class JdbcTeamStoreTest {
    private static final Timestamp NOW = Timestamp.from(Instant.parse("2026-12-09T01:02:03Z"));

    private JdbcStoreTestSupport database;
    private JdbcTemplate jdbc;

    @BeforeEach
    void createSchema() {
        database = JdbcStoreTestSupport.create();
        jdbc = database.jdbc();
        for (String user : new String[]{"captain", "member-a", "member-b"}) {
            jdbc.update("""
                INSERT INTO app_user(id, username, password_hash, created_at)
                VALUES (?, ?, 'test-hash', ?)
                """, user, user, NOW);
        }
        for (String team : new String[]{"team-a", "team-b"}) {
            jdbc.update("""
                INSERT INTO team(id, name, captain_id, state, created_at, updated_at)
                VALUES (?, ?, 'captain', 'ACTIVE', ?, ?)
                """, team, team, NOW, NOW);
        }
        insertTask("task-a", "team-a");
        insertTask("task-b", "team-b");
    }

    @AfterEach
    void dropSchema() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void eachTeamCanHaveOnlyOneCaptain() {
        insertMember("team-a", "captain", "CAPTAIN");
        insertMember("team-a", "member-a", "MEMBER");
        insertMember("team-a", "member-b", "MEMBER");
        insertMember("team-b", "captain", "CAPTAIN");

        assertThatThrownBy(() -> jdbc.update("""
            UPDATE team_member SET role='CAPTAIN' WHERE team_id='team-a' AND user_id='member-a'
            """)).isInstanceOf(DuplicateKeyException.class).hasMessageContaining("uq_team_single_captain");
    }

    @Test
    void declinedOrCancelledInvitationReleasesThePendingSlotForTheTeamAndInvitee() {
        insertInvitation("invite-1", "team-a", "member-a");
        insertInvitation("other-team", "team-b", "member-a");
        insertInvitation("other-invitee", "team-a", "member-b");
        assertThatThrownBy(() -> insertInvitation("invite-2", "team-a", "member-a"))
            .isInstanceOf(DuplicateKeyException.class).hasMessageContaining("uq_team_invitation_pending");

        jdbc.update("UPDATE team_invitation SET state='DECLINED', responded_at=? WHERE id='invite-1'", NOW);
        insertInvitation("invite-2", "team-a", "member-a");
        jdbc.update("UPDATE team_invitation SET state='CANCELLED', responded_at=? WHERE id='invite-2'", NOW);
        insertInvitation("invite-3", "team-a", "member-a");

        assertThat(jdbc.queryForList("""
            SELECT state FROM team_invitation WHERE team_id='team-a' AND invitee_id='member-a' ORDER BY id
            """, String.class)).containsExactly("DECLINED", "CANCELLED", "PENDING");
    }

    @Test
    void personalNamesAndTeamTaskNamesUseIndependentScopes() {
        insertProject("personal-a", "member-a", "shared-name", null, null);
        insertProject("personal-b", "member-a", "another-name", null, null);
        insertProject("project-a", "member-a", "shared-name", "team-a", "task-a");
        insertProject("project-b", "member-a", "shared-name", "team-b", "task-b");
        insertProject("project-c", "member-b", "shared-name", "team-a", "task-a");

        assertThatThrownBy(() -> insertProject("duplicate-personal", "member-a", "shared-name", null, null))
            .isInstanceOf(DuplicateKeyException.class).hasMessageContaining("uq_project_owner_scope_name");
        assertThatThrownBy(() -> insertProject("duplicate-task", "member-a", "different-name", "team-a", "task-a"))
            .isInstanceOf(DuplicateKeyException.class).hasMessageContaining("uq_project_task_owner");
    }

    @Test
    void projectTeamAndTaskMustBePresentTogetherAndBelongToTheSameTeam() {
        assertThatThrownBy(() -> insertProject("team-only", "member-a", "team-only", "team-a", null))
            .rootCause().isInstanceOfSatisfying(SQLException.class, JdbcTeamStoreTest::assertProjectScopeCheck);
        assertThatThrownBy(() -> insertProject("task-only", "member-a", "task-only", null, "task-a"))
            .rootCause().isInstanceOfSatisfying(SQLException.class, JdbcTeamStoreTest::assertProjectScopeCheck);
        assertThatThrownBy(() -> insertProject("cross-team", "member-a", "wrong-team", "team-a", "task-b"))
            .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("fk_project_team_task");
    }

    @Test
    void existingProjectPreventsDeletingItsTeamOrTask() {
        insertProject("project-a", "member-a", "team-project", "team-a", "task-a");
        assertThat(jdbc.queryForObject("""
            SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='project' AND CONSTRAINT_NAME='fk_project_team'
              AND REFERENCED_TABLE_NAME='team'
            """, String.class)).isEqualTo("RESTRICT");

        assertThatThrownBy(() -> jdbc.update("DELETE FROM team_task WHERE id='task-a'"))
            .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("fk_project_team_task");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM team WHERE id='team-a'"))
            .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("fk_project_team");

        assertThat(jdbc.update("DELETE FROM project WHERE id='project-a'")).isEqualTo(1);
        assertThat(jdbc.update("DELETE FROM team WHERE id='team-a'")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM team_task WHERE id='task-a'", Integer.class)).isZero();
    }

    private static void assertProjectScopeCheck(SQLException cause) {
        assertThat(cause.getErrorCode()).isEqualTo(3819);
        assertThat(cause.getMessage()).contains("ck_project_team_scope");
    }

    private void insertTask(String id, String teamId) {
        jdbc.update("""
            INSERT INTO team_task(id, team_id, title, description, template_id, created_by, created_at, updated_at)
            VALUES (?, ?, 'Task', 'description', 'template', 'captain', ?, ?)
            """, id, teamId, NOW, NOW);
    }

    private void insertMember(String teamId, String userId, String role) {
        jdbc.update("""
            INSERT INTO team_member(team_id, user_id, role, state, joined_at)
            VALUES (?, ?, ?, 'ACTIVE', ?)
            """, teamId, userId, role, NOW);
    }

    private void insertInvitation(String id, String teamId, String inviteeId) {
        jdbc.update("""
            INSERT INTO team_invitation(id, team_id, inviter_id, invitee_id, state, created_at)
            VALUES (?, ?, 'captain', ?, 'PENDING', ?)
            """, id, teamId, inviteeId, NOW);
    }

    private void insertProject(String id, String ownerId, String name, String teamId, String taskId) {
        jdbc.update("""
            INSERT INTO project(id, owner_id, name, state, created_at, updated_at, team_id, team_task_id)
            VALUES (?, ?, ?, 'READY', ?, ?, ?, ?)
            """, id, ownerId, name, NOW, NOW, teamId, taskId);
    }
}
