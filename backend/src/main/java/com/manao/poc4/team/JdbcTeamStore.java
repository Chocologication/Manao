package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

public final class JdbcTeamStore {
    private static final String TEAM_SELECT = "SELECT id, name, description, captain_id, state, created_at, updated_at FROM team";
    private static final String MEMBER_SELECT = """
        SELECT m.user_id, u.username, m.role, m.state, m.joined_at
        FROM team_member m JOIN app_user u ON u.id = m.user_id
        """;
    private static final String SUMMARY_SELECT = """
        SELECT t.id, t.name, t.description, t.captain_id, m.role, t.state, t.created_at, t.updated_at,
            (SELECT COUNT(*) FROM team_member a WHERE a.team_id = t.id AND a.state = 'ACTIVE') AS member_count,
            (SELECT COUNT(*) FROM team_task k WHERE k.team_id = t.id) AS task_count,
            (SELECT COUNT(*) FROM team_material x WHERE x.team_id = t.id) AS material_count
        FROM team_member m JOIN team t ON t.id = m.team_id
        WHERE m.user_id = ? AND m.state = 'ACTIVE'
        """;
    private static final String INVITATION_SELECT = """
        SELECT i.id, i.team_id, t.name AS team_name, sender.username AS inviter_username,
            i.invitee_id, recipient.username AS invitee_username, i.state, i.created_at, i.responded_at
        FROM team_invitation i
        JOIN team t ON t.id = i.team_id
        JOIN app_user sender ON sender.id = i.inviter_id
        JOIN app_user recipient ON recipient.id = i.invitee_id
        """;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public JdbcTeamStore(JdbcTemplate jdbc, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(transactionManager);
        this.transactions.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    public <T> T inTransaction(Supplier<T> work) {
        return transactions.execute(status -> work.get());
    }

    public Optional<TeamRow> findTeam(String teamId) {
        return jdbc.query(TEAM_SELECT + " WHERE id = ?", JdbcTeamStore::teamRow, teamId).stream().findFirst();
    }

    public Optional<TeamRow> lockTeam(String teamId) {
        return jdbc.query(TEAM_SELECT + " WHERE id = ? FOR UPDATE", JdbcTeamStore::teamRow, teamId).stream().findFirst();
    }

    public Optional<TeamMemberView> findMember(String teamId, String userId) {
        return jdbc.query(MEMBER_SELECT + "WHERE m.team_id = ? AND m.user_id = ?",
            JdbcTeamStore::memberView, teamId, userId).stream().findFirst();
    }

    boolean lockEnabledUser(String userId) {
        return !jdbc.queryForList("SELECT id FROM app_user WHERE id = ? AND enabled = TRUE FOR UPDATE",
            String.class, userId).isEmpty();
    }

    int countTeamsByCaptain(String captainId) {
        return count("SELECT COUNT(*) FROM team WHERE captain_id = ?", captainId);
    }

    void insertTeam(TeamRow team) {
        jdbc.update("""
            INSERT INTO team(id, name, description, captain_id, state, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """, team.id(), team.name(), team.description(), team.captainId(), team.state(),
            Timestamp.from(team.createdAt()), Timestamp.from(team.updatedAt()));
    }

    void updateTeam(String teamId, String name, String description, Instant now) {
        jdbc.update("UPDATE team SET name = ?, description = ?, updated_at = ? WHERE id = ?",
            name, description, Timestamp.from(now), teamId);
    }

    void requestDisband(String teamId, Instant now) {
        jdbc.update("""
            UPDATE team SET state = 'DISBANDING', disband_requested_at = ?, updated_at = ?
            WHERE id = ? AND state = 'ACTIVE'
            """, Timestamp.from(now), Timestamp.from(now), teamId);
        jdbc.update("""
            UPDATE team_invitation SET state = 'CANCELLED', responded_at = ?
            WHERE team_id = ? AND state = 'PENDING'
            """, Timestamp.from(now), teamId);
    }

    List<TeamSummary> listTeams(String userId) {
        return jdbc.query(SUMMARY_SELECT + "ORDER BY t.created_at DESC, t.id DESC",
            JdbcTeamStore::summary, userId);
    }

    Optional<TeamSummary> findSummary(String teamId, String userId) {
        return jdbc.query(SUMMARY_SELECT + "AND t.id = ?", JdbcTeamStore::summary, userId, teamId)
            .stream().findFirst();
    }

    List<TeamMemberView> listMembers(String teamId) {
        return jdbc.query(MEMBER_SELECT + "WHERE m.team_id = ? ORDER BY m.role, m.joined_at, m.user_id",
            JdbcTeamStore::memberView, teamId);
    }

    int countActiveMembers(String teamId) {
        return count("SELECT COUNT(*) FROM team_member WHERE team_id = ? AND state = 'ACTIVE'", teamId);
    }

    void insertMember(String teamId, String userId, String role, Instant now) {
        jdbc.update("""
            INSERT INTO team_member(team_id, user_id, role, state, joined_at)
            VALUES (?, ?, ?, 'ACTIVE', ?)
            """, teamId, userId, role, Timestamp.from(now));
    }

    void deleteMember(String teamId, String userId) {
        jdbc.update("DELETE FROM team_member WHERE team_id = ? AND user_id = ? AND role = 'MEMBER'", teamId, userId);
    }

    void markMemberRemoving(String teamId, String userId, Instant now) {
        jdbc.update("""
            UPDATE team_member SET state = 'REMOVING', removal_requested_at = ?
            WHERE team_id = ? AND user_id = ? AND role = 'MEMBER' AND state = 'ACTIVE'
            """, Timestamp.from(now), teamId, userId);
    }

    boolean hasMemberProjects(String teamId, String userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM project WHERE team_id = ? AND owner_id = ?)",
            Boolean.class, teamId, userId));
    }

    int countTeamProjects(String teamId) {
        return count("SELECT COUNT(*) FROM project WHERE team_id = ?", teamId);
    }

    Optional<String> findEnabledUserByUsername(String username) {
        return jdbc.queryForList("SELECT id FROM app_user WHERE username = ? AND enabled = TRUE",
            String.class, username).stream().findFirst();
    }

    Optional<String> findEnabledUserByEmail(String email) {
        return jdbc.queryForList("SELECT id FROM app_user WHERE email = ? AND enabled = TRUE",
            String.class, email).stream().findFirst();
    }

    boolean isEnabledUser(String userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM app_user WHERE id = ? AND enabled = TRUE)", Boolean.class, userId));
    }

    boolean hasPendingInvitation(String teamId, String userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM team_invitation WHERE team_id = ? AND invitee_id = ? AND pending_marker = 1)
            """, Boolean.class, teamId, userId));
    }

    int countPendingInvitations(String teamId) {
        return count("SELECT COUNT(*) FROM team_invitation WHERE team_id = ? AND state = 'PENDING'", teamId);
    }

    void insertInvitation(String id, String teamId, String inviterId, String inviteeId, Instant now) {
        jdbc.update("""
            INSERT INTO team_invitation(id, team_id, inviter_id, invitee_id, state, created_at)
            VALUES (?, ?, ?, ?, 'PENDING', ?)
            """, id, teamId, inviterId, inviteeId, Timestamp.from(now));
    }

    Optional<TeamInvitationView> findInvitation(String teamId, String invitationId) {
        return jdbc.query(INVITATION_SELECT + "WHERE i.team_id = ? AND i.id = ?",
            JdbcTeamStore::invitationView, teamId, invitationId).stream().findFirst();
    }

    Optional<String> findInvitationTeamForInvitee(String invitationId, String userId) {
        return jdbc.queryForList("SELECT team_id FROM team_invitation WHERE id = ? AND invitee_id = ?",
            String.class, invitationId, userId).stream().findFirst();
    }

    List<TeamInvitationView> listPendingTeamInvitations(String teamId) {
        return jdbc.query(INVITATION_SELECT + "WHERE i.team_id = ? AND i.state = 'PENDING' ORDER BY i.created_at DESC, i.id DESC",
            JdbcTeamStore::invitationView, teamId);
    }

    List<TeamInvitationView> listPendingUserInvitations(String userId) {
        return jdbc.query(INVITATION_SELECT + """
            WHERE i.invitee_id = ? AND i.state = 'PENDING' AND t.state = 'ACTIVE'
            ORDER BY i.created_at DESC, i.id DESC
            """, JdbcTeamStore::invitationView, userId);
    }

    void respondToInvitation(String teamId, String invitationId, String state, Instant now) {
        jdbc.update("""
            UPDATE team_invitation SET state = ?, responded_at = ?
            WHERE team_id = ? AND id = ? AND state = 'PENDING'
            """, state, Timestamp.from(now), teamId, invitationId);
    }

    void cancelMemberInvitations(String teamId, String userId, Instant now) {
        jdbc.update("""
            UPDATE team_invitation SET state = 'CANCELLED', responded_at = ?
            WHERE team_id = ? AND invitee_id = ? AND pending_marker = 1
            """, Timestamp.from(now), teamId, userId);
    }

    private int count(String sql, String id) {
        return jdbc.queryForObject(sql, Integer.class, id);
    }

    private static TeamRow teamRow(ResultSet row, int index) throws SQLException {
        return new TeamRow(row.getString("id"), row.getString("name"), row.getString("description"),
            row.getString("captain_id"), row.getString("state"), instant(row, "created_at"), instant(row, "updated_at"));
    }

    private static TeamSummary summary(ResultSet row, int index) throws SQLException {
        return new TeamSummary(row.getString("id"), row.getString("name"), row.getString("description"),
            row.getString("captain_id"), row.getString("role"), row.getString("state"),
            row.getInt("member_count"), row.getInt("task_count"), row.getInt("material_count"),
            instant(row, "created_at"), instant(row, "updated_at"));
    }

    private static TeamMemberView memberView(ResultSet row, int index) throws SQLException {
        return new TeamMemberView(row.getString("user_id"), row.getString("username"), row.getString("role"),
            row.getString("state"), instant(row, "joined_at"));
    }

    private static TeamInvitationView invitationView(ResultSet row, int index) throws SQLException {
        return new TeamInvitationView(row.getString("id"), row.getString("team_id"), row.getString("team_name"),
            row.getString("inviter_username"), row.getString("invitee_id"), row.getString("invitee_username"),
            row.getString("state"), instant(row, "created_at"), instant(row, "responded_at"));
    }

    private static Instant instant(ResultSet row, String name) throws SQLException {
        Timestamp value = row.getTimestamp(name);
        return value == null ? null : value.toInstant();
    }

    public record TeamRow(String id, String name, String description, String captainId, String state,
                          Instant createdAt, Instant updatedAt) {}
}
