package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.persistence.JdbcStoreTestSupport;
import com.manao.poc4.project.ProjectCreationService;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.project.RuntimeTemplate;
import com.manao.poc4.team.TeamProjectService.CreateTeamProjectRequest;
import com.manao.poc4.team.TeamTaskService.CreateTeamTaskRequest;
import com.manao.poc4.team.TeamTaskService.UpdateTeamTaskRequest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

class TeamTaskAndProjectServiceTest {
    static final String CAPTAIN = "captain";
    static final String MEMBER = "member";
    static final String STRANGER = "stranger";
    static final String TEAM = "team";
    static final String OTHER_TEAM = "other-team";
    static final TeamProperties PROPERTIES = new TeamProperties(5, 5, 5,
        new TeamProperties.Material(8_388_608, 30, 67_108_864));
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-09T12:00:00Z"), ZoneOffset.UTC);

    private JdbcStoreTestSupport database;
    private JdbcTemplate jdbc;
    private TeamTaskService tasks;
    private ProjectService projects;
    private TeamProjectService teamProjects;

    @BeforeEach
    void setUp() {
        database = JdbcStoreTestSupport.create();
        jdbc = database.jdbc();
        seedTeams(jdbc);
        var transactions = new DataSourceTransactionManager(jdbc.getDataSource());
        var store = new JdbcTeamStore(jdbc, transactions);
        tasks = new TeamTaskService(store, jdbc, CLOCK);
        projects = new ProjectService(jdbc, transactions);
        teamProjects = new TeamProjectService(store, tasks, PROPERTIES, projects,
            new ProjectCreationService(projects, null, null, null, Set.of()));
    }

    @AfterEach
    void tearDown() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void onlyTheCaptainCanPublishOrUpdateAndAllRuntimeTemplatesCanBeLocked() {
        for (RuntimeTemplate template : RuntimeTemplate.values()) {
            var task = createTask(template);
            assertThat(task.templateId()).isEqualTo(template.id());
            assertThat(task.createdBy()).isEqualTo(CAPTAIN);
            assertThat(task.createdAt()).isEqualTo(CLOCK.instant());
        }
        assertThat(tasks.listTasks(MEMBER, TEAM)).hasSize(RuntimeTemplate.values().length);
        expectCode("VALIDATION_ERROR", () -> tasks.createTask(CAPTAIN, TEAM,
            new CreateTeamTaskRequest("Title", "Requirements", "missing-template")));
        expectCode("TEAM_NOT_FOUND", () -> tasks.createTask(MEMBER, TEAM,
            new CreateTeamTaskRequest("Title", "Requirements", RuntimeTemplate.JAVA_CONSOLE.id())));
        expectCode("TEAM_NOT_FOUND", () -> tasks.listTasks(STRANGER, TEAM));

        var task = createTask(RuntimeTemplate.JAVA_CONSOLE);
        expectCode("TEAM_NOT_FOUND", () -> tasks.updateTask(MEMBER, TEAM, task.id(),
            new UpdateTeamTaskRequest("Should not persist", null)));
        var updated = tasks.updateTask(CAPTAIN, TEAM, task.id(), new UpdateTeamTaskRequest("Updated", null));
        assertThat(updated.title()).isEqualTo("Updated");
        assertThat(updated.description()).isEqualTo(task.description());
        assertThat(updated.templateId()).isEqualTo(task.templateId());
    }

    @Test
    void memberAndCaptainCanCreateButOnlySeeTheirOwnProjectSummary() {
        var task = createTask(RuntimeTemplate.JAVA_CONSOLE);
        var captainProject = teamProjects.createTaskProject(CAPTAIN, TEAM, task.id(), request("captain-key"));
        var memberProject = teamProjects.createTaskProject(MEMBER, TEAM, task.id(), request("member-key"));

        assertThat(captainProject.id()).isNotEqualTo(memberProject.id());
        var detail = tasks.getTask(MEMBER, TEAM, task.id());
        assertThat(detail.task().projectCount()).isEqualTo(2);
        assertThat(detail.task().myProjectId()).isEqualTo(memberProject.id());
        assertThat(detail.myProject().id()).isEqualTo(memberProject.id());
        assertThat(detail.template().id()).isEqualTo(RuntimeTemplate.JAVA_CONSOLE.id());
        assertThat(tasks.listTasks(CAPTAIN, TEAM)).singleElement()
            .extracting(TeamContracts.TeamTaskView::myProjectId).isEqualTo(captainProject.id());

        expectCode("TEAM_TASK_PROJECT_ALREADY_EXISTS",
            () -> teamProjects.createTaskProject(MEMBER, TEAM, task.id(), request("different-key")));
    }

    @Test
    void personalQuotaAndNamesAreIndependentOfTeamProjects() {
        for (int index = 0; index < 8; index++) {
            assertThat(projects.create(MEMBER, index == 0 ? "Shared name" : "Personal " + index)).isPresent();
        }
        var task = createTask(RuntimeTemplate.JAVA_CONSOLE);
        assertThat(teamProjects.createTaskProject(MEMBER, TEAM, task.id(), request("member-key"))).isNotNull();
        assertThat(teamProjects.createTaskProject(CAPTAIN, TEAM, task.id(), request("captain-key"))).isNotNull();
        for (int index = 0; index < 8; index++) {
            assertThat(projects.create(CAPTAIN, index == 0 ? "Shared name" : "Personal " + index)).isPresent();
        }
        assertThat(projects.list(MEMBER)).hasSize(8);
        assertThat(projects.list(CAPTAIN)).hasSize(8);
    }

