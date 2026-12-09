package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

class TeamServiceTest {
    @Test
    void createsActiveCaptainAtomicallyAndEnforcesCaptainQuota() {
        try (Fixture f = new Fixture(1, 5)) {
            TeamSummary team = f.createTeam();

            assertThat(team.role()).isEqualTo("CAPTAIN");
            assertThat(team.memberCount()).isEqualTo(1);
            assertThat(team.createdAt()).isEqualTo(Fixture.NOW);
            assertThat(f.teams.getTeam("captain", team.id()).members())
                .containsExactly(new TeamMemberView("captain", "captain", "CAPTAIN", "ACTIVE", Fixture.NOW));
            assertThat(f.teams.listMyTeams("captain")).containsExactly(team);
            expectCode("TEAM_LIMIT_REACHED", f::createTeam);
        }
    }

    @Test
    void concealsTeamFromOutsidersAndCaptainActionsFromMembers() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();

            expectCode("TEAM_NOT_FOUND", () -> f.teams.getTeam("legacy", teamId));
            f.join(teamId, "legacy");
            expectCode("TEAM_NOT_FOUND", () -> f.teams.updateTeam("legacy", teamId, new UpdateTeamRequest("Other", null)));
            expectCode("TEAM_NOT_FOUND", () -> f.teams.removeMember("legacy", teamId, "captain"));
            expectCode("TEAM_NOT_FOUND", () -> f.invitations.invite("legacy", teamId, new InviteMemberRequest("captain")));
            expectCode("TEAM_CAPTAIN_CANNOT_LEAVE", () -> f.teams.leaveTeam("captain", teamId));

            TeamSummary updated = f.teams.updateTeam("captain", teamId, new UpdateTeamRequest(null, "New description"));
            assertThat(updated.name()).isEqualTo("Robotics");
            assertThat(updated.description()).isEqualTo("New description");
            assertThat(f.teams.listMyTeams("legacy")).singleElement().extracting(TeamSummary::role).isEqualTo("MEMBER");
        }
    }

    @Test
    void removesMemberImmediatelyWhenTheyHaveNoTeamProjects() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();
            f.join(teamId, "legacy");
            assertThat(f.teams.leaveTeam("legacy", teamId)).isEqualTo(MemberRemovalOutcome.REMOVED);
            assertThat(f.teams.listMyTeams("legacy")).isEmpty();

            f.join(teamId, "legacy");
            assertThat(f.teams.removeMember("captain", teamId, "legacy")).isEqualTo(MemberRemovalOutcome.REMOVED);
            assertThat(f.store.findMember(teamId, "legacy")).isEmpty();
        }
    }

    @Test
    void defersRemovalWithTeamProjectsAndBlocksReinvitation() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();
            f.join(teamId, "legacy");
            f.insertTeamProject(teamId, "legacy");

            assertThat(f.teams.removeMember("captain", teamId, "legacy")).isEqualTo(MemberRemovalOutcome.REMOVING);
            assertThat(f.store.findMember(teamId, "legacy")).get().extracting(TeamMemberView::state).isEqualTo("REMOVING");
            assertThat(f.teams.listMyTeams("legacy")).isEmpty();
            expectCode("TEAM_NOT_FOUND", () -> f.teams.getTeam("legacy", teamId));
            expectCode("TEAM_MEMBER_REMOVING", () -> f.invitations.invite("captain", teamId, new InviteMemberRequest("legacy")));
        }
    }

    static void expectCode(String code, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOfSatisfying(ApiException.class,
            ex -> assertThat(ex.code()).isEqualTo(code));
    }

    static final class Fixture implements AutoCloseable {
        static final Instant NOW = Instant.parse("2026-12-09T10:00:00Z");
        private static final Timestamp TIMESTAMP = Timestamp.from(NOW);

        final JdbcStoreTestSupport db = JdbcStoreTestSupport.create();
        final JdbcTemplate jdbc = db.jdbc();
        final JdbcTeamStore store = new JdbcTeamStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
        final TeamService teams;
        final TeamInvitationService invitations;

        Fixture() {
            this(5, 5);
        }

        Fixture(int maxTeams, int maxMembers) {
            TeamProperties properties = new TeamProperties(maxTeams, maxMembers, 5, new TeamProperties.Material(8_388_608, 30, 67_108_864));
            Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
            teams = new TeamService(store, properties, clock);
            invitations = new TeamInvitationService(store, teams, properties, clock);
            insertUser("captain", null, true);
            insertUser("legacy", null, true);
            insertUser("registered", "member@example.test", true);
            insertUser("disabled", "disabled@example.test", false);
        }

        void insertUser(String id, String email, boolean enabled) {
            jdbc.update("""
                INSERT INTO app_user(id, username, password_hash, enabled, email, email_verified_at, created_at)
                VALUES (?, ?, 'hash', ?, ?, ?, ?)
                """, id, id, enabled, email, email == null ? null : TIMESTAMP, TIMESTAMP);
        }

        TeamSummary createTeam() {
            return teams.createTeam("captain", new CreateTeamRequest("Robotics", null));
        }

        void join(String teamId, String userId) {
            var invitation = invitations.invite("captain", teamId, new InviteMemberRequest(userId));
            invitations.acceptInvitation(userId, invitation.id());
        }

        void insertTeamProject(String teamId, String userId) {
            jdbc.update("""
                INSERT INTO team_task(id, team_id, title, description, template_id, created_by, created_at, updated_at)
                VALUES ('task', ?, 'Task', 'Description', 'java-maven', 'captain', ?, ?)
                """, teamId, TIMESTAMP, TIMESTAMP);
            jdbc.update("""
                INSERT INTO project(id, owner_id, name, state, workspace_revision, created_at, updated_at, team_id, team_task_id)
                VALUES ('project', ?, 'Project', 'READY', 0, ?, ?, ?, 'task')
                """, userId, TIMESTAMP, TIMESTAMP, teamId);
        }

        @Override
        public void close() {
            db.close();
        }
    }
}
