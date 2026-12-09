package com.manao.poc4.project;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.config.SecurityConfig;
import com.manao.poc4.team.TeamContracts.ProjectTeamContext;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Conditional;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@Conditional(SecurityConfig.BackendAuthCondition.class)
public final class ProjectService {
    private final Store store;

    public ProjectService(Store store) { this.store = store; }

    @Autowired
    public ProjectService(JdbcTemplate jdbc, PlatformTransactionManager transactions) {
        this.store = new JdbcStore(jdbc, transactions, Clock.systemUTC());
    }

    public List<Project> list(String ownerId) { return list(ownerId, Scope.PERSONAL); }

    public List<Project> list(String ownerId, Scope scope) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.listForOwner(ownerId, scope);
        }
        return store.listForOwner(ownerId).stream()
            .filter(project -> switch (scope) {
                case PERSONAL -> project.teamContext() == null;
                case TEAM -> project.teamContext() != null;
                case ALL -> true;
            }).toList();
    }

    public int personalCount(String ownerId) {
        return store instanceof JdbcStore jdbcStore
            ? jdbcStore.personalCount(ownerId) : list(ownerId).size();
    }

    public Optional<Project> get(String ownerId, String projectId) {
        return Optional.ofNullable(store.findForOwner(ownerId, projectId));
    }

    /** Legacy name-only creation maps to the console template without dependencies or ports. */
    public Optional<Project> create(String ownerId, String name) {
        return create(ownerId, name, null, ProjectRuntimeSpec.console());
    }

    public Optional<Project> create(String ownerId, String name, String creationKey,
                                    ProjectRuntimeSpec runtime) {
        return createPersonal(ownerId, name, creationKey, runtime).map(Creation::project);
    }

    Optional<Creation> createPersonal(String ownerId, String name, String creationKey,
                                      ProjectRuntimeSpec runtime) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.createPersonal(ownerId, name, creationKey, runtime);
        }
        Optional<Project> replay = findReplay(ownerId, creationKey, runtime.creationDigest());
        if (replay.isPresent()) {
            return replay.map(project -> new Creation(project, true));
        }
        String id = UUID.randomUUID().toString();
        boolean created = store instanceof RuntimeStore runtimeStore
            ? runtimeStore.create(id, ownerId, name, creationKey, runtime)
            : store.create(id, ownerId, name);
        return created ? get(ownerId, id).map(project -> new Creation(project, false)) : Optional.empty();
    }

    /** Called inside the team transaction after the team lock and admission checks. */
    public Creation createTeamProject(String ownerId, String name, String creationKey,
                                      ProjectRuntimeSpec runtime, ProjectTeamContext context) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.insert(ownerId, name, creationKey, runtime, context);
        }
        throw new IllegalStateException("Team project creation requires JDBC storage");
    }

    /** Owner-scoped lookup of a keyed creation attempt. */
    public Optional<Project> findCreation(String ownerId, String creationKey) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.findAttempt(ownerId, creationKey).map(Attempt::project);
        }
        return creationKey != null && store instanceof RuntimeStore runtimeStore
            ? runtimeStore.findCreation(ownerId, creationKey) : Optional.empty();
    }

    public Optional<Project> findReplay(String ownerId, String creationKey, String digest) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.findAttempt(ownerId, creationKey)
                .map(attempt -> verifiedReplay(attempt, digest));
        }
        return findCreation(ownerId, creationKey).map(project -> {
            if (store instanceof RuntimeStore runtimeStore
                && !runtimeStore.matchesDigest(ownerId, creationKey, digest)) {
                throw mismatch();
            }
            return project;
        });
    }

    public boolean deleteProjectRow(String ownerId, String projectId) {
        if (store instanceof JdbcStore jdbcStore) {
            return jdbcStore.deleteProjectRow(ownerId, projectId);
        }
        return store instanceof RuntimeStore runtimeStore && runtimeStore.deleteProjectRow(ownerId, projectId);
    }

    private static Project verifiedReplay(Attempt attempt, String digest) {
        if (!digest.equals(attempt.digest())) {
            throw mismatch();
        }
        return attempt.project();
    }

    private static ApiException mismatch() {
        return new ApiException("CREATE_REQUEST_MISMATCH", 409, "Creation request does not match the original request");
    }

    private static ApiException nameTaken() {
        return new ApiException("PROJECT_NAME_TAKEN", 409, "Project name is already in use");
    }

    public enum Scope { PERSONAL, TEAM, ALL }

    public interface Store {
        List<Project> listForOwner(String ownerId);
        boolean create(String id, String ownerId, String name);
        Project findForOwner(String ownerId, String projectId);
    }

    public interface RuntimeStore extends Store {
        boolean create(String id, String ownerId, String name, String creationKey, ProjectRuntimeSpec runtime);
        boolean matchesDigest(String ownerId, String creationKey, String digest);
        Optional<Project> findCreation(String ownerId, String creationKey);
        boolean deleteProjectRow(String ownerId, String projectId);
    }

    public record Project(String id, String ownerId, String name, String state, Instant createdAt,
                          String failureReason, ProjectTeamContext teamContext) {
        public Project(String id, String ownerId, String name, String state,
                       Instant createdAt, String failureReason) {
            this(id, ownerId, name, state, createdAt, failureReason, null);
        }
    }

    public record Creation(Project project, boolean replay) {}
    private record Attempt(Project project, String digest) {}

    private static final class JdbcStore implements Store {
        private static final String PROJECT_COLUMNS = """
            SELECT p.id, p.owner_id, p.name, p.state, p.created_at, p.failure_reason, p.creation_digest,
                p.team_id, p.team_task_id, t.name AS team_name, tt.title AS team_task_title
              FROM project p
              LEFT JOIN team t ON t.id = p.team_id
              LEFT JOIN team_task tt ON tt.team_id = p.team_id AND tt.id = p.team_task_id
            """;

        private final JdbcTemplate jdbc;
        private final TransactionTemplate transaction;
        private final Clock clock;

        JdbcStore(JdbcTemplate jdbc, PlatformTransactionManager transactions, Clock clock) {
            this.jdbc = jdbc;
            this.transaction = new TransactionTemplate(transactions);
            transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
            this.clock = clock;
        }

        @Override public List<Project> listForOwner(String ownerId) {
            return listForOwner(ownerId, Scope.PERSONAL);
        }

        List<Project> listForOwner(String ownerId, Scope scope) {
            String filter = switch (scope) {
                case PERSONAL -> " AND p.team_id IS NULL";
                case TEAM -> " AND p.team_id IS NOT NULL";
                case ALL -> "";
            };
            return jdbc.query(PROJECT_COLUMNS + "WHERE p.owner_id = ?" + filter + " ORDER BY p.created_at, p.id",
                (rs, row) -> map(rs), ownerId);
        }

        int personalCount(String ownerId) {
            return jdbc.queryForObject(
                "SELECT COUNT(*) FROM project WHERE owner_id = ? AND team_id IS NULL", Integer.class, ownerId);
        }

        @Override public boolean create(String id, String ownerId, String name) {
            return createPersonal(id, ownerId, name, null, ProjectRuntimeSpec.console()).isPresent();
        }

        Optional<Creation> createPersonal(String ownerId, String name, String key, ProjectRuntimeSpec runtime) {
            return createPersonal(UUID.randomUUID().toString(), ownerId, name, key, runtime);
        }

        private Optional<Creation> createPersonal(String id, String ownerId, String name, String key,
                                                  ProjectRuntimeSpec runtime) {
            return transaction.execute(status -> {
                if (jdbc.queryForList("SELECT id FROM app_user WHERE id = ? FOR UPDATE",
                    String.class, ownerId).isEmpty()) {
                    return Optional.empty();
                }
                Optional<Attempt> replay = findAttempt(ownerId, key);
                if (replay.isPresent()) {
                    return replay.map(attempt -> new Creation(verifiedReplay(attempt, runtime.creationDigest()), true));
                }
                if (personalNameExists(ownerId, name)) {
                    throw nameTaken();
                }
                if (personalCount(ownerId) >= ProjectLimits.MAX_PROJECTS_PER_OWNER) {
                    return Optional.empty();
                }
                return Optional.of(insert(id, ownerId, name, key, runtime, null));
            });
        }

        Creation insert(String ownerId, String name, String key, ProjectRuntimeSpec runtime,
                        ProjectTeamContext context) {
            return insert(UUID.randomUUID().toString(), ownerId, name, key, runtime, context);
        }

        private Creation insert(String id, String ownerId, String name, String key,
                                ProjectRuntimeSpec runtime, ProjectTeamContext context) {
            String digest = context == null ? runtime.creationDigest()
                : runtime.creationDigest(context.teamId(), context.teamTaskId());
            Timestamp now = Timestamp.from(clock.instant());
            try {
                jdbc.update("""
                    INSERT INTO project (id, owner_id, name, state, workspace_revision, runtime_spec_json,
                        creation_key, creation_digest, endpoint_state, created_at, updated_at, team_id, team_task_id)
                    VALUES (?, ?, ?, 'CREATING', 0, ?, ?, ?, 'NONE', ?, ?, ?, ?)
                    """, id, ownerId, name, key == null ? null : runtime.toJson(), key,
                    key == null ? null : digest, now, now, context == null ? null : context.teamId(),
                    context == null ? null : context.teamTaskId());
            } catch (DuplicateKeyException duplicate) {
                Optional<Attempt> replay = findAttempt(ownerId, key);
                if (replay.isPresent()) {
                    return new Creation(verifiedReplay(replay.get(), digest), true);
                }
                if (context != null && !jdbc.queryForList(
                    "SELECT id FROM project WHERE team_task_id = ? AND owner_id = ?",
                    String.class, context.teamTaskId(), ownerId).isEmpty()) {
                    throw new ApiException("TEAM_TASK_PROJECT_ALREADY_EXISTS", 409, "A project already exists for this task");
                }
                if (context == null && personalNameExists(ownerId, name)) {
                    throw nameTaken();
                }
                throw duplicate;
            }
            return new Creation(findForOwner(ownerId, id), false);
        }

        private boolean personalNameExists(String ownerId, String name) {
            return !jdbc.queryForList(
                "SELECT id FROM project WHERE owner_id = ? AND name_scope = 'P' AND name = ?",
                String.class, ownerId, name).isEmpty();
        }

        Optional<Attempt> findAttempt(String ownerId, String creationKey) {
            if (creationKey == null) {
                return Optional.empty();
            }
            return jdbc.query(PROJECT_COLUMNS + "WHERE p.owner_id = ? AND p.creation_key = ?",
                (rs, row) -> new Attempt(map(rs), rs.getString("creation_digest")), ownerId, creationKey)
                .stream().findFirst();
        }

        boolean deleteProjectRow(String ownerId, String projectId) {
            return jdbc.update("DELETE FROM project WHERE id = ? AND owner_id = ?", projectId, ownerId) == 1;
        }

        @Override public Project findForOwner(String ownerId, String projectId) {
            return jdbc.query(PROJECT_COLUMNS + "WHERE p.id = ? AND p.owner_id = ?",
                (rs, row) -> map(rs), projectId, ownerId).stream().findFirst().orElse(null);
        }

        private static Project map(ResultSet rs) throws SQLException {
            String teamId = rs.getString("team_id");
            ProjectTeamContext context = teamId == null ? null : new ProjectTeamContext(teamId,
                rs.getString("team_name"), rs.getString("team_task_id"), rs.getString("team_task_title"));
            return new Project(rs.getString("id"), rs.getString("owner_id"), rs.getString("name"),
                rs.getString("state"), rs.getTimestamp("created_at").toInstant(),
                rs.getString("failure_reason"), context);
        }
    }
}