    @Test
    void taskDetailOnlyIncludesMaterialMetadataAttachedToThatTask() {
        var task = createTask(RuntimeTemplate.JAVA_CONSOLE);
        var otherTask = createTask(RuntimeTemplate.JAVA_CONSOLE);
        attachMaterial("attached", task.id());
        attachMaterial("other-task", otherTask.id());
        attachMaterial("team-wide", null);

        assertThat(tasks.getTask(MEMBER, TEAM, task.id()).materials()).singleElement()
            .satisfies(material -> {
                assertThat(material.id()).isEqualTo("attached");
                assertThat(material.previewAvailable()).isTrue();
                assertThat(material.teamTaskId()).isEqualTo(task.id());
            });
    }

    @Test
    void templateAndTaskScopeArePartOfTheAuthorizedCreationContract() {
        var first = createTask(RuntimeTemplate.JAVA_CONSOLE);
        var second = createTask(RuntimeTemplate.JAVA_CONSOLE);
        expectCode("TEAM_TEMPLATE_LOCKED", () -> teamProjects.createTaskProject(MEMBER, TEAM, first.id(),
            new CreateTeamProjectRequest("Project", "member-key", RuntimeTemplate.PYTHON_CONSOLE.id(),
                null, null, null)));
        expectCode("TEAM_TASK_NOT_FOUND",
            () -> teamProjects.createTaskProject(CAPTAIN, OTHER_TEAM, first.id(), request("captain-key")));
        var created = teamProjects.createTaskProject(MEMBER, TEAM, first.id(), request("member-key"));
        assertThat(teamProjects.createTaskProject(MEMBER, TEAM, first.id(), request("member-key")).id())
            .isEqualTo(created.id());
        expectCode("CREATE_REQUEST_MISMATCH",
            () -> teamProjects.createTaskProject(MEMBER, TEAM, second.id(), request("member-key")));

        jdbc.update("UPDATE team_member SET state = 'REMOVING' WHERE team_id = ? AND user_id = ?", TEAM, MEMBER);
        expectCode("TEAM_NOT_FOUND",
            () -> teamProjects.createTaskProject(MEMBER, TEAM, first.id(), request("member-key")));
        jdbc.update("UPDATE team SET state = 'DISBANDING' WHERE id = ?", TEAM);
        expectCode("TEAM_DISBANDING", () -> tasks.getTask(CAPTAIN, TEAM, first.id()));
    }

    @Test
    void fullTeamStillReplaysAnExistingRequestWithoutReservingAnotherRow() {
        var original = createTask(RuntimeTemplate.JAVA_CONSOLE);
        var created = teamProjects.createTaskProject(MEMBER, TEAM, original.id(), request("original"));
        for (int index = 1; index < 5; index++) {
            var task = createTask(RuntimeTemplate.JAVA_CONSOLE);
            teamProjects.createTaskProject(CAPTAIN, TEAM, task.id(), request("additional-" + index));
        }

        var next = createTask(RuntimeTemplate.JAVA_CONSOLE);
        expectCode("TEAM_PROJECT_LIMIT_REACHED",
            () -> teamProjects.createTaskProject(MEMBER, TEAM, next.id(), request("over-limit")));
        assertThat(teamProjects.createTaskProject(MEMBER, TEAM, original.id(), request("original")).id())
            .isEqualTo(created.id());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM project WHERE team_id = ?", Integer.class, TEAM))
            .isEqualTo(5);
    }

    private TeamContracts.TeamTaskView createTask(RuntimeTemplate template) {
        return tasks.createTask(CAPTAIN, TEAM, new CreateTeamTaskRequest("Task", "Requirements", template.id()));
    }

    private void attachMaterial(String id, String taskId) {
        jdbc.update("""
            INSERT INTO team_material(id, team_id, team_task_id, uploaded_by, filename, media_type,
                size_bytes, sha256, extracted_text, preview_json, created_at)
            VALUES (?, ?, ?, ?, 'requirements.docx', 'application/docx', 10, ?, 'Text', '{}', ?)
            """, id, TEAM, taskId, CAPTAIN, "a".repeat(64), Timestamp.from(CLOCK.instant()));
    }

    private static CreateTeamProjectRequest request(String key) {
        return new CreateTeamProjectRequest("Shared name", key, null, null, null, null);
    }

    private static void expectCode(String code, Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ApiException.class,
            error -> assertThat(error.code()).isEqualTo(code));
    }

    static void seedTeams(JdbcTemplate jdbc) {
        Timestamp now = Timestamp.from(CLOCK.instant());
        for (String id : new String[]{CAPTAIN, MEMBER, STRANGER}) {
            jdbc.update("INSERT INTO app_user(id, username, password_hash, created_at) VALUES (?, ?, 'hash', ?)",
                id, id, now);
        }
        for (String id : new String[]{TEAM, OTHER_TEAM}) {
            jdbc.update("""
                INSERT INTO team(id, name, description, captain_id, state, created_at, updated_at)
                VALUES (?, ?, 'Description', ?, 'ACTIVE', ?, ?)
                """, id, id, CAPTAIN, now, now);
            jdbc.update("""
                INSERT INTO team_member(team_id, user_id, role, state, joined_at)
                VALUES (?, ?, 'CAPTAIN', 'ACTIVE', ?)
                """, id, CAPTAIN, now);
        }
        jdbc.update("""
            INSERT INTO team_member(team_id, user_id, role, state, joined_at)
            VALUES (?, ?, 'MEMBER', 'ACTIVE', ?)
            """, TEAM, MEMBER, now);
    }
}
