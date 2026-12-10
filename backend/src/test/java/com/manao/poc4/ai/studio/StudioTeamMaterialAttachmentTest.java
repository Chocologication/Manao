package com.manao.poc4.ai.studio;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.log.RunLogService;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.team.DocumentParserSupport;
import com.manao.poc4.run.RunStore;
import com.manao.poc4.workspace.WorkspaceService;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class StudioTeamMaterialAttachmentTest {
    @Test
    void detectsExcelWorkbooksForAssistantAttachments() {
        byte[] workbookHeader = { 'P', 'K', 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
        assertThat(StudioAttachments.detect(workbookHeader, "research.xlsx"))
            .isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    @Test
    void mapsBusySpreadsheetParserToTheAssistantBusyError() {
        try (var fixture = new Fixture()) {
            assertThat(DocumentParserSupport.tryAcquire()).isTrue();
            assertThat(DocumentParserSupport.tryAcquire()).isTrue();
            try {
                byte[] bytes = { 'P', 'K', 3, 4, 0, 0, 0, 0 };
                assertThatThrownBy(() -> fixture.attachments.upload("owner", "personal-project",
                    new StudioContracts.Upload("busy.xlsx", "application/octet-stream", Base64.getEncoder().encodeToString(bytes))))
                    .isInstanceOfSatisfying(ApiException.class, error -> {
                        assertThat(error.code()).isEqualTo("AI_BUSY");
                        assertThat(error.status()).isEqualTo(429);
                    });
            } finally {
                DocumentParserSupport.release();
                DocumentParserSupport.release();
            }
        }
    }

    @Test
    void readsPersistedAttachmentTextInBoundedPagesAndHidesForeignIds() {
        try (var fixture = new Fixture()) {
            String text = "line\n".repeat(2100);
            fixture.insertAttachment("attachment-a", "team-project", text, new byte[]{1, 2, 3}, null);

            var first = fixture.attachments.readExtractedText("owner", "team-project", "attachment-a", 0, 8000);
            var second = fixture.attachments.readExtractedText("owner", "team-project", "attachment-a", 8000, 8000);

            assertThat(first.path("totalChars").asInt()).isEqualTo(text.length());
            assertThat(first.path("content").asText()).hasSize(8000);
            assertThat(first.path("hasMore").asBoolean()).isTrue();
            assertThat(second.path("content").asText()).isEqualTo(text.substring(8000));
            assertThat(second.path("hasMore").asBoolean()).isFalse();
            assertThatThrownBy(() -> fixture.attachments.readExtractedText("other", "team-project", "attachment-a", 0, 8000))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
        }
    }

    @Test
    void pagedAttachmentReadsProjectOnlyTextMetadataAndNeverSelectTheBodyBlob() {
        try (var fixture = new Fixture()) {
            fixture.insertAttachment("attachment-a", "team-project", "paged text", new byte[]{1, 2, 3}, null);
            var jdbc = org.mockito.Mockito.spy(fixture.jdbc);
            var store = new StudioStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
            var attachments = new StudioAttachments(store, jdbc);

            var page = attachments.readExtractedText("owner", "team-project", "attachment-a", 0, 8000);

            assertThat(page.path("content").asText()).isEqualTo("paged text");
            var sql = org.mockito.ArgumentCaptor.forClass(String.class);
            org.mockito.Mockito.verify(jdbc).query(sql.capture(), org.mockito.ArgumentMatchers.any(
                    org.springframework.jdbc.core.RowMapper.class), org.mockito.ArgumentMatchers.eq("attachment-a"),
                org.mockito.ArgumentMatchers.eq("owner"), org.mockito.ArgumentMatchers.eq("team-project"));
            assertThat(sql.getValue()).contains("SELECT id, filename, media_type, extracted_text, truncated")
                .doesNotContain("body");
        }
    }

    @Test
    void registersChatReadAttachmentForPagedReadsAndHidesMissingOrForeignAttachments() {
        try (var fixture = new Fixture()) {
            var imported = fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-a");
            var reads = new StudioReadTools(org.mockito.Mockito.mock(WorkspaceService.class),
                org.mockito.Mockito.mock(RunStore.class), org.mockito.Mockito.mock(RunLogService.class), fixture.attachments);
            var args = StudioStore.JSON.createObjectNode().put("attachmentId", imported.id()).put("offset", 0).put("limit", 8);

            var page = reads.invoke("owner", "team-project", "read_attachment", args);

            assertThat(page.path("content").asText()).isEqualTo("Team mat");
            assertThat(page.path("totalChars").asInt()).isEqualTo(fixture.materialText.length());
            assertThatThrownBy(() -> reads.invoke("owner", "team-project", "read_attachment",
                StudioStore.JSON.createObjectNode().put("attachmentId", "missing")))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
            assertThatThrownBy(() -> reads.invoke("owner", "personal-project", "read_attachment",
                StudioStore.JSON.createObjectNode().put("attachmentId", imported.id())))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
            assertThatThrownBy(() -> reads.invoke("owner", "team-project", "read_attachment",
                StudioStore.JSON.createObjectNode().put("attachmentId", imported.id()).put("offset", -1)))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("VALIDATION_ERROR"));
        }
    }

    @Test
    void importsOnlySameTeamMaterialAndKeepsTheCopiedSnapshotAfterSourceDeletion() {
        try (var fixture = new Fixture()) {
            var imported = fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-a");

            assertThat(fixture.jdbc.queryForObject("SELECT source_team_material_id FROM assistant_attachment WHERE id=?", String.class, imported.id()))
                .isEqualTo("material-a");
            assertThat(fixture.jdbc.queryForObject("SELECT body FROM assistant_attachment WHERE id=?", byte[].class, imported.id()))
                .containsExactly(fixture.materialBytes);
            assertThat(fixture.attachments.get("owner", "team-project", imported.id()).text()).isEqualTo(fixture.materialText);
            assertThat(imported.mediaType()).isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("owner", "personal-project", "material-a"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-b"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("stranger", "team-project", "material-b"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("ENTRY_NOT_FOUND"));
            fixture.jdbc.update("DELETE FROM team_material WHERE id=?", "material-a");
            assertThat(fixture.attachments.get("owner", "team-project", imported.id()).text()).isEqualTo(fixture.materialText);
        }
    }

    @Test
    void importControllerMapsCreatedStrictJsonNotFoundAndInactiveTeamStatuses() throws Exception {
        try (var fixture = new Fixture()) {
            var store = new StudioStore(fixture.jdbc, new DataSourceTransactionManager(fixture.jdbc.getDataSource()));
            var controller = new StudioController(store, org.mockito.Mockito.mock(StudioService.class),
                org.mockito.Mockito.mock(StudioModelStore.class), fixture.attachments,
                org.mockito.Mockito.mock(StudioApply.class), org.mockito.Mockito.mock(com.manao.poc4.auth.UserStore.class));
            MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler()).build();
            var owner = new TestingAuthenticationToken("owner", null, "ROLE_USER");
            String endpoint = "/api/v1/projects/team-project/assistant/attachments/from-team-material";

            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(endpoint)
                    .principal(owner).contentType("application/json").content("{\"materialId\":\"material-a\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isCreated())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.name").value("source.xlsx"));
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(endpoint)
                    .principal(owner).contentType("application/json")
                    .content("{\"materialId\":\"material-a\",\"extra\":true}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isUnprocessableEntity())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("VALIDATION_ERROR"));
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                    "/api/v1/projects/personal-project/assistant/attachments/from-team-material")
                    .principal(owner).contentType("application/json").content("{\"materialId\":\"material-a\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(endpoint)
                    .principal(owner).contentType("application/json").content("{\"materialId\":\"material-b\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());

            fixture.jdbc.update("UPDATE team SET state='DISBANDING' WHERE id='team-a'");
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(endpoint)
                    .principal(owner).contentType("application/json").content("{\"materialId\":\"material-a\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isConflict())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("TEAM_DISBANDING"));
            fixture.jdbc.update("UPDATE team SET state='ACTIVE' WHERE id='team-a'");
            fixture.jdbc.update("UPDATE team_member SET state='REMOVING' WHERE team_id='team-a' AND user_id='owner'");
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(endpoint)
                    .principal(owner).contentType("application/json").content("{\"materialId\":\"material-a\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isConflict())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("TEAM_MEMBER_REMOVING"));
        }
    }

    @Test
    void enforcesTheExistingPerOwnerAttachmentQuota() {
        try (var fixture = new Fixture()) {
            for (int index = 0; index < 16; index++) {
                String id = UUID.randomUUID().toString();
                fixture.jdbc.update("""
                    INSERT INTO assistant_attachment(id,owner_id,project_id,filename,media_type,body,extracted_text,
                        truncated,source_team_material_id,created_at)
                    VALUES (?,?,?,'existing.xlsx','application/octet-stream',REPEAT('x',8388608),'',FALSE,NULL,?)
                    """, id, "owner", "team-project", Timestamp.from(Instant.now()));
            }

            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-a"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("FILE_TOO_LARGE"));
            assertThat(fixture.jdbc.queryForObject("SELECT COUNT(*) FROM assistant_attachment WHERE owner_id='owner'", Integer.class))
                .isEqualTo(16);
        }
    }

    @Test
    void v24SourceDeletionKeepsSnapshotAndProjectDeletionCascadesIt()
        throws Exception {
        try (var database = JdbcStoreTestSupport.createAtVersion("23")) {
            var jdbc = database.jdbc();
            var now = Timestamp.from(Instant.now());
            jdbc.update("INSERT INTO app_user(id,username,password_hash,created_at) VALUES ('owner','v24-owner','unused',?)", now);
            jdbc.update("INSERT INTO app_user(id,username,password_hash,created_at) VALUES ('captain','v24-captain','unused',?)", now);
            jdbc.update("INSERT INTO team(id,name,description,captain_id,state,created_at,updated_at) VALUES ('team','V24','', 'captain','ACTIVE',?,?)", now, now);
            jdbc.update("INSERT INTO team_member(team_id,user_id,role,state,joined_at) VALUES ('team','captain','CAPTAIN','ACTIVE',?)", now);
            jdbc.update("INSERT INTO team_member(team_id,user_id,role,state,joined_at) VALUES ('team','owner','MEMBER','ACTIVE',?)", now);
            jdbc.update("INSERT INTO team_task(id,team_id,title,description,template_id,created_by,created_at,updated_at) VALUES ('task','team','Task','Description','java-console','captain',?,?)", now, now);
            jdbc.update("INSERT INTO project(id,owner_id,name,state,workspace_revision,created_at,updated_at,team_id,team_task_id) VALUES ('project','owner','Project','READY',0,?,?,'team','task')", now, now);
            byte[] sourceBytes = "snapshot bytes".getBytes(StandardCharsets.UTF_8);
            jdbc.update("INSERT INTO team_material(id,team_id,uploaded_by,filename,media_type,size_bytes,sha256,extracted_text,created_at) VALUES ('material','team','captain','source.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',?,?,?,?)",
                sourceBytes.length, HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(sourceBytes)), "snapshot text", now);
            jdbc.update("INSERT INTO team_material_blob(material_id,body) VALUES ('material',?)", sourceBytes);

            database.migrateToLatest();

            assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='assistant_attachment'
                    AND INDEX_NAME='ix_assistant_attachment_source_material'
                """, Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='assistant_attachment'
                    AND COLUMN_NAME='source_team_material_id' AND REFERENCED_TABLE_NAME IS NOT NULL
                """, Integer.class)).isZero();
            var attachments = new StudioAttachments(new StudioStore(jdbc,
                new DataSourceTransactionManager(jdbc.getDataSource())), jdbc);
            var imported = attachments.importFromTeamMaterial("owner", "project", "material");
            jdbc.update("DELETE FROM team_material WHERE id='material'");

            assertThat(jdbc.queryForObject("SELECT source_team_material_id FROM assistant_attachment WHERE id=?", String.class, imported.id()))
                .isEqualTo("material");
            assertThat(attachments.get("owner", "project", imported.id()).text()).isEqualTo("snapshot text");
            var retained = jdbc.queryForMap("SELECT extracted_text, body, source_team_material_id FROM assistant_attachment WHERE id=?", imported.id());
            assertThat(retained).containsEntry("extracted_text", "snapshot text").containsEntry("source_team_material_id", "material");
            assertThat((byte[]) retained.get("body")).containsExactly(sourceBytes);

            jdbc.update("UPDATE team SET state='DISBANDING' WHERE id='team'");
            jdbc.update("DELETE FROM project WHERE id='project'");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM assistant_attachment WHERE id=?", Integer.class, imported.id()))
                .isZero();
            jdbc.update("DELETE FROM team_material WHERE team_id='team'");
            jdbc.update("DELETE FROM team_task WHERE id='task'");
            jdbc.update("DELETE FROM team_member WHERE team_id='team'");
            jdbc.update("DELETE FROM team WHERE id='team'");
        }
    }

    @Test
    void returnsConflictForDisbandingTeamsAndRemovingMembers() {
        try (var fixture = new Fixture()) {
            fixture.jdbc.update("UPDATE team SET state='DISBANDING' WHERE id='team-a'");
            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-a"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("TEAM_DISBANDING"));
            fixture.jdbc.update("UPDATE team SET state='ACTIVE' WHERE id='team-a'");
            fixture.jdbc.update("UPDATE team_member SET state='REMOVING' WHERE team_id='team-a' AND user_id='owner'");
            assertThatThrownBy(() -> fixture.attachments.importFromTeamMaterial("owner", "team-project", "material-a"))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("TEAM_MEMBER_REMOVING"));
        }
    }

    @Test
    void uploadsAndExtractsSpreadsheetCellText() throws Exception {
        try (var fixture = new Fixture()) {
            byte[] bytes;
            try (var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
                var sheet = workbook.createSheet("Research");
                sheet.createRow(0).createCell(0).setCellValue("Project finding");
                workbook.write(output);
                bytes = output.toByteArray();
            }
            var attachment = fixture.attachments.upload("owner", "personal-project",
                new StudioContracts.Upload("research.xlsx", "application/octet-stream", Base64.getEncoder().encodeToString(bytes)));
            assertThat(fixture.attachments.get("owner", "personal-project", attachment.id()).text()).contains("Project finding");
        }
    }

    @Test
    void keepsAParserTruncatedSpreadsheetWhenExtractedTextIsBelowTheCharacterLimit() throws Exception {
        try (var fixture = new Fixture()) {
            byte[] bytes;
            try (var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
                var sheet = workbook.createSheet("Research");
                for (int row = 0; row < 201; row++) sheet.createRow(row).createCell(0).setCellValue("row " + row);
                workbook.write(output);
                bytes = output.toByteArray();
            }

            var attachment = fixture.attachments.upload("owner", "personal-project",
                new StudioContracts.Upload("many-rows.xlsx", "application/octet-stream", Base64.getEncoder().encodeToString(bytes)));

            assertThat(attachment.truncated()).isTrue();
            assertThat(fixture.attachments.get("owner", "personal-project", attachment.id()).text()).contains("row 199");
        }
    }

    private static final class Fixture implements AutoCloseable {
        final JdbcStoreTestSupport database = JdbcStoreTestSupport.create();
        final JdbcTemplate jdbc = database.jdbc();
        final StudioAttachments attachments;
        final byte[] materialBytes = "original xlsx bytes".getBytes(StandardCharsets.UTF_8);
        final String materialText = "Team material extracted text";

        Fixture() {
            var now = Timestamp.from(Instant.now());
            for (String user : new String[]{"owner", "captain-a", "captain-b", "stranger", "other"}) {
                jdbc.update("INSERT INTO app_user(id,username,password_hash,created_at) VALUES (?,?, 'unused',?)", user, user, now);
            }
            insertTeam("team-a", "captain-a", now);
            insertTeam("team-b", "captain-b", now);
            jdbc.update("INSERT INTO team_member(team_id,user_id,role,state,joined_at) VALUES ('team-a','owner','MEMBER','ACTIVE',?)", now);
            jdbc.update("INSERT INTO team_member(team_id,user_id,role,state,joined_at) VALUES ('team-b','owner','MEMBER','ACTIVE',?)", now);
            jdbc.update("INSERT INTO team_task(id,team_id,title,description,template_id,created_by,created_at,updated_at) VALUES ('task-a','team-a','Task','Description','java-console','captain-a',?,?)", now, now);
            jdbc.update("INSERT INTO team_task(id,team_id,title,description,template_id,created_by,created_at,updated_at) VALUES ('task-b','team-b','Task','Description','java-console','captain-b',?,?)", now, now);
            jdbc.update("INSERT INTO project(id,owner_id,name,state,workspace_revision,created_at,updated_at,team_id,team_task_id) VALUES ('team-project','owner','Team project','READY',0,?,?,'team-a','task-a')", now, now);
            jdbc.update("INSERT INTO project(id,owner_id,name,state,workspace_revision,created_at,updated_at) VALUES ('personal-project','owner','Personal project','READY',0,?,?)", now, now);
            insertMaterial("material-a", "team-a", now);
            insertMaterial("material-b", "team-b", now);
            var store = new StudioStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
            attachments = new StudioAttachments(store, jdbc);
        }

        private void insertTeam(String teamId, String captainId, Timestamp now) {
            jdbc.update("INSERT INTO team(id,name,description,captain_id,state,created_at,updated_at) VALUES (?,?, 'Description',?,'ACTIVE',?,?)",
                teamId, teamId, captainId, now, now);
            jdbc.update("INSERT INTO team_member(team_id,user_id,role,state,joined_at) VALUES (?,?, 'CAPTAIN','ACTIVE',?)", teamId, captainId, now);
        }

        private void insertMaterial(String id, String teamId, Timestamp now) {
            String digest;
            try { digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(materialBytes)); }
            catch (Exception exception) { throw new IllegalStateException(exception); }
            jdbc.update("INSERT INTO team_material(id,team_id,uploaded_by,filename,media_type,size_bytes,sha256,extracted_text,created_at) VALUES (?,?,?,'source.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',?,?,?,?)",
                id, teamId, teamId.equals("team-a") ? "captain-a" : "captain-b", materialBytes.length, digest, materialText, now);
            jdbc.update("INSERT INTO team_material_blob(material_id,body) VALUES (?,?)", id, materialBytes);
        }

        private void insertAttachment(String id, String project, String text, byte[] body, String sourceMaterialId) {
            jdbc.update("INSERT INTO assistant_attachment(id,owner_id,project_id,filename,media_type,body,extracted_text,truncated,source_team_material_id,created_at) VALUES (?,?,?,'file.txt','text/plain',?,?,FALSE,?,?)",
                id, "owner", project, body, text, sourceMaterialId, Timestamp.from(Instant.now()));
        }

        @Override public void close() { database.close(); }
    }
}
