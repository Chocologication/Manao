package com.manao.poc4.team;

import static com.manao.poc4.team.DocumentParserSupport.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.team.JdbcTeamStore.TeamRow;
import com.manao.poc4.team.TeamContracts.TeamMaterialView;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

public final class TeamMaterialService {
    private static final Logger LOG = LoggerFactory.getLogger(TeamMaterialService.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String MATERIAL_VIEWS = """
        SELECT id, team_id, team_task_id, uploaded_by, filename, media_type, size_bytes, sha256,
               extracted_truncated, preview_json IS NOT NULL AS preview_available, created_at
        FROM team_material WHERE team_id = ?
        """;

    private final JdbcTeamStore teams;
    private final JdbcTemplate jdbc;
    private final TeamMaterialBlobStore blobs;
    private final TeamProperties.Material limits;
    private final Clock clock;

    public TeamMaterialService(JdbcTeamStore teams, JdbcTemplate jdbc, TeamMaterialBlobStore blobs,
                               TeamProperties properties, Clock clock) {
        this.teams = teams;
        this.jdbc = jdbc;
        this.blobs = blobs;
        this.limits = properties.material();
        this.clock = clock;
    }

    public TeamMaterialView upload(String captainId, String teamId, String teamTaskId, String originalFilename,
                                   byte[] bytes) {
        requireMember(captainId, teams.findTeam(teamId), true);
        requireSize(bytes == null ? 0 : bytes.length);
        return parseAndStore(captainId, teamId, teamTaskId, originalFilename, bytes);
    }

    TeamMaterialView upload(String captainId, String teamId, String teamTaskId, String originalFilename,
                            long size, UploadContent content) {
        requireMember(captainId, teams.findTeam(teamId), true);
        requireSize(size);
        byte[] bytes;
        try (var stream = content.open()) {
            bytes = stream.readNBytes(maxUploadBytes() + 1);
        } catch (IOException exception) {
            LOG.warn("team material rejected: code=TEAM_MATERIAL_PARSE_FAILED sizeBytes={} reason=upload stream read failed ({})",
                size, exception.getClass().getSimpleName());
            throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
        }
        requireSize(bytes.length);
        return parseAndStore(captainId, teamId, teamTaskId, originalFilename, bytes);
    }

    void requireUploadAccess(String captainId, String teamId) {
        requireMember(captainId, teams.findTeam(teamId), true);
    }

    private TeamMaterialView parseAndStore(String captainId, String teamId, String teamTaskId,
                                           String originalFilename, byte[] bytes) {
        String filename = cleanFilename(originalFilename);
        String taskId = optionalTaskId(teamTaskId);
        var parsed = DocumentParserSupport.parse(filename, bytes);
        String preview = parsed.previewJson();
        if (parsed.text().length() > DocumentParserSupport.MAX_TEXT
            || DocumentParserSupport.utf8Length(parsed.text()) > DocumentParserSupport.MAX_TEXT * 3
            || (preview != null && DocumentParserSupport.utf8Length(preview) > parsed.format().maxPreviewBytes)) {
            LOG.warn("team material rejected: code=TEAM_MATERIAL_PARSE_FAILED sizeBytes={} reason=extracted text or preview exceeded bounds",
                bytes.length);
            throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
        }
        String id = UUID.randomUUID().toString();
        String digest = sha256(bytes);
        return teams.inTransaction(() -> {
            requireMember(captainId, teams.lockTeam(teamId), true);
            requireTask(teamId, taskId);
            var quota = jdbc.queryForObject("""
                SELECT COUNT(*) AS files, COALESCE(SUM(size_bytes), 0) AS bytes
                FROM team_material WHERE team_id = ?
                """, (row, index) -> new Quota(row.getLong("files"), row.getLong("bytes")), teamId);
            if (quota.files() >= limits.maxFilesPerTeam() || bytes.length > limits.maxTotalBytesPerTeam() - quota.bytes()) {
                throw error("TEAM_MATERIAL_QUOTA_EXCEEDED", 409);
            }
            jdbc.update("""
                INSERT INTO team_material (id, team_id, team_task_id, uploaded_by, filename, media_type,
                    size_bytes, sha256, extracted_text, extracted_truncated, preview_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, teamId, taskId, captainId, filename, parsed.mediaType(), bytes.length, digest,
                parsed.text(), parsed.truncated(), preview, Timestamp.from(clock.instant()));
            blobs.put(id, bytes);
            return findMaterial(teamId, id);
        });
    }

    public List<TeamMaterialView> list(String userId, String teamId, String teamTaskId) {
        return teams.inTransaction(() -> {
            requireMember(userId, teams.lockTeam(teamId), false);
            String taskId = optionalTaskId(teamTaskId);
            String order = " ORDER BY created_at DESC, id DESC";
            if (taskId == null) {
                return jdbc.query(MATERIAL_VIEWS + order, TeamMaterialService::view, teamId);
            }
            requireTask(teamId, taskId);
            return jdbc.query(MATERIAL_VIEWS + " AND team_task_id = ?" + order, TeamMaterialService::view, teamId, taskId);
        });
    }

    public DownloadedMaterial download(String userId, String teamId, String materialId) {
        return teams.inTransaction(() -> {
            requireMember(userId, teams.lockTeam(teamId), false);
            TeamMaterialView material = findMaterial(teamId, materialId);
            byte[] body = blobs.load(material.id()).filter(bytes -> bytes.length == material.sizeBytes())
                .orElseThrow(() -> error("TEAM_MATERIAL_NOT_FOUND", 404));
            return new DownloadedMaterial(material.filename(), material.mediaType(), body);
        });
    }

    public JsonNode preview(String userId, String teamId, String materialId) {
        return teams.inTransaction(() -> {
            TeamRow team = teams.lockTeam(teamId).orElseThrow(() -> error("TEAM_NOT_FOUND", 404));
            requireMember(userId, Optional.of(team), false);
            var rows = jdbc.query("""
                SELECT filename, preview_json
                FROM team_material
                WHERE team_id = ? AND id = ?
                """, (row, index) -> new MaterialPreview(row.getString("filename"), row.getString("preview_json")),
                teamId, materialId);
            if (rows.isEmpty()) {
                throw error("TEAM_MATERIAL_NOT_FOUND", 404);
            }
            MaterialPreview material = rows.get(0);
            String filename = material.filename().toLowerCase(java.util.Locale.ROOT);
            boolean structured = filename.endsWith(".docx") || filename.endsWith(".xlsx");
            if (!structured || material.previewJson() == null || material.previewJson().isBlank()) {
                throw error("TEAM_MATERIAL_PREVIEW_UNSUPPORTED", 422);
            }
            try {
                JsonNode preview = JSON.readTree(material.previewJson());
                if (preview == null || !preview.isObject()) {
                    throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
                }
                return preview;
            } catch (ApiException exception) {
                throw exception;
            } catch (Exception exception) {
                throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
            }
        });
    }

    public void delete(String captainId, String teamId, String materialId) {
        teams.inTransaction(() -> {
            requireMember(captainId, teams.lockTeam(teamId), true);
            TeamMaterialView material = findMaterial(teamId, materialId);
            blobs.delete(material.id());
            jdbc.update("DELETE FROM team_material WHERE team_id = ? AND id = ?", teamId, material.id());
            return null;
        });
    }

    private void requireMember(String userId, Optional<TeamRow> candidate, boolean captainOnly) {
        TeamRow team = candidate.orElseThrow(() -> error("TEAM_NOT_FOUND", 404));
        var member = teams.findMember(team.id(), userId)
            .filter(row -> "ACTIVE".equals(row.state()))
            .orElseThrow(() -> error("TEAM_NOT_FOUND", 404));
        if (captainOnly && (!team.captainId().equals(userId) || !"CAPTAIN".equals(member.role()))) {
            throw error("TEAM_NOT_FOUND", 404);
        }
        TeamService.requireActive(team);
    }

    private void requireTask(String teamId, String taskId) {
        if (taskId != null && jdbc.queryForList("SELECT id FROM team_task WHERE team_id = ? AND id = ?",
            String.class, teamId, taskId).isEmpty()) {
            throw error("TEAM_TASK_NOT_FOUND", 404);
        }
    }

    private TeamMaterialView findMaterial(String teamId, String materialId) {
        return jdbc.query(MATERIAL_VIEWS + " AND id = ?", TeamMaterialService::view, teamId, materialId)
            .stream().findFirst().orElseThrow(() -> error("TEAM_MATERIAL_NOT_FOUND", 404));
    }

    private static TeamMaterialView view(ResultSet row, int index) throws SQLException {
        return new TeamMaterialView(row.getString("id"), row.getString("team_id"), row.getString("team_task_id"),
            row.getString("uploaded_by"), row.getString("filename"), row.getString("media_type"),
            row.getLong("size_bytes"), row.getString("sha256"), row.getBoolean("extracted_truncated"),
            row.getBoolean("preview_available"), row.getTimestamp("created_at").toInstant());
    }

    private void requireSize(long size) {
        if (size < 1 || size > maxUploadBytes()) {
            throw error("TEAM_MATERIAL_TOO_LARGE", 422);
        }
    }

    private int maxUploadBytes() {
        return Math.min(limits.maxBytes(), DocumentParserSupport.MAX_BYTES);
    }

    private static String optionalTaskId(String teamTaskId) {
        return teamTaskId == null || teamTaskId.isBlank() ? null : teamTaskId;
    }

    private static String cleanFilename(String original) {
        if (original == null) {
            LOG.warn("team material rejected: code=TEAM_MATERIAL_UNSUPPORTED reason=missing filename");
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        String filename = original.replace('\\', '/');
        filename = filename.substring(filename.lastIndexOf('/') + 1).replaceAll("\\p{Cntrl}", "_").strip();
        if (filename.isBlank() || filename.length() > 255) {
            LOG.warn("team material rejected: code=TEAM_MATERIAL_UNSUPPORTED reason=invalid filename length {}",
                filename.length());
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        return filename;
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is required", exception);
        }
    }

    @FunctionalInterface
    interface UploadContent {
        InputStream open() throws IOException;
    }

    public record DownloadedMaterial(String filename, String mediaType, byte[] body) {}

    private record Quota(long files, long bytes) {}

    private record MaterialPreview(String filename, String previewJson) {}
}
