package com.manao.poc4.share;

import com.manao.poc4.team.TeamActivityGuard;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** Independent snapshot persistence. Source project/run identifiers deliberately have no FK. */
public final class JdbcRunShareStore {
    private static final String RECEIPT_SELECT = "SELECT id,title,source_project_name,token,created_at,expires_at,"
        + "request_digest,CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' "
        + "WHEN expires_at<=UTC_TIMESTAMP(6) THEN 'EXPIRED' ELSE 'ACTIVE' END AS status FROM run_share ";
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final TeamActivityGuard teamActivity;

    public JdbcRunShareStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.teamActivity = new TeamActivityGuard(jdbc);
        this.transaction = new TransactionTemplate(
            new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource())));
        this.transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    public record NewShare(String id, String ownerId, String sourceProjectId, String sourceRunId,
        String sourceProjectName, String token, String title, String description,
        String runSnapshotJson, String logText, String requestId, String requestDigest) {}

    public record StoredShare(String id, String ownerId, String sourceProjectId, String sourceRunId,
        String sourceProjectName, String token, String title, String description,
        String runSnapshotJson, String logText, Instant createdAt, Instant expiresAt,
        Instant revokedAt, String requestId, String requestDigest) {}

    record LockedProject(String id, String name, String state) {}

    /** Small durable receipt: source rows and reclaimed snapshot bodies are never needed for retries. */
    public record ShareReceipt(String id, String title, String sourceProjectName, String token,
        Instant createdAt, Instant expiresAt, String status, String requestDigest) {}

    public <T> T inProjectTransaction(String ownerId, String projectId,
                                     Function<Optional<LockedProject>, T> action) {
        return transaction.execute(status -> {
            var projects = jdbc.query("SELECT id,name,state FROM project WHERE id=? AND owner_id=? FOR UPDATE",
                (rs, row) -> new LockedProject(rs.getString("id"), rs.getString("name"), rs.getString("state")),
                projectId, ownerId);
            // A retry must check its receipt even when deletion already removed the source project.
            return action.apply(projects.stream().findFirst());
        });
    }

    public Optional<ShareReceipt> findReceiptByRequest(String ownerId, String requestId) {
        return jdbc.query(RECEIPT_SELECT + "WHERE owner_id=? AND request_id=?",
            (rs, row) -> receipt(rs), ownerId, requestId).stream().findFirst();
    }

    void requireActiveSourceProject(String projectId) {
        teamActivity.requireProjectTeamActive(projectId);
    }

    public Optional<ShareReceipt> findActive(String ownerId, String runId) {
        return jdbc.query(RECEIPT_SELECT + "WHERE owner_id=? AND source_run_id=? "
                + "AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6) LIMIT 1",
            (rs, row) -> receipt(rs), ownerId, runId).stream().findFirst();
    }

    private static ShareReceipt receipt(ResultSet rs) throws SQLException {
        return new ShareReceipt(rs.getString("id"), rs.getString("title"), rs.getString("source_project_name"),
            rs.getString("token"), utcInstant(rs, "created_at"), utcInstant(rs, "expires_at"),
            rs.getString("status"), rs.getString("request_digest"));
    }

    public void insert(NewShare share) {
        transaction.executeWithoutResult(status -> {
            LocalDateTime createdAt = jdbc.queryForObject("SELECT UTC_TIMESTAMP(6)", LocalDateTime.class);
            jdbc.update("INSERT INTO run_share(id,owner_id,source_project_id,source_run_id,source_project_name,"
                    + "token,title,description,run_snapshot_json,log_text,created_at,expires_at,request_id,request_digest) "
                    + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                share.id(), share.ownerId(), share.sourceProjectId(), share.sourceRunId(),
                share.sourceProjectName(), share.token(), share.title(), share.description(),
                share.runSnapshotJson(), share.logText(), createdAt, createdAt.plusHours(72),
                share.requestId(), share.requestDigest());
        });
    }

    /** Retained request receipts remain readable after source deletion or content reclamation. */
    public Optional<StoredShare> findByRequest(String ownerId, String requestId) {
        var rows = jdbc.query("SELECT id,owner_id,source_project_id,source_run_id,source_project_name,"
                + "token,title,description,run_snapshot_json,log_text,created_at,expires_at,revoked_at,"
                + "request_id,request_digest FROM run_share WHERE owner_id=? AND request_id=?",
            (rs, row) -> new StoredShare(rs.getString("id"), rs.getString("owner_id"),
                rs.getString("source_project_id"), rs.getString("source_run_id"),
                rs.getString("source_project_name"), rs.getString("token"), rs.getString("title"),
                rs.getString("description"), rs.getString("run_snapshot_json"), rs.getString("log_text"),
                utcInstant(rs, "created_at"), utcInstant(rs, "expires_at"), utcInstant(rs, "revoked_at"),
                rs.getString("request_id"), rs.getString("request_digest")),
            ownerId, requestId);
        return rows.stream().findFirst();
    }

    /** One statement supplies both the permission clock and only the permitted body. */
    public Optional<PublicRow> findPublic(String token) {
        // Team state fences public access as soon as Step 0 commits, while Phase A purges the body.
        String effectiveRevocation = "COALESCE(s.revoked_at, CASE WHEN NOT "
            + TeamActivityGuard.ACTIVE_PROJECT + " THEN UTC_TIMESTAMP(6) END)";
        String active = effectiveRevocation + " IS NULL AND s.expires_at>UTC_TIMESTAMP(6)";
        return jdbc.query("SELECT s.title,s.created_at,s.expires_at," + effectiveRevocation + " AS revoked_at,"
                + "UTC_TIMESTAMP(6) AS database_now,"
                + "CASE WHEN " + active + " THEN s.description END AS description,"
                + "CASE WHEN " + active + " THEN s.run_snapshot_json END AS run_snapshot_json,"
                + "CASE WHEN " + active + " THEN s.log_text END AS log_text FROM run_share s "
                + "LEFT JOIN project p ON p.id=s.source_project_id AND p.owner_id=s.owner_id WHERE s.token=?",
            (rs, row) -> new PublicRow(rs.getString("title"), rs.getString("description"),
                utcInstant(rs, "created_at"), utcInstant(rs, "expires_at"), utcInstant(rs, "revoked_at"),
                utcInstant(rs, "database_now"), rs.getString("run_snapshot_json"), rs.getString("log_text")), token)
            .stream().findFirst();
    }

    public record PublicRow(String title, String description, Instant createdAt, Instant expiresAt,
        Instant revokedAt, Instant databaseNow, String runSnapshotJson, String logText) {}

    public List<ShareReceipt> listMine(String ownerId, int limit, Instant beforeTime, String beforeId) {
        // No snapshot or request digest is loaded for owner pagination.
        String select = "SELECT id,title,source_project_name,token,created_at,expires_at,"
            + "CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' WHEN expires_at<=UTC_TIMESTAMP(6) "
            + "THEN 'EXPIRED' ELSE 'ACTIVE' END AS status FROM run_share WHERE owner_id=? ";
        org.springframework.jdbc.core.RowMapper<ShareReceipt> mapper = (rs, row) -> new ShareReceipt(
            rs.getString("id"), rs.getString("title"), rs.getString("source_project_name"), rs.getString("token"),
            utcInstant(rs, "created_at"), utcInstant(rs, "expires_at"), rs.getString("status"), null);
        if (beforeTime == null) return jdbc.query(select + "ORDER BY created_at DESC,id DESC LIMIT ?", mapper, ownerId, limit);
        LocalDateTime time = LocalDateTime.ofInstant(beforeTime, ZoneOffset.UTC);
        return jdbc.query(select + "AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?",
            mapper, ownerId, time, time, beforeId, limit);
    }

    public boolean revoke(String ownerId, String shareId) {
        return Boolean.TRUE.equals(transaction.execute(status -> {
            var owned = jdbc.query("SELECT id FROM run_share WHERE id=? AND owner_id=? FOR UPDATE",
                (rs, row) -> rs.getString(1), shareId, ownerId);
            if (owned.isEmpty()) return false;
            jdbc.update("UPDATE run_share SET revoked_at=CASE WHEN revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6) "
                + "THEN UTC_TIMESTAMP(6) ELSE revoked_at END,log_text=NULL,description=NULL,run_snapshot_json=NULL WHERE id=? AND owner_id=?",
                shareId, ownerId);
            return true;
        }));
    }

    public int purgeExpiredContent() {
        return jdbc.update("UPDATE run_share SET log_text=NULL,description=NULL,run_snapshot_json=NULL "
            + "WHERE expires_at<=UTC_TIMESTAMP(6) AND (log_text IS NOT NULL OR description IS NOT NULL OR run_snapshot_json IS NOT NULL)");
    }

    public void revokeAndPurgeByProjects(Collection<String> projectIds) {
        if (projectIds.isEmpty()) return;
        var ids = List.copyOf(projectIds);
        String placeholders = String.join(",", Collections.nCopies(ids.size(), "?"));
        jdbc.update("UPDATE run_share SET revoked_at=COALESCE(revoked_at,UTC_TIMESTAMP(6)),"
            + "log_text=NULL,description=NULL,run_snapshot_json=NULL WHERE source_project_id IN ("
            + placeholders + ")", ids.toArray());
    }

    private static Instant utcInstant(ResultSet rs, String column) throws SQLException {
        LocalDateTime value = rs.getObject(column, LocalDateTime.class);
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }
}
