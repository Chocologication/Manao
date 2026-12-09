package com.manao.poc4.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class TeamUpgradeMigrationTest {
    @Test
    void version22UpgradePreservesPersonalDataAndAddsTeamProjectScopes() {
        try (var database = JdbcStoreTestSupport.createAtVersion("22")) {
            var jdbc = database.jdbc();
            var now = Timestamp.from(Instant.parse("2026-12-09T01:02:03.123456Z"));
            jdbc.update("""
                INSERT INTO app_user(id, username, password_hash, created_at)
                VALUES ('owner', 'upgrade-owner', 'preserved-hash', ?)
                """, now);
            jdbc.update("""
                INSERT INTO project(id, owner_id, name, state, workspace_revision, created_at, updated_at)
                VALUES ('personal-project', 'owner', '原项目', 'READY', 3, ?, ?)
                """, now, now);
            jdbc.update("""
                INSERT INTO run(id, project_id, requested_revision, state, policy_json, fencing_token, created_at, updated_at)
                VALUES ('run', 'personal-project', 3, 'SUCCEEDED', ?, 1, ?, ?)
                """, "{\"runtime\":{\"javaMajor\":17,\"mavenMajor\":3},\"executionKind\":\"TASK\"}", now, now);
            jdbc.update("""
                INSERT INTO run_share(id, owner_id, source_project_id, source_run_id, source_project_name,
                    token, title, description, run_snapshot_json, log_text, created_at, expires_at, request_id, request_digest)
                VALUES ('share', 'owner', 'personal-project', 'run', '原项目',
                    ?, '运行分享', 'preserved description', '{}', 'preserved logs', ?, ?, 'share-request', ?)
                """, "t".repeat(43), now, Timestamp.from(now.toInstant().plusSeconds(3600)), "b".repeat(64));

            Map<String, List<Map<String, Object>>> before = new LinkedHashMap<>();
            for (String table : List.of("app_user", "run", "run_share")) {
                before.put(table, jdbc.queryForList("SELECT * FROM " + table));
            }
            var projectBefore = jdbc.queryForMap("SELECT * FROM project WHERE id='personal-project'");
            var historyBefore = jdbc.queryForList("""
                SELECT version, checksum, success FROM flyway_schema_history ORDER BY installed_rank
                """);

            database.migrateToLatest();

            database.assertAtLatestMigration();
            for (var entry : before.entrySet()) {
                assertThat(jdbc.queryForList("SELECT * FROM " + entry.getKey())).isEqualTo(entry.getValue());
            }
            assertThat(jdbc.queryForList("""
                SELECT version, checksum, success FROM flyway_schema_history
                WHERE CAST(version AS UNSIGNED) <= 22 ORDER BY installed_rank
                """)).isEqualTo(historyBefore);
            assertThat(jdbc.queryForList("SELECT * FROM project")).singleElement().satisfies(row -> {
                assertThat(row).containsAllEntriesOf(projectBefore).containsEntry("name_scope", "P");
                assertThat(row).containsEntry("team_id", null).containsEntry("team_task_id", null);
            });
            assertThat(jdbc.queryForObject("""
                SELECT EXTRA FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='project' AND COLUMN_NAME='name_scope'
                """, String.class)).contains("VIRTUAL GENERATED");
            assertThat(jdbc.queryForList("""
                SELECT COLUMN_NAME FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='run_share' AND INDEX_NAME='ix_run_share_source_project'
                ORDER BY SEQ_IN_INDEX
                """, String.class)).containsExactly("source_project_id");
            for (String table : List.of("team", "team_member", "team_invitation", "team_task",
                    "team_material", "team_material_blob")) {
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class)).as(table).isZero();
            }

            jdbc.update("""
                INSERT INTO team(id, name, captain_id, state, created_at, updated_at)
                VALUES ('team-a', 'Team A', 'owner', 'ACTIVE', ?, ?)
                """, now, now);
            jdbc.update("""
                INSERT INTO team_task(id, team_id, title, description, template_id, created_by, created_at, updated_at)
                VALUES ('task-a', 'team-a', 'Task A', 'description', 'template', 'owner', ?, ?)
                """, now, now);
            jdbc.update("""
                INSERT INTO project(id, owner_id, name, state, created_at, updated_at, team_id, team_task_id)
                VALUES ('team-project', 'owner', '原项目', 'READY', ?, ?, 'team-a', 'task-a')
                """, now, now);
            assertThat(jdbc.queryForObject(
                "SELECT name_scope FROM project WHERE id='team-project'", String.class)).isEqualTo("T:task-a");
        }
    }
}
