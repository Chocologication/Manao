package com.manao.poc4.team;

import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.PROPERTIES;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.STRANGER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.time.Clock;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.HandlerInterceptor;

class TeamMaterialHttpContractTest {
    private static final String MATERIALS = "/api/v1/teams/" + TEAM + "/materials";
    private JdbcStoreTestSupport database;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        database = JdbcStoreTestSupport.create();
        var jdbc = database.jdbc();
        TeamTaskAndProjectServiceTest.seedTeams(jdbc);
        var teams = new JdbcTeamStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
        var service = new TeamMaterialService(teams, jdbc, new JdbcTeamMaterialBlobStore(jdbc),
            PROPERTIES, Clock.systemUTC());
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
    void servesAuthenticatedBytesWithPrivateAttachmentHeaders() throws Exception {
        byte[] bytes = DocumentParserSupportTest.jpeg(2, 2);
        var file = new MockMultipartFile("file", "资料.jpg", "text/html", bytes);
        var result = mvc.perform(multipart(MATERIALS).file(file).principal(user(CAPTAIN)))
            .andExpect(status().isCreated())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.body").doesNotExist())
            .andExpect(jsonPath("$.extractedText").doesNotExist())
            .andExpect(jsonPath("$.previewJson").doesNotExist())
            .andExpect(jsonPath("$.mediaType").value("image/jpeg")).andReturn();
        String id = new ObjectMapper().readTree(result.getResponse().getContentAsByteArray()).path("id").asText();
        String path = MATERIALS + "/" + id;
        mvc.perform(get(path + "/download").principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().string("Content-Disposition", containsString("filename*=UTF-8''%E8%B5%84%E6%96%99.jpg")))
            .andExpect(header().string("Content-Length", Integer.toString(bytes.length)))
            .andExpect(content().contentType("image/jpeg"))
            .andExpect(content().bytes(bytes));
        mvc.perform(get(path + "/preview-content").accept("application/vnd.manao.material-preview").principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().doesNotExist("Content-Disposition"))
            .andExpect(header().string("Content-Length", Integer.toString(bytes.length)))
            .andExpect(content().contentType("application/vnd.manao.material-preview"))
            .andExpect(content().bytes(bytes));
        mvc.perform(get(MATERIALS).principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$[0].id").value(id));
        mvc.perform(get(path + "/download").principal(user(STRANGER))).andExpect(status().isNotFound());
        mvc.perform(get(path + "/preview-content").principal(user(STRANGER))).andExpect(status().isNotFound());
        mvc.perform(delete(path).principal(user(MEMBER))).andExpect(status().isNotFound());
        mvc.perform(delete(path).principal(user(CAPTAIN)))
            .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(get(path + "/download").principal(user(MEMBER)))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("TEAM_MATERIAL_NOT_FOUND"));
        mvc.perform(get(path + "/preview-content").principal(user(MEMBER)))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("TEAM_MATERIAL_NOT_FOUND"));
    }

    @Test
    void servesPdfPreviewContentWithCustomMimeAndRejectsStructuredFormats() throws Exception {
        byte[] pdfBytes = minimalPdf();
        var pdfUpload = mvc.perform(multipart(MATERIALS)
                .file(new MockMultipartFile("file", "指南.pdf", "application/pdf", pdfBytes))
                .principal(user(CAPTAIN)))
            .andExpect(status().isCreated()).andReturn();
        String pdfId = new ObjectMapper().readTree(pdfUpload.getResponse().getContentAsByteArray()).path("id").asText();
        mvc.perform(get(MATERIALS + "/" + pdfId + "/preview-content")
                .accept("application/vnd.manao.material-preview")
                .principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().doesNotExist("Content-Disposition"))
            .andExpect(header().string("Content-Length", Integer.toString(pdfBytes.length)))
            .andExpect(content().contentType("application/vnd.manao.material-preview"))
            .andExpect(content().bytes(pdfBytes));

        byte[] docxBytes = minimalDocx("Paragraph text");
        var docxUpload = mvc.perform(multipart(MATERIALS)
                .file(new MockMultipartFile("file", "spec.docx", "application/octet-stream", docxBytes))
                .principal(user(CAPTAIN)))
            .andExpect(status().isCreated()).andReturn();
        String docxId = new ObjectMapper().readTree(docxUpload.getResponse().getContentAsByteArray()).path("id").asText();
        mvc.perform(get(MATERIALS + "/" + docxId + "/preview-content").principal(user(MEMBER)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_PREVIEW_UNSUPPORTED"));
    }

    @Test
    void normalizesServletMultipartFailuresForMaterialUploads() throws Exception {
        var jdbc = database.jdbc();
        var store = new JdbcTeamStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
        var service = new TeamMaterialService(store, jdbc, new JdbcTeamMaterialBlobStore(jdbc), PROPERTIES, Clock.systemUTC());
        var mvcWithMultipartFailure = MockMvcBuilders.standaloneSetup(new TeamMaterialController(service))
            .setControllerAdvice(new GlobalExceptionHandler()).addInterceptors(new HandlerInterceptor() {
                @Override public boolean preHandle(jakarta.servlet.http.HttpServletRequest request,
                    jakarta.servlet.http.HttpServletResponse response, Object handler) {
                    if ("overflow".equals(request.getHeader("X-Test-Multipart-Failure"))) {
                        throw new MaxUploadSizeExceededException(10_000_000);
                    }
                    throw new MultipartException("invalid boundary");
                }
            }).build();
        mvcWithMultipartFailure.perform(multipart(MATERIALS).principal(user(CAPTAIN))
                .header("X-Test-Multipart-Failure", "overflow"))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_TOO_LARGE"));
        mvcWithMultipartFailure.perform(multipart(MATERIALS).principal(user(CAPTAIN)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
    }

    @Test
    void rejectsMissingEmptyOversizeAndUnauthorizedMultipartUploads() throws Exception {
        mvc.perform(multipart(MATERIALS).principal(user(CAPTAIN)))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        for (int length : new int[]{0, 8 * 1024 * 1024 + 1}) {
            mvc.perform(multipart(MATERIALS).file(new MockMultipartFile("file", "test.jpg", null, new byte[length]))
                    .principal(user(CAPTAIN)))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("TEAM_MATERIAL_TOO_LARGE"));
        }
        mvc.perform(multipart(MATERIALS).file(new MockMultipartFile("file", "test.jpg", null, new byte[0]))
                .principal(user(MEMBER)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_NOT_FOUND"));
    }

    private static byte[] minimalPdf() throws Exception {
        try (var doc = new PDDocument(); var out = new ByteArrayOutputStream()) {
            doc.addPage(new PDPage());
            doc.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] minimalDocx(String paragraphText) throws Exception {
        try (var doc = new XWPFDocument(); var out = new ByteArrayOutputStream()) {
            doc.createParagraph().createRun().setText(paragraphText);
            doc.write(out);
            return out.toByteArray();
        }
    }

    private static TestingAuthenticationToken user(String id) {
        return new TestingAuthenticationToken(id, null, "ROLE_USER");
    }
}
