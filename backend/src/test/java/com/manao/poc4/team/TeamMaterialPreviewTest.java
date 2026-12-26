package com.manao.poc4.team;

import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.OTHER_TEAM;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.PROPERTIES;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.STRANGER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import java.time.Clock;
import java.sql.Timestamp;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class TeamMaterialPreviewTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private JdbcStoreTestSupport database;
    private JdbcTemplate jdbc;
    private TeamMaterialService service;
    private MockMvc mvc;
    private String docxId;
    private String xlsxId;
    private String jpgId;
    private String pdfId;

    @BeforeEach
    void setUp() throws Exception {
        database = JdbcStoreTestSupport.create();
        jdbc = database.jdbc();
        TeamTaskAndProjectServiceTest.seedTeams(jdbc);
        var teams = new JdbcTeamStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
        var blobs = new ThrowingBlobStore();
        service = new TeamMaterialService(teams, jdbc, blobs, PROPERTIES, Clock.systemUTC());
        insertMaterials();
        mvc = MockMvcBuilders.standaloneSetup(new TeamMaterialController(service))
            .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void tearDown() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void returnsPersistedDocxAndXlsxObjectsWithoutReadingBlob() throws Exception {
        mvc.perform(get(path(docxId)).principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(content().contentTypeCompatibleWith("application/json"))
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(jsonPath("$.kind").value("DOCX"))
            .andExpect(jsonPath("$.blocks[0].type").value("paragraph"))
            .andExpect(jsonPath("$.blocks[1].rows[0][0]").value("table cell"));
        mvc.perform(get(path(xlsxId)).principal(user(CAPTAIN)))
            .andExpect(status().isOk())
            .andExpect(content().contentTypeCompatibleWith("application/json"))
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(jsonPath("$.kind").value("XLSX"))
            .andExpect(jsonPath("$.sheets[0].name").value("Data"))
            .andExpect(jsonPath("$.truncated").value(true));
    }

    @Test
    void rejectsUnsupportedFormatsAndEmptyPreviews() throws Exception {
        mvc.perform(get(path(jpgId)).principal(user(MEMBER)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_PREVIEW_UNSUPPORTED"));
        mvc.perform(get(path(pdfId)).principal(user(MEMBER)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_PREVIEW_UNSUPPORTED"));
        String emptyId = insert("empty.docx", "");
        mvc.perform(get(path(emptyId)).principal(user(MEMBER)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_PREVIEW_UNSUPPORTED"));
    }

    @Test
    void enforcesTeamMembershipStateAndMaterialScope() throws Exception {
        mvc.perform(get(path(docxId)).principal(user(STRANGER)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_NOT_FOUND"));
        jdbc.update("UPDATE team_member SET state = 'REMOVING' WHERE team_id = ? AND user_id = ?", TEAM, MEMBER);
        mvc.perform(get(path(docxId)).principal(user(MEMBER)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_NOT_FOUND"));
        jdbc.update("UPDATE team_member SET state = 'ACTIVE' WHERE team_id = ? AND user_id = ?", TEAM, MEMBER);
        jdbc.update("UPDATE team SET state = 'DISBANDING' WHERE id = ?", TEAM);
        mvc.perform(get(path(docxId)).principal(user(MEMBER)))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("TEAM_DISBANDING"));
        mvc.perform(get(path(docxId)).principal(user(CAPTAIN)))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("TEAM_DISBANDING"));
        jdbc.update("UPDATE team SET state = 'ACTIVE' WHERE id = ?", TEAM);
        String foreignId = insert(OTHER_TEAM, "foreign.docx", "{\"kind\":\"DOCX\"}");
        mvc.perform(get(path(foreignId)).principal(user(CAPTAIN)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_NOT_FOUND"));
        mvc.perform(get(path("missing-material")).principal(user(CAPTAIN)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_NOT_FOUND"));
    }

    @Test
    void previewContentEnforcesTeamScopeAndRejectsNonMember() throws Exception {
        String contentPath = "/api/v1/teams/" + TEAM + "/materials/" + pdfId + "/preview-content";
        mvc.perform(get(contentPath).principal(user(STRANGER)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_NOT_FOUND"));
        String foreignPdfId = insert(OTHER_TEAM, "foreign.pdf", null);
        mvc.perform(get("/api/v1/teams/" + TEAM + "/materials/" + foreignPdfId + "/preview-content").principal(user(CAPTAIN)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_NOT_FOUND"));
    }

    @Test
    void serviceReturnsJsonNodeObjectsAndDoesNotLoadBlob() throws Exception {
        JsonNode node = service.preview(MEMBER, TEAM, docxId);
        assertThat(node.isObject()).isTrue();
        assertThat(node.path("kind").asText()).isEqualTo("DOCX");
        assertThatThrownBy(() -> service.preview(STRANGER, TEAM, docxId))
            .isInstanceOfSatisfying(ApiException.class,
                exception -> assertThat(exception.code()).isEqualTo("TEAM_NOT_FOUND"));
    }

    private void insertMaterials() throws Exception {
        docxId = insert("lesson.docx", "{\"kind\":\"DOCX\",\"blocks\":[{\"type\":\"paragraph\",\"text\":\"text\"},{\"type\":\"table\",\"rows\":[[\"table cell\"]]}],\"truncated\":false}");
        xlsxId = insert("sheet.xlsx", "{\"kind\":\"XLSX\",\"sheets\":[{\"name\":\"Data\",\"rows\":[[\"x\"]],\"truncated\":true}],\"truncated\":true}");
        jpgId = insert("photo.jpg", "{\"kind\":\"JPG\"}");
        pdfId = insert("paper.pdf", "{\"kind\":\"PDF\"}");
    }

    private String insert(String filename, String preview) {
        return insert(TEAM, filename, preview);
    }

    private String insert(String teamId, String filename, String preview) {
        String id = filename + "-id";
        jdbc.update("""
            INSERT INTO team_material (id, team_id, uploaded_by, filename, media_type, size_bytes, sha256,
                extracted_text, extracted_truncated, preview_json, created_at)
            VALUES (?, ?, ?, ?, 'application/octet-stream', 1, ?, '', FALSE, ?, ?)
            """, id, teamId, CAPTAIN, filename, "a".repeat(64), preview, Timestamp.from(Clock.systemUTC().instant()));
        return id;
    }

    private static String path(String materialId) {
        return "/api/v1/teams/" + TEAM + "/materials/" + materialId + "/preview";
    }

    private static TestingAuthenticationToken user(String id) {
        return new TestingAuthenticationToken(id, null, "ROLE_USER");
    }

    private static final class ThrowingBlobStore implements TeamMaterialBlobStore {
        @Override public void put(String materialId, byte[] body) { throw new AssertionError("put must not run"); }
        @Override public Optional<byte[]> load(String materialId) { throw new AssertionError("preview must not load blob"); }
        @Override public void delete(String materialId) { throw new AssertionError("delete must not run"); }
        @Override public void deleteAllForTeam(String teamId) { throw new AssertionError("deleteAll must not run"); }
    }
}
