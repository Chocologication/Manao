package com.manao.poc4.team;

import static com.manao.poc4.team.TeamMonitoringServiceTest.OLD_RUN;
import static com.manao.poc4.team.TeamMonitoringServiceTest.OTHER_TASK;
import static com.manao.poc4.team.TeamMonitoringServiceTest.PERSONAL;
import static com.manao.poc4.team.TeamMonitoringServiceTest.PROJECT;
import static com.manao.poc4.team.TeamMonitoringServiceTest.RUN;
import static com.manao.poc4.team.TeamMonitoringServiceTest.TASK;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.OTHER_TEAM;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.STRANGER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.ai.studio.StudioController;
import com.manao.poc4.ai.studio.StudioStore;
import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.auth.AuthContracts.AccountIdentity;
import com.manao.poc4.auth.UserSessionRevoker;
import com.manao.poc4.auth.UserStore;
import com.manao.poc4.log.RunLogController;
import com.manao.poc4.log.RunLogService;
import com.manao.poc4.log.RunLogWebSocketHandler;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.run.RunController;
import com.manao.poc4.share.JdbcRunShareStore;
import com.manao.poc4.share.RunShareController;
import com.manao.poc4.share.RunShareService;
import com.manao.poc4.terminal.TerminalController;
import com.manao.poc4.terminal.TerminalSessionService;
import com.manao.poc4.terminal.TerminalStore;
import com.manao.poc4.workspace.WorkspaceController;
import com.manao.poc4.workspace.WorkspaceJdbcStore;
import com.manao.poc4.workspace.WorkspaceService;
import java.net.URI;
import java.time.Clock;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

class TeamMonitoringSecurityTest {
    private static final String BOARD = board(TEAM, TASK);
    private static final String MEMBER_PROJECT = BOARD + "/" + PROJECT;
    private static final String RUNS = MEMBER_PROJECT + "/runs";
    private static final String TICKET = RUNS + "/" + RUN + "/log-ticket";
    private static final String OWNER_PROJECT = "/api/v1/projects/" + PROJECT;
    private static final String OWNER_RUN = OWNER_PROJECT + "/runs/" + RUN;
    private static final String SUBSCRIBE = "{\"type\":\"log.subscribe\",\"lastSeq\":null}";
    private static final long CAPTAIN_VERSION = 7L;
    private static final ObjectMapper JSON = Jackson2ObjectMapperBuilder.json().build();

