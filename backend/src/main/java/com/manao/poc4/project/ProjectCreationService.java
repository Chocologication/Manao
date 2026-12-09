package com.manao.poc4.project;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.kubernetes.PublicEndpointGateway;
import com.manao.poc4.project.ProjectService.Creation;
import com.manao.poc4.project.ProjectService.Project;
import com.manao.poc4.team.TeamActivityGuard;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Coordinates project reservation, public endpoints and workspace provisioning. */
public final class ProjectCreationService {
    private static final Logger LOG = LoggerFactory.getLogger(ProjectCreationService.class);
    private static final String ENDPOINT_ASSIGNED = "ASSIGNED";
    private static final String ENDPOINT_UNKNOWN = "UNKNOWN";

    private final ProjectService projects;
    private final ProjectProvisioningService provisioning;
    private final PublicEndpointGateway endpoints;
    private final ProjectRuntimeStore runtimeStore;
    private final Set<Integer> reservedPublicPorts;
    private final ProjectLifecycleGate lifecycle;
    private final TeamActivityGuard teams;

    public ProjectCreationService(ProjectService projects, ProjectProvisioningService provisioning,
                                  PublicEndpointGateway endpoints, ProjectRuntimeStore runtimeStore,
                                  Set<Integer> reservedPublicPorts) {
        this(projects, provisioning, endpoints, runtimeStore, reservedPublicPorts, new ProjectLifecycleGate(), null);
    }

    public ProjectCreationService(ProjectService projects, ProjectProvisioningService provisioning,
                                  PublicEndpointGateway endpoints, ProjectRuntimeStore runtimeStore,
                                  Set<Integer> reservedPublicPorts, ProjectLifecycleGate lifecycle,
                                  TeamActivityGuard teams) {
        this.projects = projects;
        this.provisioning = provisioning;
        this.endpoints = endpoints;
        this.runtimeStore = runtimeStore;
        this.reservedPublicPorts = Set.copyOf(reservedPublicPorts);
        this.lifecycle = lifecycle;
        this.teams = teams;
    }

    /** Authorization and reservation callbacks return after their database transactions finish. */
    public Project create(String ownerId, String creationKey, ProjectRuntimeSpec runtime,
                          Supplier<Optional<Project>> replay, Supplier<Creation> reserve) {
        runtime.validate(reservedPublicPorts);
        Optional<Project> existing = replay.get();
        if (existing.isPresent()) {
            return applyAndProvision(ownerId, creationKey, runtime, existing.get());
        }
        if (endpoints != null && !runtime.publicPorts().isEmpty()) {
            PublicEndpointGateway.PreflightResult preflight = endpoints.checkNodePortsAvailable(runtime.publicPorts());
            if (preflight == PublicEndpointGateway.PreflightResult.IN_USE) {
                // A concurrent request may have reserved the key and applied its Service.
                Project committed = replay.get().orElseThrow(ProjectCreationService::portInUse);
                return applyAndProvision(ownerId, creationKey, runtime, committed);
            }
            if (preflight == PublicEndpointGateway.PreflightResult.UNKNOWN) {
                throw new ApiException("PUBLIC_PORT_PREFLIGHT_UNAVAILABLE", 503,
                    "Public port availability cannot be verified right now. Try again later.");
            }
        }
        return applyAndProvision(ownerId, creationKey, runtime, reserve.get().project());
    }

    private Project applyAndProvision(String ownerId, String creationKey, ProjectRuntimeSpec runtime,
                                      Project project) {
        try (var lease = lifecycle.tryAcquire(project.id()).orElse(null)) {
            if (teams != null) teams.requireProjectTeamActive(project.id());
            if (lease == null || !"CREATING".equals(project.state())) return project;
            if (!applyEndpoint(ownerId, creationKey, runtime, project.id())) return project;
        }
        if (provisioning != null) provisioning.provisionAsync(project.id());
        return project;
    }

    private boolean applyEndpoint(String ownerId, String creationKey, ProjectRuntimeSpec runtime, String projectId) {
        if (endpoints != null && !runtime.publicPorts().isEmpty()
            && (runtimeStore == null || !ENDPOINT_ASSIGNED.equals(runtimeStore.endpointState(projectId)))) {
            PublicEndpointGateway.ApplyResult result;
            try {
                result = endpoints.ensure(projectId, runtime.publicPorts());
            } catch (RuntimeException ex) {
                markEndpointState(projectId, ENDPOINT_UNKNOWN);
                return false;
            }
            switch (result) {
                case CONFLICT -> {
                    cancelCreation(ownerId, projectId, creationKey);
                    throw portInUse();
                }
                case UNKNOWN -> {
                    markEndpointState(projectId, ENDPOINT_UNKNOWN);
                    return false;
                }
                case CONFIRMED -> markEndpointState(projectId, ENDPOINT_ASSIGNED);
            }
        }
        return true;
    }

    private void markEndpointState(String projectId, String state) {
        if (runtimeStore != null) {
            runtimeStore.setEndpointState(projectId, state);
        }
    }

    private void cancelCreation(String ownerId, String projectId, String creationKey) {
        markEndpointState(projectId, ENDPOINT_UNKNOWN);
        try {
            projects.deleteProjectRow(ownerId, projectId);
        } catch (RuntimeException ex) {
            LOG.warn("creation rollback failed after a port conflict; the CREATING row stays and "
                    + "the startup recovery scan owns it: projectId={} creationKey={}",
                projectId, creationKey, ex);
        }
    }

    private static ApiException portInUse() {
        return new ApiException("PUBLIC_PORT_IN_USE", 409, "Public port is already in use. Choose another port.");
    }
}
