package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.ai.AgentTaskService;
import com.manao.poc4.kubernetes.JobCoordinator;
import com.manao.poc4.kubernetes.KubernetesGateway;
import com.manao.poc4.log.JdbcLogStore;
import com.manao.poc4.log.RunLogIngestor;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.project.ProjectDeletionRepository;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.project.ProjectRuntimeCleaner;
import com.manao.poc4.run.RunService;
import com.manao.poc4.run.JdbcRunStore;
import com.manao.poc4.run.RunObservationService;
import com.manao.poc4.share.JdbcRunShareStore;
import com.manao.poc4.share.RunShareService;
import com.manao.poc4.workspace.WorkspaceJdbcStore;
import com.manao.poc4.workspace.WorkspaceStore;
import java.time.Clock;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

class TeamDisbandmentSagaTest {
    @Test
    void disbandFencesCreationAndResumesFailedCleanupWithoutTouchingPersonalProjects() throws Exception {
        try (var db = JdbcStoreTestSupport.create()) {
            JdbcTemplate jdbc = db.jdbc();
            TeamTaskAndProjectServiceTest.seedTeams(jdbc);
            seedProject(jdbc, "member-project", "member", true);
            seedProject(jdbc, "captain-project", "captain", true);
            seedProject(jdbc, "personal-project", "member", false);
            jdbc.update("UPDATE project SET state='CREATING' WHERE id='member-project'");
            seedOperation(jdbc, "member-project", "PENDING");
            seedOperation(jdbc, "captain-project", "COMMITTED");
            jdbc.update("""
                INSERT INTO team_material(id,team_id,uploaded_by,filename,media_type,size_bytes,sha256,extracted_text,created_at)
                VALUES ('material','team','captain','image.jpg','image/jpeg',1,?,'',UTC_TIMESTAMP(6))
                """, "a".repeat(64));
            new JdbcTeamMaterialBlobStore(jdbc).put("material", new byte[]{1});
            String shareToken = "a".repeat(43);
            jdbc.update("""
                INSERT INTO run_share(id,owner_id,source_project_id,source_run_id,source_project_name,token,title,
                    description,run_snapshot_json,log_text,created_at,expires_at,request_id,request_digest)
                VALUES ('share','member','member-project','old-run','member-project',?,'title','description','{}',
                    'logs',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 1 DAY),'request',?)
                """, shareToken, "b".repeat(64));
            jdbc.update("""
                INSERT INTO team_invitation(id,team_id,inviter_id,invitee_id,state,created_at)
                VALUES ('invite','team','captain','stranger','PENDING',UTC_TIMESTAMP(6))
                """);
            var entered = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            var fail = new AtomicBoolean(true);
            List<String> resources = new CopyOnWriteArrayList<>();
            List<String> disconnected = new CopyOnWriteArrayList<>();
            var gateway = mock(KubernetesGateway.class);
            doAnswer(call -> {
                String project = call.getArgument(0);
                resources.add(project);
                if (project.equals("captain-project") && fail.get()) {
                    entered.countDown();
                    if (!release.await(15, TimeUnit.SECONDS)) throw new AssertionError("test did not release cleanup");
                    throw new ApiException("PROJECT_CLEANUP_INCOMPLETE", 503, "Project cleanup is incomplete");
                }
                return null;
            }).when(gateway).deleteProjectResources(org.mockito.ArgumentMatchers.anyString());
            var transactions = new DataSourceTransactionManager(jdbc.getDataSource());
            var teams = new JdbcTeamStore(jdbc, transactions);
            var workspace = new WorkspaceJdbcStore(jdbc, transactions);
            try (var cleanup = reconciler(jdbc, teams, transactions, workspace, gateway, disconnected)) {
                var service = new TeamService(teams, TeamTaskAndProjectServiceTest.PROPERTIES, Clock.systemUTC(), cleanup::afterRequest);
                assertThatThrownBy(() -> service.disbandTeam("captain", "team", new TeamContracts.DisbandTeamRequest("Team")))
                    .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status()).isEqualTo(422));
                assertThat(service.disbandTeam("captain", "team", new TeamContracts.DisbandTeamRequest("team")).state())
                    .isEqualTo("DISBANDING");
                assertThat(disconnected).contains("captain-project", "member-project");
                assertThat(jdbc.queryForObject("SELECT state FROM team_invitation WHERE id='invite'", String.class))
                    .isEqualTo("CANCELLED");
                assertThat(workspace.markProjectReady("member-project")).isFalse();
                assertThat(workspace.beginPendingOperation("member-project", 0, new WorkspaceStore.OperationRecord(
                    "fenced", "member-project", 0, "a".repeat(64), "b".repeat(64), "r/fenced", "c".repeat(64))).projectLocked())
                    .isTrue();
                assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM team_material_blob", Integer.class)).isZero();
                var shares = new RunShareService(new JdbcRunShareStore(jdbc), new JdbcRunStore(jdbc),
                    new JdbcLogStore(jdbc), new com.fasterxml.jackson.databind.ObjectMapper());
                assertThatThrownBy(() -> shares.readPublic(shareToken)).isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.status()).isEqualTo(410);
                    assertThat(e.code()).isEqualTo("RUN_SHARE_REVOKED");
                });
                assertThat(jdbc.queryForObject("SELECT log_text FROM run_share WHERE id='share'", String.class)).isNull();
                cleanup.reconcileAll();
                assertThat(resources).containsExactly("captain-project");
                release.countDown();
                await(() -> workspace.findProject("member-project") == null);
                assertThat(teams.findTeam("team").orElseThrow().state()).isEqualTo("DISBANDING");
                assertThat(workspace.findProject("captain-project").state()).isEqualTo("DELETING");
                fail.set(false);
                await(() -> {
                    cleanup.reconcileAll();
                    return teams.findTeam("team").isEmpty();
                });
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM workspace_operation", Integer.class)).isZero();
                assertThat(workspace.findProject("personal-project")).isNotNull();
                assertThat(resources).containsOnly("captain-project", "member-project");
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    void activeAgentClaimDefersJobStopAndRestartSettlesThePersistedTeamIntent() throws Exception {
        try (var database = JdbcStoreTestSupport.create()) {
            var jdbc = database.jdbc();
            TeamTaskAndProjectServiceTest.seedTeams(jdbc);
            seedProject(jdbc, "member-project", "member", true);
            var store = new JdbcRunStore(jdbc);
            long token = store.acquireFencingToken().orElseThrow();
            jdbc.update("""
                INSERT INTO run(id,project_id,requested_revision,state,policy_json,job_ref,created_at,updated_at,fencing_token)
                VALUES ('run','member-project',0,'RUNNING',?,'manao-run',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?)
                """, "{\"runtime\":{\"javaMajor\":17,\"mavenMajor\":3},\"executionKind\":\"SERVICE\"}", token);
            jdbc.update("""
                INSERT INTO agent_task(id,project_id,owner_id,request_sha256,prompt,state,workspace_revision,created_at,updated_at)
                VALUES ('agent','member-project','member',?,'Task prompt','RUNNING',0,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
                """, "a".repeat(64));
            var transactions = new DataSourceTransactionManager(jdbc.getDataSource());
            var teams = new JdbcTeamStore(jdbc, transactions);
            var workspace = new WorkspaceJdbcStore(jdbc, transactions);
            var lifecycle = new ProjectLifecycleGate();
            var coordinator = mock(JobCoordinator.class);
            var gateway = mock(KubernetesGateway.class);
            var agent = mock(AgentTaskService.class);
            var claims = new AtomicBoolean(true);
            var closeRequested = new CountDownLatch(1);
            doAnswer(call -> {
                closeRequested.countDown();
                return null;
            }).when(agent).close("agent", "AI_CLOSED", "team disbanded");
            var runs = new RunService(store, coordinator, null, lifecycle, id -> {}, null, null, null);
            try (var cleanup = new TeamCleanupReconciler(jdbc, teams, new JdbcTeamMaterialBlobStore(jdbc),
                new JdbcRunShareStore(jdbc), new ProjectDeletionRepository(jdbc, transactions), workspace,
                lifecycle, mock(ProjectRuntimeCleaner.class), gateway, runs, () -> agent, id -> claims.get(),
                (id, runIds) -> {})) {
                var service = new TeamService(teams, TeamTaskAndProjectServiceTest.PROPERTIES,
                    Clock.systemUTC(), cleanup::afterRequest);
                service.disbandTeam("captain", "team", new TeamContracts.DisbandTeamRequest("team"));
                assertThat(closeRequested.await(10, TimeUnit.SECONDS)).isTrue();
                org.mockito.Mockito.verifyNoInteractions(coordinator, gateway);
                assertThat(store.findRun("run").orElseThrow().state()).isEqualTo(com.manao.poc4.persistence.RunState.RUNNING);
                claims.set(false);
                await(() -> {
                    cleanup.reconcileAll();
                    return "TEAM_DISBANDED".equals(store.findRun("run").orElseThrow().terminationIntent());
                });
                org.mockito.Mockito.when(coordinator.observe(org.mockito.ArgumentMatchers.any()))
                    .thenReturn(new JobCoordinator.JobObservation(JobCoordinator.ObservationKind.MISSING, null, null));
                var restarted = new RunObservationService(new JdbcRunStore(jdbc), coordinator, mock(RunLogIngestor.class));
                restarted.observe();
                var terminal = store.findRun("run").orElseThrow();
                assertThat(terminal.state()).isEqualTo(com.manao.poc4.persistence.RunState.CANCELLED);
                assertThat(terminal.terminationReason()).isEqualTo("TEAM_DISBANDED");
                org.mockito.Mockito.verifyNoInteractions(gateway);
                jdbc.update("UPDATE agent_task SET state='FAILED' WHERE id='agent'");
                await(() -> {
                    cleanup.reconcileAll();
                    return teams.findTeam("team").isEmpty();
                });
                assertThat(store.findRun("run")).isEmpty();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM agent_task", Integer.class)).isZero();
            }
        }
    }

    @Test
    void memberRemovalDisconnectsAndReconcilesOnlyThatMembersTeamProject() throws Exception {
        try (var db = JdbcStoreTestSupport.create()) {
            var jdbc = db.jdbc();
            TeamTaskAndProjectServiceTest.seedTeams(jdbc);
            seedProject(jdbc, "member-project", "member", true);
            seedProject(jdbc, "captain-project", "captain", true);
            seedOperation(jdbc, "member-project", "COMMITTED");
            var transactions = new DataSourceTransactionManager(jdbc.getDataSource());
            var teams = new JdbcTeamStore(jdbc, transactions);
            var workspace = new WorkspaceJdbcStore(jdbc, transactions);
            List<String> disconnected = new CopyOnWriteArrayList<>();
            var gateway = mock(KubernetesGateway.class);
            try (var cleanup = reconciler(jdbc, teams, transactions, workspace, gateway, disconnected)) {
                var service = new TeamService(teams, TeamTaskAndProjectServiceTest.PROPERTIES, Clock.systemUTC(), cleanup::afterRequest);
                assertThat(service.leaveTeam("member", "team")).isEqualTo(TeamContracts.MemberRemovalOutcome.REMOVING);
                assertThat(disconnected).containsOnly("member-project");
                assertThat(new TeamActivityGuard(jdbc).isProjectTeamActive("member-project")).isFalse();
                await(() -> teams.findMember("team", "member").isEmpty());
                assertThat(workspace.findProject("member-project")).isNull();
                assertThat(workspace.findProject("captain-project")).isNotNull();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM workspace_operation", Integer.class)).isZero();
                org.mockito.Mockito.verify(gateway).deleteProjectResources("member-project");
            }
        }
    }

    private static TeamCleanupReconciler reconciler(JdbcTemplate jdbc, JdbcTeamStore teams,
        DataSourceTransactionManager transactions, WorkspaceJdbcStore workspace, KubernetesGateway gateway,
        List<String> disconnected) {
        return new TeamCleanupReconciler(jdbc, teams, new JdbcTeamMaterialBlobStore(jdbc),
            new JdbcRunShareStore(jdbc), new ProjectDeletionRepository(jdbc, transactions), workspace,
            new ProjectLifecycleGate(), mock(ProjectRuntimeCleaner.class), gateway, mock(RunService.class),
            () -> null, id -> false, (id, runIds) -> disconnected.add(id));
    }

    private static void seedProject(JdbcTemplate jdbc, String id, String owner, boolean team) {
        jdbc.update("""
            INSERT IGNORE INTO team_task(id,team_id,title,description,template_id,created_by,created_at,updated_at)
            VALUES ('task','team','Template','Description','java-console','captain',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO project(id,owner_id,name,state,team_id,team_task_id,created_at,updated_at)
            VALUES (?,?,?,'READY',?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
            """, id, owner, id, team ? "team" : null, team ? "task" : null);
    }

    private static void seedOperation(JdbcTemplate jdbc, String project, String state) {
        jdbc.update("""
            INSERT INTO workspace_operation(id,project_id,expected_revision,before_sha256,after_sha256,
                receipt_path,receipt_sha256,state,created_at)
            VALUES (?,?,0,?,?,?,?,?,UTC_TIMESTAMP(6))
            """, "operation-" + project, project, "a".repeat(64), "b".repeat(64), "r/receipt", "c".repeat(64), state);
    }

    private static void await(BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!condition.getAsBoolean()) {
            if (System.nanoTime() >= end) throw new AssertionError("cleanup did not reach the expected state");
            Thread.sleep(30);
        }
    }
}