    private JdbcStoreTestSupport database;
    private TeamMonitoringServiceTest.Fixture fixture;
    private StudioController studio;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        database = JdbcStoreTestSupport.create();
        fixture = new TeamMonitoringServiceTest.Fixture(database.jdbc());
        fixture.jdbc.update("UPDATE app_user SET auth_version = ? WHERE id = ?", CAPTAIN_VERSION, CAPTAIN);
        var workspace = new WorkspaceService(new WorkspaceJdbcStore(fixture.jdbc, fixture.transactions),
            null, null, fixture.gate, null);
        var shares = new RunShareService(new JdbcRunShareStore(fixture.jdbc),
            fixture.runStore, fixture.logStore, JSON);
        var terminal = new TerminalSessionService(mock(TerminalStore.class), fixture.runStore, Clock.systemUTC());
        studio = new StudioController(new StudioStore(fixture.jdbc, fixture.transactions),
            null, null, null, null, new UserStore(fixture.jdbc));
        mvc = MockMvcBuilders.standaloneSetup(new TeamMonitoringController(fixture.monitoring),
                fixture.projects, new RunController(fixture.runs), new RunLogController(fixture.tickets),
                new WorkspaceController(workspace), new RunShareController(shares), new TerminalController(terminal),
                studio)
            .setControllerAdvice(new GlobalExceptionHandler())
            .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
            .build();
    }

    @AfterEach
    void tearDown() {
        if (studio != null) studio.close();
        if (database != null) database.close();
    }

    @Test
    void monitoringRejectsPersonalProjectsWrongTeamsTasksRunsAndAnyoneOtherThanTheCaptain() throws Exception {
        for (String path : new String[]{BOARD + "/" + PERSONAL, board(OTHER_TEAM, TASK),
            board(TEAM, OTHER_TASK) + "/" + PROJECT, RUNS + "/run-personal"}) {
            mvc.perform(get(path).principal(user(CAPTAIN))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ENTRY_NOT_FOUND"));
        }
        for (String userId : new String[]{MEMBER, STRANGER}) {
            mvc.perform(get(BOARD).principal(user(userId))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ENTRY_NOT_FOUND"));
            mvc.perform(get(MEMBER_PROJECT).principal(user(userId))).andExpect(status().isNotFound());
            mvc.perform(post(TICKET).principal(user(userId))).andExpect(status().isNotFound());
        }
    }

    @Test
    void runRoutesReturnTheExistingActiveAndCursorResponseShapes() throws Exception {
        String response = mvc.perform(get(RUNS).param("limit", "1").principal(user(CAPTAIN)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.items[0].id").value(RUN))
            .andExpect(jsonPath("$.items[0].jobRef").doesNotExist())
            .andReturn().getResponse().getContentAsString();
        String cursor = JSON.readTree(response).get("nextCursor").asText();
        mvc.perform(get(RUNS).param("cursor", cursor).param("limit", "1").principal(user(CAPTAIN)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].id").value(OLD_RUN));
        mvc.perform(get(RUNS + "/active").principal(user(CAPTAIN)))
            .andExpect(status().isOk())
            .andExpect(result -> assertThat(result.getResponse().getContentAsString()).isEqualTo("{\"run\":null}"));
        fixture.jdbc.update("UPDATE run SET state = 'RUNNING' WHERE id = ?", RUN);
        mvc.perform(get(RUNS + "/active").principal(user(CAPTAIN)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.run.id").value(RUN))
            .andExpect(jsonPath("$.run.state").value("RUNNING"));
        mvc.perform(get(RUNS + "/" + RUN).principal(user(CAPTAIN)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(RUN));
        mvc.perform(get(RUNS).param("limit", "101").principal(user(CAPTAIN)))
            .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void captainCannotUseOwnerOnlyProjectAndControlRoutes() throws Exception {
        for (String path : new String[]{OWNER_PROJECT, OWNER_PROJECT + "/files/tree",
            OWNER_RUN + "/share-preview", OWNER_PROJECT + "/assistant/conversations"}) {
            mvc.perform(get(path).principal(user(CAPTAIN))).andExpect(status().isNotFound());
        }
        mvc.perform(post(OWNER_PROJECT + "/runs").principal(user(CAPTAIN)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"expectedWorkspaceRevision\":\"0\"}")).andExpect(status().isNotFound());
        mvc.perform(post(OWNER_RUN + "/stop").principal(user(CAPTAIN))).andExpect(status().isNotFound());
        mvc.perform(post(OWNER_RUN + "/terminal-sessions").principal(user(CAPTAIN))
                .contentType(MediaType.APPLICATION_JSON).content("{\"cols\":80,\"rows\":24}"))
            .andExpect(status().isNotFound());
        mvc.perform(post(OWNER_RUN + "/log-ticket").principal(user(CAPTAIN))).andExpect(status().isNotFound());
    }

    @Test
    void captainTicketBindsTheirCredentialsAndReplaysThroughTheExistingWebSocket() throws Exception {
        var revoker = new UserSessionRevoker();
        var log = new RunLogService(fixture.logStore);
        assertThat(log.publish(RUN, 1, "saved output\n")).isTrue();
        var handler = handler(log, revoker);
        String ticket = issueTicket();
        assertThat(fixture.jdbc.queryForObject("SELECT user_id FROM log_ticket", String.class)).isEqualTo(CAPTAIN);
        assertThat(fixture.jdbc.queryForObject("SELECT auth_version FROM log_ticket", Long.class))
            .isEqualTo(CAPTAIN_VERSION);
        var session = socket("captain-session", ticket);
        handler.afterConnectionEstablished(session);
        handler.handleMessage(session, new TextMessage(SUBSCRIBE));
        var frame = ArgumentCaptor.forClass(TextMessage.class);
        verify(session, atLeastOnce()).sendMessage(frame.capture());
        var replay = JSON.readTree(frame.getAllValues().get(0).getPayload());
        assertThat(replay.get("type").asText()).isEqualTo("log.replay");
        assertThat(replay.at("/chunks/0/text").asText()).isEqualTo("saved output\n");

        String outstandingTicket = issueTicket();
        fixture.disbandTeam();
        handler.closeProject(PROJECT);
        verify(session).close(new CloseStatus(4403, "project access revoked"));
        assertThat(revoker.registered()).isZero();

        var late = socket("late-session", outstandingTicket);
        handler.afterConnectionEstablished(late);
        verify(late).close(new CloseStatus(4410, "log ticket rejected"));
        verify(late, never()).sendMessage(any());
        expectSealedProject();
        mvc.perform(get(BOARD).principal(user(CAPTAIN))).andExpect(status().isNotFound());
    }

    @Test
    void removingTheOwnerSealsMonitoringAndBothTicketIssuers() throws Exception {
        fixture.removeMember();
        expectSealedProject();
    }

    private void expectSealedProject() throws Exception {
        for (String path : new String[]{MEMBER_PROJECT, RUNS, RUNS + "/active", RUNS + "/" + RUN}) {
            mvc.perform(get(path).principal(user(CAPTAIN))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ENTRY_NOT_FOUND"));
        }
        mvc.perform(post(TICKET).principal(user(CAPTAIN))).andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("ENTRY_NOT_FOUND"));
        mvc.perform(post(OWNER_RUN + "/log-ticket").principal(user(MEMBER))).andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("ENTRY_NOT_FOUND"));
    }

    private RunLogWebSocketHandler handler(RunLogService log, UserSessionRevoker revoker) {
        return new RunLogWebSocketHandler(fixture.tickets, log, fixture.runs::findSummaryById, Clock.systemUTC(),
            fixture.gate, project -> fixture.runStore.findProject(project).state(), revoker,
            new UserStore(fixture.jdbc), fixture.access::canStreamProjectLogs);
    }

    private String issueTicket() throws Exception {
        String response = mvc.perform(post(TICKET).principal(user(CAPTAIN)))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JSON.readTree(response).get("ticket").asText();
    }

    private static WebSocketSession socket(String id, String ticket) {
        var socket = mock(WebSocketSession.class);
        when(socket.getId()).thenReturn(id);
        when(socket.getUri()).thenReturn(URI.create("/api/v1/ws/run-logs?ticket=" + ticket));
        when(socket.isOpen()).thenReturn(true);
        return socket;
    }

    private static String board(String teamId, String taskId) {
        return "/api/v1/teams/" + teamId + "/tasks/" + taskId + "/projects";
    }

    private static TestingAuthenticationToken user(String userId) {
        return new TestingAuthenticationToken(new AccountIdentity(userId, userId.equals(CAPTAIN) ? CAPTAIN_VERSION : 0),
            "unused", "ROLE_USER");
    }
}
