package com.manao.poc4.team;

import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.CAPTAIN;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.MEMBER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.OTHER_TEAM;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.PROPERTIES;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.STRANGER;
import static com.manao.poc4.team.TeamTaskAndProjectServiceTest.TEAM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.team.TeamTaskService.CreateTeamTaskRequest;
import java.time.Clock;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

class TeamMaterialServiceTest {
    private JdbcStoreTestSupport database;
    private JdbcTemplate jdbc;
    private JdbcTeamStore teams;
    private JdbcTeamMaterialBlobStore blobs;
    private TeamMaterialService service;
    private byte[] image;

    @BeforeEach
    void setUp() throws Exception {
        database = JdbcStoreTestSupport.create();
        jdbc = database.jdbc();
        TeamTaskAndProjectServiceTest.seedTeams(jdbc);
        teams = new JdbcTeamStore(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()));
        blobs = new JdbcTeamMaterialBlobStore(jdbc);
        service = new TeamMaterialService(teams, jdbc, blobs, PROPERTIES, Clock.systemUTC());
        image = DocumentParserSupportTest.jpeg(2, 2);
    }

    @AfterEach
    void tearDown() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void scopesTasksAndMaterialsAndEnforcesMembershipBeforeParsing() {
        var tasks = new TeamTaskService(teams, jdbc, Clock.systemUTC());
        var foreign = tasks.createTask(CAPTAIN, OTHER_TEAM,
            new CreateTeamTaskRequest("Foreign", "Description", "java-console"));
        var local = tasks.createTask(CAPTAIN, TEAM,
            new CreateTeamTaskRequest("Local", "Description", "java-console"));
        assertCode("TEAM_TASK_NOT_FOUND", () -> service.upload(CAPTAIN, TEAM, foreign.id(), "sample.jpg", image));
        assertCode("TEAM_NOT_FOUND", () -> service.upload(MEMBER, TEAM, null, "bad.jpg", new byte[0]));
        assertCode("TEAM_MATERIAL_TOO_LARGE", () -> service.upload(CAPTAIN, TEAM, null, "empty.jpg", new byte[0]));
        assertCode("TEAM_MATERIAL_TOO_LARGE",
            () -> service.upload(CAPTAIN, TEAM, null, "large.jpg", new byte[8 * 1024 * 1024 + 1]));
        var shared = service.upload(CAPTAIN, TEAM, null, "sample.jpg", image);
        var scoped = service.upload(CAPTAIN, TEAM, local.id(), "scope.jpg", image);

        assertThat(service.list(MEMBER, TEAM, local.id())).containsExactly(scoped);
        assertCode("TEAM_TASK_NOT_FOUND", () -> service.list(MEMBER, TEAM, foreign.id()));
        assertThat(service.download(MEMBER, TEAM, shared.id()).body()).isEqualTo(image);
        assertCode("TEAM_NOT_FOUND", () -> service.list(STRANGER, TEAM, null));
        assertCode("TEAM_NOT_FOUND", () -> service.download(STRANGER, TEAM, shared.id()));
        assertCode("TEAM_MATERIAL_NOT_FOUND", () -> service.download(CAPTAIN, OTHER_TEAM, shared.id()));
        assertCode("TEAM_NOT_FOUND", () -> service.delete(MEMBER, TEAM, shared.id()));
        jdbc.update("UPDATE team SET state = 'DISBANDING' WHERE id = ?", TEAM);
        assertCode("TEAM_DISBANDING", () -> service.download(MEMBER, TEAM, shared.id()));
        assertCode("TEAM_DISBANDING", () -> service.delete(CAPTAIN, TEAM, shared.id()));
    }

    @Test
    void serializesConcurrentQuotaAllocationAndDeletionReleasesIt() throws Exception {
        var policies = new TeamProperties(5, 5, 5, new TeamProperties.Material(8_388_608, 1, image.length * 2L));
        var limited = new TeamMaterialService(teams, jdbc, blobs, policies, Clock.systemUTC());
        var pool = Executors.newFixedThreadPool(2);
        try {
            var start = new CountDownLatch(1);
            var first = pool.submit(() -> uploadAfter(start, limited));
            var second = pool.submit(() -> uploadAfter(start, limited));
            start.countDown();
            assertThat(new String[]{first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)})
                .containsExactlyInAnyOrder("STORED", "TEAM_MATERIAL_QUOTA_EXCEEDED");
        } finally {
            pool.shutdownNow();
        }
        var stored = limited.list(CAPTAIN, TEAM, null);
        assertThat(stored).hasSize(1);
        limited.delete(CAPTAIN, TEAM, stored.get(0).id());
        assertThat(blobs.load(stored.get(0).id())).isEmpty();
        limited.upload(CAPTAIN, TEAM, null, "replacement.jpg", image);
    }

    @Test
    void enforcesByteQuotaAndScopesBulkBlobDeletion() {
        var policies = new TeamProperties(5, 5, 5, new TeamProperties.Material(8_388_608, 30, image.length));
        var limited = new TeamMaterialService(teams, jdbc, blobs, policies, Clock.systemUTC());
        var first = limited.upload(CAPTAIN, TEAM, null, "first.jpg", image);
        assertCode("TEAM_MATERIAL_QUOTA_EXCEEDED", () -> limited.upload(CAPTAIN, TEAM, null, "second.jpg", image));
        var foreign = limited.upload(CAPTAIN, OTHER_TEAM, null, "foreign.jpg", image);
        blobs.deleteAllForTeam(TEAM);
        assertThat(blobs.load(first.id())).isEmpty();
        assertThat(blobs.load(foreign.id())).contains(image);
        assertThat(limited.list(CAPTAIN, TEAM, null)).containsExactly(first);
    }

    @Test
    void rollsBackMetadataWhenWritingBlobFails() {
        TeamMaterialBlobStore failing = new TeamMaterialBlobStore() {
            @Override public void put(String id, byte[] body) {
                blobs.put(id, body);
                throw new IllegalStateException("Forced blob write failure");
            }
            @Override public Optional<byte[]> load(String id) { return blobs.load(id); }
            @Override public void delete(String id) { blobs.delete(id); }
            @Override public void deleteAllForTeam(String teamId) { blobs.deleteAllForTeam(teamId); }
        };
        var broken = new TeamMaterialService(teams, jdbc, failing, PROPERTIES, Clock.systemUTC());
        assertThatThrownBy(() -> broken.upload(CAPTAIN, TEAM, null, "sample.jpg", image))
            .isInstanceOf(IllegalStateException.class);
        assertThat(service.list(CAPTAIN, TEAM, null)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM team_material_blob", Integer.class)).isZero();
    }

    private String uploadAfter(CountDownLatch start, TeamMaterialService limited) throws InterruptedException {
        start.await();
        try {
            limited.upload(CAPTAIN, TEAM, null, "concurrent.jpg", image);
            return "STORED";
        } catch (ApiException exception) {
            return exception.code();
        }
    }

    private static void assertCode(String code, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOfSatisfying(ApiException.class,
            exception -> assertThat(exception.code()).isEqualTo(code));
    }
}
