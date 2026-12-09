package com.manao.poc4.team;

import com.manao.poc4.ai.AgentTaskService;
import com.manao.poc4.kubernetes.KubernetesGateway;
import com.manao.poc4.project.ProjectDeletionRepository;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.project.ProjectRuntimeCleaner;
import com.manao.poc4.run.RunService;
import com.manao.poc4.share.JdbcRunShareStore;
import com.manao.poc4.workspace.WorkspaceJdbcStore;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

/** Resumes cleanup from durable DISBANDING and REMOVING states. */
public final class TeamCleanupReconciler implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(TeamCleanupReconciler.class);

    private final JdbcTemplate jdbc;
    private final JdbcTeamStore teams;
    private final TeamMaterialBlobStore blobs;
    private final JdbcRunShareStore shares;
    private final ProjectDeletionRepository deletions;
    private final WorkspaceJdbcStore workspace;
    private final ProjectLifecycleGate lifecycle;
    private final ProjectRuntimeCleaner runtime;
    private final KubernetesGateway kubernetes;
    private final RunService runs;
    private final Supplier<AgentTaskService> agentTasks;
    private final Predicate<String> hasLiveToolClaims;
    private final BiConsumer<String, List<String>> disconnect;
    private final Set<String> inFlight = ConcurrentHashMap.newKeySet();
    private final ThreadPoolExecutor cleanup = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(64), runnable -> {
            Thread thread = new Thread(runnable, "team-cleanup");
            thread.setDaemon(true);
            return thread;
        });

    public TeamCleanupReconciler(JdbcTemplate jdbc, JdbcTeamStore teams, TeamMaterialBlobStore blobs,
                                 JdbcRunShareStore shares, ProjectDeletionRepository deletions,
                                 WorkspaceJdbcStore workspace, ProjectLifecycleGate lifecycle,
                                 ProjectRuntimeCleaner runtime, KubernetesGateway kubernetes, RunService runs,
                                 Supplier<AgentTaskService> agentTasks, Predicate<String> hasLiveToolClaims,
                                 BiConsumer<String, List<String>> disconnect) {
        this.jdbc = jdbc;
        this.teams = teams;
        this.blobs = blobs;
        this.shares = shares;
        this.deletions = deletions;
        this.workspace = workspace;
        this.lifecycle = lifecycle;
        this.runtime = runtime;
        this.kubernetes = kubernetes;
        this.runs = runs;
        this.agentTasks = agentTasks;
        this.hasLiveToolClaims = hasLiveToolClaims;
        this.disconnect = disconnect;
    }

    /** The API calls this after the state transition commits. */
    public void afterRequest(String teamId, String ownerId) {
        try {
            for (String projectId : projectIds(teamId, ownerId)) {
                disconnectProject(teamId, projectId);
            }
        } finally {
            triggerAsync(teamId);
        }
    }

    public void reconcileAll() {
        jdbc.queryForList("""
            SELECT id FROM team WHERE state = 'DISBANDING'
            UNION
            SELECT team_id FROM team_member WHERE state = 'REMOVING'
            """, String.class).forEach(this::triggerAsync);
    }

    public void triggerAsync(String teamId) {
        if (!inFlight.add(teamId)) return;
        try {
            cleanup.execute(() -> {
                try {
                    reconcile(teamId);
                } catch (RuntimeException ex) {
                    LOG.warn("Team cleanup will retry: teamId={}", teamId, ex);
                } finally {
                    inFlight.remove(teamId);
                }
            });
        } catch (RejectedExecutionException ex) {
            inFlight.remove(teamId);
            // The next scan retries the persisted work when the executor has room.
        }
    }

    private void reconcile(String teamId) {
        var team = teams.findTeam(teamId).orElse(null);
        if (team == null) return;
        if ("DISBANDING".equals(team.state())) {
            reconcileScope(teamId, null);
        } else {
            for (String owner : jdbc.queryForList("""
                SELECT user_id FROM team_member WHERE team_id = ? AND state = 'REMOVING'
                """, String.class, teamId)) {
                reconcileScope(teamId, owner);
            }
        }
    }

    private void reconcileScope(String teamId, String ownerId) {
        List<String> projects = projectIds(teamId, ownerId);
        for (String projectId : projects) disconnectProject(teamId, projectId);
        shares.revokeAndPurgeByProjects(projects);
        if (ownerId == null) {
            teams.inTransaction(() -> {
                if (teams.lockTeam(teamId).filter(team -> "DISBANDING".equals(team.state())).isPresent()) {
                    blobs.deleteAllForTeam(teamId);
                    jdbc.update("DELETE FROM team_material WHERE team_id = ?", teamId);
                }
                return null;
            });
        }
        for (String projectId : projects) {
            try {
                cleanProject(teamId, projectId);
            } catch (RuntimeException ex) {
                LOG.warn("Team project cleanup will retry: teamId={} projectId={}", teamId, projectId, ex);
            }
        }
        finish(teamId, ownerId);
    }

    private void disconnectProject(String teamId, String projectId) {
        try {
            disconnect.accept(projectId, deletions.runIdsForTeamCleanup(teamId, projectId));
        } catch (RuntimeException ex) {
            LOG.warn("Team project disconnect will retry: projectId={}", projectId, ex);
        }
    }

    private void cleanProject(String teamId, String projectId) {
        List<String> tasks = jdbc.queryForList(
            "SELECT id FROM agent_task WHERE active_project = ?", String.class, projectId);
        if (tasks.stream().anyMatch(hasLiveToolClaims)) {
            // A live application tool claim may still be creating the registered Job.
            closeAgentTasks(tasks);
            return;
        }
        List<String> stoppingRuns = jdbc.queryForList(
            "SELECT id FROM run WHERE project_id = ? AND active_run_marker = 1", String.class, projectId);
        for (String runId : stoppingRuns) runs.stopForTeamCleanup(projectId, runId);
        if (!tasks.isEmpty()) {
            closeAgentTasks(tasks);
            return;
        }
        if (!stoppingRuns.isEmpty()) return;

        try (var lease = lifecycle.tryAcquire(projectId).orElse(null)) {
            if (lease == null) return;
            var began = teams.inTransaction(() -> {
                var result = deletions.beginForTeamCleanup(teamId, projectId);
                if (result == ProjectDeletionRepository.BeginDeletion.STARTED
                    || result == ProjectDeletionRepository.BeginDeletion.RESUMED) {
                    workspace.failPendingOperationsForTeamCleanup(projectId);
                }
                return result;
            });
            if (began != ProjectDeletionRepository.BeginDeletion.STARTED
                && began != ProjectDeletionRepository.BeginDeletion.RESUMED) return;

            runtime.closeProject(projectId, deletions.runIdsForTeamCleanup(teamId, projectId));
            kubernetes.deleteProjectResources(projectId);
            if (!workspace.deleteProjectForTeamCleanup(teamId, projectId)) {
                throw new IllegalStateException("Team project deletion was not confirmed");
            }
        }
    }

    private void closeAgentTasks(List<String> tasks) {
        var service = agentTasks.get();
        if (service != null) {
            for (String taskId : tasks) service.close(taskId, "AI_CLOSED", "team disbanded");
        }
    }

    private void finish(String teamId, String ownerId) {
        teams.inTransaction(() -> {
            var team = teams.lockTeam(teamId).orElse(null);
            if (team == null || !projectIds(teamId, ownerId).isEmpty()) return null;
            if (ownerId != null) {
                jdbc.update("DELETE FROM team_member WHERE team_id = ? AND user_id = ? AND state = 'REMOVING'",
                    teamId, ownerId);
            } else if ("DISBANDING".equals(team.state()) && jdbc.queryForObject(
                "SELECT COUNT(*) FROM team_material WHERE team_id = ?", Integer.class, teamId) == 0) {
                jdbc.update("DELETE FROM team_task WHERE team_id = ?", teamId);
                jdbc.update("DELETE FROM team_invitation WHERE team_id = ?", teamId);
                jdbc.update("DELETE FROM team_member WHERE team_id = ?", teamId);
                jdbc.update("DELETE FROM team WHERE id = ? AND state = 'DISBANDING'", teamId);
            }
            return null;
        });
    }

    private List<String> projectIds(String teamId, String ownerId) {
        return ownerId == null
            ? jdbc.queryForList("SELECT id FROM project WHERE team_id = ? ORDER BY id", String.class, teamId)
            : jdbc.queryForList("SELECT id FROM project WHERE team_id = ? AND owner_id = ? ORDER BY id",
                String.class, teamId, ownerId);
    }

    @Override
    public void close() {
        cleanup.shutdownNow();
    }
}
