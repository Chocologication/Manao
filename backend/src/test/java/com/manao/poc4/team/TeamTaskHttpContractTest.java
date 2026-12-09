package com.manao.poc4.team;

import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.PROPERTIES;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.kubernetes.PublicEndpointGateway;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.project.JdbcProjectRuntimeStore;
import com.manao.poc4.project.ProjectController;
import com.manao.poc4.project.ProjectCreationService;
import com.manao.poc4.project.ProjectRuntimeSpec;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.project.RuntimeTemplate;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class TeamTaskHttpContractTest {
    private static final String TASKS = "/api/v1/teams/" + TEAM + "/tasks";
    private static final Set<Integer> RESERVED_PORTS = Set.of(30080);
    private static final ObjectMapper JSON = Jackson2ObjectMapperBuilder.json()
        .featuresToEnable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

    private JdbcStoreTestSupport database;
    private JdbcTemplate jdbc;
    private MockMvc mvc;
    private FakePublicEndpoints endpoints;

    @BeforeEach
    void setUp() {
        database = JdbcStoreTestSupport.create();
        jdbc = database.jdbc();
        TeamTaskAndProjectServiceTest.seedTeams(jdbc);
        var transactions = new DataSourceTransactionManager(jdbc.getDataSource());
        var store = new JdbcTeamStore(jdbc, transactions);
        var tasks = new TeamTaskService(store, jdbc, Clock.systemUTC());
        var projects = new ProjectService(jdbc, transactions);
        var runtimeStore = new JdbcProjectRuntimeStore(jdbc);
        endpoints = new FakePublicEndpoints();
        var creation = new ProjectCreationService(projects, null, endpoints, runtimeStore, RESERVED_PORTS);
        var teamProjects = new TeamProjectService(store, tasks, PROPERTIES, projects, creation);
        var projectController = new ProjectController(projects, null, null, endpoints, runtimeStore, RESERVED_PORTS);
        mvc = MockMvcBuilders.standaloneSetup(new TeamTaskController(tasks, teamProjects, projectController))
            .setControllerAdvice(new GlobalExceptionHandler())
            .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
            .build();
    }

    @AfterEach
    void tearDown() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void captainCanPublishAndUpdateButCannotPatchTemplate() throws Exception {
        mvc.perform(post(TASKS).principal(user(CAPTAIN)).contentType("application/json")
                .content(taskRequest("unknown-template")))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        String taskId = publishWebTask();
        mvc.perform(patch(TASKS + "/" + taskId).principal(user(CAPTAIN)).contentType("application/json")
                .content("{\"title\":\"Changed\",\"templateId\":\"java-console\"}"))
            .andExpect(status().isUnprocessableEntity())
            .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        mvc.perform(patch(TASKS + "/" + taskId).principal(user(CAPTAIN)).contentType("application/json")
                .content("{\"title\":\"Updated\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.title").value("Updated"))
            .andExpect(jsonPath("$.templateId").value(RuntimeTemplate.JAVA_SPRING_BOOT_WEB.id()));
        mvc.perform(get(TASKS + "/" + taskId).principal(user(MEMBER)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.task.title").value("Updated"))
            .andExpect(jsonPath("$.template.id").value(RuntimeTemplate.JAVA_SPRING_BOOT_WEB.id()));
        mvc.perform(post(TASKS + "/" + taskId + "/projects").principal(user(MEMBER)).contentType("application/json")
                .content("""
                    {"name":"Project","creationKey":"member-key","templateId":"java-console"}
                    """))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("TEAM_TEMPLATE_LOCKED"));
        assertThat(endpoints.checkedPorts).isEmpty();
    }

    @Test
    void captainAndMemberCanChooseDifferentPortsAndReplaySkipsClusterOperations() throws Exception {
        String taskId = publishWebTask();
        String path = TASKS + "/" + taskId + "/projects";
        String memberRequest = projectRequest("member-key", 30081);
        mvc.perform(post(path).principal(user(MEMBER)).contentType("application/json").content(memberRequest))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.teamContext.teamId").value(TEAM))
            .andExpect(jsonPath("$.teamContext.teamTaskId").value(taskId))
            .andExpect(jsonPath("$.runtime.templateId").value(RuntimeTemplate.JAVA_SPRING_BOOT_WEB.id()))
            .andExpect(jsonPath("$.runtime.publicPorts[0].publicPort").value(30081));
        mvc.perform(post(path).principal(user(CAPTAIN)).contentType("application/json")
                .content(projectRequest("captain-key", 30082)))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.runtime.publicPorts[0].publicPort").value(30082));
        mvc.perform(post(path).principal(user(MEMBER)).contentType("application/json").content(memberRequest))
            .andExpect(status().isCreated());

        assertThat(endpoints.checkedPorts).containsExactly(30081, 30082);
        assertThat(endpoints.appliedPorts).containsExactly(30081, 30082);
        assertThat(projectCount()).isEqualTo(2);
    }

    @Test
    void reservedPortsAndDeterministicConflictsLeaveNoProjectRow() throws Exception {
        String path = TASKS + "/" + publishWebTask() + "/projects";
        mvc.perform(post(path).principal(user(MEMBER)).contentType("application/json")
                .content(projectRequest("member-key", 30080)))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("PUBLIC_PORT_RESERVED"));
        assertThat(endpoints.checkedPorts).isEmpty();
        assertThat(projectCount()).isZero();

        endpoints.result = PublicEndpointGateway.ApplyResult.CONFLICT;
        mvc.perform(post(path).principal(user(MEMBER)).contentType("application/json")
                .content(projectRequest("member-key", 30081)))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("PUBLIC_PORT_IN_USE"));
        assertThat(endpoints.appliedPorts).containsExactly(30081);
        assertThat(projectCount()).isZero();
    }

    @Test
    void membershipIsCheckedAgainAfterThePortPreflight() throws Exception {
        String path = TASKS + "/" + publishWebTask() + "/projects";
        endpoints.afterCheck = () -> jdbc.update("""
            UPDATE team_member SET state = 'REMOVING' WHERE team_id = ? AND user_id = ?
            """, TEAM, MEMBER);
        mvc.perform(post(path).principal(user(MEMBER)).contentType("application/json")
                .content(projectRequest("member-key", 30081)))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("TEAM_NOT_FOUND"));
        assertThat(endpoints.checkedPorts).containsExactly(30081);
        assertThat(endpoints.appliedPorts).isEmpty();
        assertThat(projectCount()).isZero();
    }

    private String publishWebTask() throws Exception {
        String response = mvc.perform(post(TASKS).principal(user(CAPTAIN)).contentType("application/json")
                .content(taskRequest(RuntimeTemplate.JAVA_SPRING_BOOT_WEB.id())))
            .andExpect(status().isCreated())
            .andReturn().getResponse().getContentAsString();
        return JSON.readTree(response).get("id").asText();
    }

    private static String taskRequest(String templateId) {
        return """
            {"title":"Task","description":"Requirements","templateId":"%s"}
            """.formatted(templateId);
    }

    private static String projectRequest(String key, int port) {
        return """
            {"name":"Project","creationKey":"%s","publicPorts":[{"name":"web","targetPort":8080,"publicPort":%d}]}
            """.formatted(key, port);
    }

    private static TestingAuthenticationToken user(String userId) {
        return new TestingAuthenticationToken(userId, "unused", "ROLE_USER");
    }

    private int projectCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM project WHERE team_id = ?", Integer.class, TEAM);
    }

    private static final class FakePublicEndpoints implements PublicEndpointGateway {
        private final List<Integer> checkedPorts = new ArrayList<>();
        private final List<Integer> appliedPorts = new ArrayList<>();
        private ApplyResult result = ApplyResult.CONFIRMED;
        private Runnable afterCheck = () -> {};

        @Override
        public PreflightResult checkNodePortsAvailable(List<ProjectRuntimeSpec.Port> ports) {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            checkedPorts.add(ports.get(0).publicPort());
            afterCheck.run();
            return PreflightResult.AVAILABLE;
        }

        @Override
        public ApplyResult ensure(String projectId, List<ProjectRuntimeSpec.Port> ports) {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            appliedPorts.add(ports.get(0).publicPort());
            return result;
        }

        @Override
        public void routeToRun(String projectId, String runId, String podUid) {}

        @Override
        public void withdraw(String projectId) {}
    }
}
