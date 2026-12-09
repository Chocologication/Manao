package com.manao.poc4.team;

import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.manao.poc4.log.JdbcLogStore;
import com.manao.poc4.log.LogTicketService;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.project.JdbcProjectRuntimeStore;
import com.manao.poc4.project.ProjectController;
import com.manao.poc4.project.ProjectDependencies;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.project.ProjectProvisioningService;
import com.manao.poc4.project.ProjectRuntimeSpec;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.run.JdbcRunStore;
import com.manao.poc4.run.RunService;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

class TeamMonitoringServiceTest {
    static final String TASK = "monitoring-task";
    static final String OTHER_TASK = "second-monitoring-task";
    static final String PROJECT = "member-project";
    static final String PERSONAL = "member-personal";
    static final String OLD_RUN = "run-old";
    static final String RUN = "run-new";
    static final Instant NOW = Instant.parse("2026-12-09T12:00:00Z");

    private JdbcStoreTestSupport database;
    Fixture fixture;

    @BeforeEach
    void setUp() {
        database = JdbcStoreTestSupport.create();
        fixture = new Fixture(database.jdbc());
    }

    @AfterEach
    void tearDown() {
        if (database != null) database.close();
    }

    @Test
    void boardIncludesActiveMembersWithoutProjectsAndTheMostRecentRun() {
        var board = fixture.monitoring.taskBoard(CAPTAIN, TEAM, TASK);
        assertThat(board).hasSize(2);
        assertThat(board).filteredOn(item -> CAPTAIN.equals(item.member().userId())).singleElement()
            .satisfies(item -> {
                assertThat(item.state()).isEqualTo("NOT_CREATED");
                assertThat(item.project()).isNull();
                assertThat(item.latestRun()).isNull();
            });
        assertThat(board).filteredOn(item -> MEMBER.equals(item.member().userId())).singleElement()
            .satisfies(item -> {
                assertThat(item.state()).isEqualTo("READY");
                assertThat(item.project().id()).isEqualTo(PROJECT);
                assertThat(item.latestRun().id()).isEqualTo(RUN);
            });

        fixture.removeMember();
        assertThat(fixture.monitoring.taskBoard(CAPTAIN, TEAM, TASK))
            .extracting(item -> item.member().userId()).containsExactly(CAPTAIN);
    }

    @Test
    void memberProjectViewReadsDependenciesAndEndpointsWithoutProvisioning() {
        var response = fixture.monitoring.getMemberProject(CAPTAIN, TEAM, TASK, PROJECT);
        assertThat(response.member().username()).isEqualTo(MEMBER);
        assertThat(response.project().state()).isEqualTo("READY");
        assertThat(response.project().dependencies().mysql()).isEqualTo("READY");
        assertThat(response.project().endpoints()).singleElement().satisfies(endpoint ->
            assertThat(endpoint.url()).isEqualTo("http://workbench.example:30081"));
        verifyNoInteractions(fixture.provisioning);
    }

    static final class Fixture {
        final JdbcTemplate jdbc;
        final DataSourceTransactionManager transactions;
        final ProjectLifecycleGate gate = new ProjectLifecycleGate();
        final ProjectProvisioningService provisioning = mock(ProjectProvisioningService.class);
        final ProjectController projects;
        final JdbcRunStore runStore;
        final RunService runs;
        final JdbcLogStore logStore;
        final TeamProjectAccessService access;
        final LogTicketService tickets;
        final TeamMonitoringService monitoring;

        Fixture(JdbcTemplate jdbc) {
            this.jdbc = jdbc;
            TeamTaskAndProjectServiceTest.seedTeams(jdbc);
            Timestamp now = Timestamp.from(NOW);
            var runtime = new ProjectRuntimeSpec(ProjectRuntimeSpec.TEMPLATE_JAVA_SPRING_BOOT_WEB, true, false,
                List.of(new ProjectRuntimeSpec.Port("web", 8080, 30081)));
            for (String task : List.of(TASK, OTHER_TASK)) {
                jdbc.update("""
                    INSERT INTO team_task(id, team_id, title, description, template_id, created_by, created_at, updated_at)
                    VALUES (?, ?, 'Monitoring', '', ?, ?, ?, ?)
                    """, task, TEAM, runtime.templateId(), CAPTAIN, now, now);
            }
            createProject(PROJECT, TEAM, TASK);
            createProject(PERSONAL, null, null);
            jdbc.update("UPDATE project SET runtime_spec_json = ? WHERE id = ?", runtime.toJson(), PROJECT);
            createRun(OLD_RUN, PROJECT, NOW.minusSeconds(60));
            createRun(RUN, PROJECT, NOW);
            createRun("run-personal", PERSONAL, NOW);

            transactions = new DataSourceTransactionManager(jdbc.getDataSource());
            runStore = new JdbcRunStore(jdbc);
            var runtimeStore = new JdbcProjectRuntimeStore(jdbc);
            ProjectDependencies dependencies = mock(ProjectDependencies.class);
            when(dependencies.status(PROJECT, runtime))
                .thenReturn(new ProjectDependencies.DependencyStatus("READY", "ABSENT"));
            projects = new ProjectController(new ProjectService(jdbc, transactions), provisioning, null, null,
                runtimeStore, dependencies, Set.of(), "workbench.example");
            runs = new RunService(runStore, null, null, gate, ignored -> {},
                runtimeStore, dependencies, null);
            logStore = new JdbcLogStore(jdbc);
            access = new TeamProjectAccessService(jdbc);
            var activity = new TeamActivityGuard(jdbc);
            tickets = new LogTicketService(logStore, Clock.systemUTC(),
                (owner, project, run) -> runStore.findRunForOwner(owner, project, run).isPresent(),
                gate, project -> runStore.findProject(project).state(), activity::isProjectTeamActive);
            monitoring = new TeamMonitoringService(access, projects, runs, tickets);
        }

        void removeMember() {
            jdbc.update("UPDATE team_member SET state = 'REMOVING' WHERE team_id = ? AND user_id = ?", TEAM, MEMBER);
        }

        void disbandTeam() {
            jdbc.update("UPDATE team SET state = 'DISBANDING' WHERE id = ?", TEAM);
        }

        private void createProject(String id, String team, String task) {
            Timestamp now = Timestamp.from(NOW);
            jdbc.update("""
                INSERT INTO project(id, owner_id, name, state, workspace_revision, created_at, updated_at,
                                    team_id, team_task_id)
                VALUES (?, ?, ?, 'READY', 0, ?, ?, ?, ?)
                """, id, MEMBER, id, now, now, team, task);
        }

        private void createRun(String runId, String projectId, Instant createdAt) {
            Timestamp created = Timestamp.from(createdAt);
            jdbc.update("""
                INSERT INTO run(id, project_id, state, requested_revision, policy_json, version, fencing_token,
                                job_ref, pod_ref, created_at, updated_at)
                VALUES (?, ?, 'SUCCEEDED', 0, '{}', 0, 1, 'internal-job', 'internal-pod', ?, ?)
                """, runId, projectId, created, created);
        }
    }
}
