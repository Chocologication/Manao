package com.manao.poc4.project;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.kubernetes.KubernetesGateway;
import com.manao.poc4.kubernetes.WorkspaceResourceFactory;
import com.manao.poc4.recovery.ProjectRecoveryService;
import com.manao.poc4.team.TeamActivityGuard;
import com.manao.poc4.workspace.WorkspaceService;
import com.manao.poc4.workspace.WorkspaceStore;
import com.manao.poc4.workspace.WorkspaceTemplate;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Fixed project creation order: CREATING row exists -> PVC -> initializer pod (root mount,
 * fixed UID/GID probe) -> workspace pod + Service (subPath) -> wait ready -> write the fixed
 * template through the internal workspace API -> READY. Any failure records FAILED and removes
 * only this request's label-scoped resources unless a one-shot diagnostic hold has claimed it.
 */
public final class ProjectProvisioningService {
    private static final Logger LOG = LoggerFactory.getLogger(ProjectProvisioningService.class);
    public static final String WORKSPACE_STORAGE_MISSING = "WORKSPACE_STORAGE_MISSING";

    private final WorkspaceStore store;
    private final KubernetesGateway gateway;
    private final WorkspaceService workspace;
    private final WorkspaceResourceFactory factory;
    private final WorkspaceTemplate template;
    private final String capabilityPublicKeyBase64;
    private final WorkspaceBridge bridge;
    private final Predicate<WorkspaceStore.ProjectRecord> diagnosticHoldSelector;
    private final int pollAttempts;
    private final long pollIntervalMillis;
    private final ProjectLifecycleGate lifecycle;
    private final ProjectRuntimeStore runtimeStore;
    private final ProjectDependencies dependencies;
    private final TeamActivityGuard teams;
    private final java.util.concurrent.ExecutorService executor =
        java.util.concurrent.Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "project-provisioning");
            thread.setDaemon(true);
            return thread;
        });

    /** 6A bridge lifecycle hooks; null in 6B where the Service is reachable in-namespace. */
    public interface WorkspaceBridge {
        void allocate(String projectId);

        void release(String projectId);

        /** Keeps a diagnostic bridge from being automatically recreated during evidence capture. */
        default void hold(String projectId) { }
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, null, null, 240, 500);
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, bridge, null, 240, 500);
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge,
                                      int pollAttempts, long pollIntervalMillis) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, bridge, null,
            pollAttempts, pollIntervalMillis);
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge,
                                      Predicate<WorkspaceStore.ProjectRecord> diagnosticHoldSelector,
                                      int pollAttempts, long pollIntervalMillis) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, bridge,
            diagnosticHoldSelector, pollAttempts, pollIntervalMillis, new ProjectLifecycleGate());
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge,
                                      Predicate<WorkspaceStore.ProjectRecord> diagnosticHoldSelector,
                                      int pollAttempts, long pollIntervalMillis, ProjectLifecycleGate lifecycle) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, bridge,
            diagnosticHoldSelector, pollAttempts, pollIntervalMillis, lifecycle, null, null);
    }

    /** Full form: the runtime store supplies the project spec, the dependencies get provisioned with it. */
    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge,
                                      Predicate<WorkspaceStore.ProjectRecord> diagnosticHoldSelector,
                                      int pollAttempts, long pollIntervalMillis, ProjectLifecycleGate lifecycle,
                                      ProjectRuntimeStore runtimeStore, ProjectDependencies dependencies) {
        this(store, gateway, workspace, factory, template, capabilityPublicKeyBase64, bridge,
            diagnosticHoldSelector, pollAttempts, pollIntervalMillis, lifecycle, runtimeStore, dependencies, null);
    }

    public ProjectProvisioningService(WorkspaceStore store, KubernetesGateway gateway, WorkspaceService workspace,
                                      WorkspaceResourceFactory factory, WorkspaceTemplate template,
                                      String capabilityPublicKeyBase64, WorkspaceBridge bridge,
                                      Predicate<WorkspaceStore.ProjectRecord> diagnosticHoldSelector,
                                      int pollAttempts, long pollIntervalMillis, ProjectLifecycleGate lifecycle,
                                      ProjectRuntimeStore runtimeStore, ProjectDependencies dependencies,
                                      TeamActivityGuard teams) {
        this.store = store;
        this.gateway = gateway;
        this.workspace = workspace;
        this.factory = factory;
        this.template = template;
        this.capabilityPublicKeyBase64 = capabilityPublicKeyBase64;
        this.bridge = bridge;
        this.diagnosticHoldSelector = diagnosticHoldSelector;
        this.pollAttempts = pollAttempts;
        this.pollIntervalMillis = pollIntervalMillis;
        this.lifecycle = lifecycle;
        this.runtimeStore = runtimeStore;
        this.dependencies = dependencies;
        this.teams = teams;
    }

    /** Creation returns CREATING to the browser immediately; provisioning continues in background. */
    public void provisionAsync(String projectId) {
        executor.execute(() -> provision(projectId));
    }

    public void provision(String projectId) {
        try (var lease = lifecycle.tryAcquire(projectId).orElse(null)) {
            if (lease == null) {
                return;
            }
            WorkspaceStore.ProjectRecord project = store.findProject(projectId);
            if (project == null || !"CREATING".equals(project.state())) {
                return;
            }
            provisionHeld(projectId);
        }
    }

    /** Restores only runtime resources for an existing project; never bootstraps or writes files. */
    public void ensureWorkspaceAvailable(String projectId) {
        try (var lease = lifecycle.tryAcquire(projectId).orElseThrow(
                () -> new ApiException("PROJECT_BUSY", 409, "Project is busy"))) {
            WorkspaceStore.ProjectRecord project = store.findProject(projectId);
            if (project == null || !"READY".equals(project.state())) {
                return;
            }
            requireActiveTeam(projectId);
            if (!gateway.projectPvcExists(projectId)) {
                store.markProjectFailed(projectId, WORKSPACE_STORAGE_MISSING);
                return;
            }
            boolean podReady = gateway.workspacePodReady(projectId);
            boolean serviceExists = gateway.workspaceServiceExists(projectId);
            if (podReady && serviceExists) {
                return;
            }
            if (!podReady) {
                // The gateway creates only if absent, preserving an existing Pending/Running Pod.
                gateway.createPod(factory.createWorkspacePod(projectId, capabilityPublicKeyBase64));
            }
            if (!serviceExists) {
                gateway.createService(factory.createWorkspaceService(projectId));
            }
            if (!podReady && !awaitWorkspacePod(projectId)) {
                throw new ApiException("INTERNAL_ERROR", 503, "Workspace is temporarily unavailable; retry opening the project");
            }
            if (bridge != null) {
                bridge.release(projectId);
                bridge.allocate(projectId);
            }
        } catch (ApiException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            // An API/transport error is not evidence that storage disappeared. Preserve all data.
            LOG.warn("workspace recovery failed: projectId={} failureClass={}", projectId, ex.getClass().getSimpleName());
            throw new ApiException("INTERNAL_ERROR", 503, "Workspace is temporarily unavailable; retry opening the project");
        }
    }

    private void provisionHeld(String projectId) {
        try {
            provisionInternal(projectId);
        } catch (Exception ex) {
            if (ex instanceof ApiException api && "PROJECT_LOCKED".equals(api.code())
                && teams != null && !teams.isProjectTeamActive(projectId)) {
                cleanup(projectId);
                return;
            }
            WorkspaceStore.ProjectRecord failedProject = store.findProject(projectId);
            boolean hold = diagnosticHoldSelector != null && diagnosticHoldSelector.test(failedProject);
            if (hold) {
                if (bridge != null) bridge.hold(projectId);
                LOG.warn("project provisioning failed; preserving diagnostic resources: projectId={} failureClass={}",
                    projectId, ex.getClass().getSimpleName());
            } else {
                LOG.warn("project provisioning failed; cleaning up label-scoped resources", ex);
                cleanup(projectId);
            }
            store.markProjectFailed(projectId, hold
                ? "WORKSPACE_RECONCILIATION_REQUIRED"
                : ProjectRecoveryService.CREATION_FAILED);
        }
    }

    private void provisionInternal(String projectId) {
        requireActiveTeam(projectId);
        // The spec was written with the creation row; it decides dependencies and template shape.
        ProjectRuntimeSpec spec = runtimeStore == null
            ? ProjectRuntimeSpec.console() : runtimeStore.loadSpec(projectId);
        gateway.createPvc(factory.createPvc(projectId));
        if (dependencies != null) {
            // MySQL/Redis come up alongside the workspace bootstrap; a failure here fails the
            // creation through the same label-scoped cleanup path.
            dependencies.ensure(projectId, spec);
        }
        gateway.createPod(factory.createInitializerPod(projectId));
        if (!awaitInitializer(projectId)) {
            throw new IllegalStateException("initializer did not succeed");
        }
        gateway.createPod(factory.createWorkspacePod(projectId, capabilityPublicKeyBase64));
        gateway.createService(factory.createWorkspaceService(projectId));
        if (!gateway.workspacePodReady(projectId) && !awaitWorkspacePod(projectId)) {
            throw new IllegalStateException("workspace pod did not become ready");
        }
        if (bridge != null) {
            bridge.allocate(projectId); // 6A: the bridge must exist before the first template write
        }
        writeTemplate(projectId, spec);
        if (!store.markProjectReady(projectId)) {
            cleanup(projectId);
            return;
        }
        // Background cleanup: delete the one-shot initializer after the project is READY.
        // Failure to delete does not block the project from being usable.
        cleanupInitializer(projectId);
    }

    private void cleanupInitializer(String projectId) {
        try {
            gateway.deletePod(WorkspaceResourceFactory.initializerPodName(projectId));
        } catch (RuntimeException ex) {
            LOG.warn("initializer cleanup failed but project is already READY: projectId={}", projectId, ex);
        }
    }

    private boolean awaitInitializer(String projectId) {
        for (int attempt = 0; attempt < pollAttempts; attempt++) {
            requireActiveTeam(projectId);
            if (gateway.initializerSucceeded(projectId)) return true;
            sleep(pollIntervalMillis);
        }
        requireActiveTeam(projectId);
        return gateway.initializerSucceeded(projectId);
    }

    private boolean awaitWorkspacePod(String projectId) {
        for (int attempt = 0; attempt < pollAttempts; attempt++) {
            requireActiveTeam(projectId);
            if (gateway.workspacePodReady(projectId)) return true;
            sleep(pollIntervalMillis);
        }
        requireActiveTeam(projectId);
        return gateway.workspacePodReady(projectId);
    }

    private void requireActiveTeam(String projectId) {
        if (teams != null) teams.requireProjectTeamActive(projectId);
    }

    /** Template directories and files go through the same two-phase workspace protocol. */
    private void writeTemplate(String projectId, ProjectRuntimeSpec spec) {
        long revision = 0;
        for (String directory : template.directories(spec)) {
            revision = workspace.applyInternal(projectId, "CREATE", directory, null, "directory", new byte[0], revision);
        }
        for (Map.Entry<String, String> file : template.files(spec).entrySet()) {
            revision = workspace.applyInternal(projectId, "CREATE", file.getKey(), null, "file", new byte[0], revision);
            revision = workspace.applyInternal(projectId, "SAVE", file.getKey(), null, null,
                file.getValue().getBytes(StandardCharsets.UTF_8), revision);
        }
    }

    private void cleanup(String projectId) {
        try {
            if (bridge != null) bridge.release(projectId);
        } catch (RuntimeException ex) {
            LOG.warn("workspace bridge release failed for a provisioning project", ex);
        }
        try {
            gateway.deleteProjectResources(projectId);
        } catch (RuntimeException ex) {
            LOG.warn("label-scoped cleanup failed for a provisioning project", ex);
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted while waiting for workspace resources", ex);
        }
    }
}
