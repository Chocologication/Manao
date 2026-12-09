package com.manao.poc4.team;

import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;

public final class JdbcTeamMaterialBlobStore implements TeamMaterialBlobStore {
    private final JdbcTemplate jdbc;

    public JdbcTeamMaterialBlobStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void put(String materialId, byte[] body) {
        jdbc.update("INSERT INTO team_material_blob (material_id, body) VALUES (?, ?)", materialId, body);
    }

    @Override
    public Optional<byte[]> load(String materialId) {
        return jdbc.query("""
            SELECT body FROM team_material_blob
            WHERE material_id = ? AND OCTET_LENGTH(body) BETWEEN 1 AND ?
            """, (row, index) -> row.getBytes("body"), materialId, DocumentParserSupport.MAX_BYTES)
            .stream().findFirst();
    }

    @Override
    public void delete(String materialId) {
        jdbc.update("DELETE FROM team_material_blob WHERE material_id = ?", materialId);
    }

    @Override
    public void deleteAllForTeam(String teamId) {
        jdbc.update("""
            DELETE b FROM team_material_blob b JOIN team_material m ON m.id = b.material_id WHERE m.team_id = ?
            """, teamId);
    }
}
