package com.manao.poc4.project;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.config.BackendProperties;
import com.manao.poc4.kubernetes.PublicEndpointGateway;
import com.manao.poc4.project.ProjectRuntimeSpec.Port;
import com.manao.poc4.team.TeamContracts.ProjectTeamContext;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@org.springframework.context.annotation.Conditional(com.manao.poc4.config.SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1/projects")
public final class ProjectController {
    private final ProjectService projects;
    private final ProjectProvisioningService provisioning;
    private final ProjectCleanupService cleanup;
    private final ProjectRuntimeStore runtimeStore;
    private final ProjectDependencies dependencies;
    private final ProjectCreationService creation;
    private final String publicEntryHost;

    public ProjectController(ProjectService projects) { this(projects, null, null, null, null, java.util.Set.of()); }

    public ProjectController(ProjectService projects, ProjectProvisioningService provisioning) {
        this(projects, provisioning, null, null, null, java.util.Set.of());
    }

    @Autowired
    public ProjectController(ProjectService projects, ProjectProvisioningService provisioning,
                             ProjectCleanupService cleanup, ProjectCreationService creation,
                             ProjectRuntimeStore runtimeStore, ProjectDependencies dependencies,
                             BackendProperties properties) {
        this(projects, provisioning, cleanup, creation, runtimeStore, dependencies,
            properties.runtimeDeps().publicEntryHost());
    }

    public ProjectController(ProjectService projects, ProjectProvisioningService provisioning,
                             ProjectCleanupService cleanup, PublicEndpointGateway endpoints,
                             ProjectRuntimeStore runtimeStore, Set<Integer> reservedPublicPorts) {
        this(projects, provisioning, cleanup, endpoints, runtimeStore, null, reservedPublicPorts, null);
    }

    public ProjectController(ProjectService projects, ProjectProvisioningService provisioning,
                             ProjectCleanupService cleanup, PublicEndpointGateway endpoints,
                             ProjectRuntimeStore runtimeStore, ProjectDependencies dependencies,
                             Set<Integer> reservedPublicPorts, String publicEntryHost) {
        this(projects, provisioning, cleanup,
            new ProjectCreationService(projects, provisioning, endpoints, runtimeStore, reservedPublicPorts),
            runtimeStore, dependencies, publicEntryHost);
    }

    private ProjectController(ProjectService projects, ProjectProvisioningService provisioning,
                              ProjectCleanupService cleanup, ProjectCreationService creation,
                              ProjectRuntimeStore runtimeStore, ProjectDependencies dependencies,
                              String publicEntryHost) {
        this.projects = projects;
        this.provisioning = provisioning;
        this.cleanup = cleanup;
        this.runtimeStore = runtimeStore;
        this.dependencies = dependencies;
        this.creation = creation;
        this.publicEntryHost = publicEntryHost == null || publicEntryHost.isBlank()
            ? null : publicEntryHost.trim();
    }

    @GetMapping
    public ProjectListResponse list(Authentication authentication, @RequestParam(required = false) String scope,
                                    HttpServletResponse response) {
        ProjectService.Scope selection = switch (scope == null ? "personal" : scope) {
            case "personal" -> ProjectService.Scope.PERSONAL;
            case "team" -> ProjectService.Scope.TEAM;
            case "all" -> ProjectService.Scope.ALL;
            default -> throw new ApiException("VALIDATION_ERROR", 422, "Request validation failed");
        };
        String ownerId = authentication.getName();
        List<ProjectService.Project> listed = projects.list(ownerId, selection);
        int personalCount = selection == ProjectService.Scope.TEAM ? projects.personalCount(ownerId)
            : (int) listed.stream().filter(project -> project.teamContext() == null).count();
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        return new ProjectListResponse(listed.stream().map(this::view).toList(),
            ProjectLimits.MAX_PROJECTS_PER_OWNER, personalCount);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectView create(Authentication authentication, @Valid @RequestBody CreateProjectRequest request,
                              HttpServletResponse response) {
        String ownerId = authentication.getName();
        String creationKey = request.creationKey();
        if (request.configured() && creationKey == null) {
            throw new ApiException("VALIDATION_ERROR", 422, "Request validation failed");
        }
        ProjectRuntimeSpec runtime = request.runtime();
        ProjectService.Project project = creation.create(ownerId, creationKey, runtime,
            () -> projects.findReplay(ownerId, creationKey, runtime.creationDigest()),
            () -> projects.createPersonal(ownerId, request.name(), creationKey, runtime)
                .orElseThrow(() -> new ApiException("PROJECT_LIMIT_REACHED", 409, "Project limit reached")));
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        return view(project);
    }

    @GetMapping("/creation/{creationKey}")
    public ProjectView findCreation(Authentication authentication, @PathVariable String creationKey,
                                    HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        return projects.findCreation(authentication.getName(), creationKey)
            .map(this::view)
            .orElseThrow(() -> new ApiException("ENTRY_NOT_FOUND", 404, "Project not found"));
    }

    @DeleteMapping("/{projectId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Authentication authentication, @PathVariable String projectId) {
        if (cleanup == null) {
            throw new ApiException("ENTRY_NOT_FOUND", 404, "Project not found");
        }
        cleanup.delete(authentication.getName(), projectId);
    }

    @GetMapping("/{projectId}")
    public ProjectView get(Authentication authentication, @PathVariable String projectId,
                           HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        String ownerId = authentication.getName();
        ProjectService.Project project = projects.get(ownerId, projectId)
            .orElseThrow(() -> new ApiException("ENTRY_NOT_FOUND", 404, "Project not found"));
        if (provisioning != null && "READY".equals(project.state())) {
            provisioning.ensureWorkspaceAvailable(projectId);
            project = projects.get(ownerId, projectId)
                .orElseThrow(() -> new ApiException("ENTRY_NOT_FOUND", 404, "Project not found"));
        }
        return view(project);
    }

    /**
     * Browser view: identity and state plus the non-sensitive runtime facts — the runtime
     * configuration, the endpoint application state, live dependency readiness and the public
     * access endpoints. No resource names, credentials or environment values ever appear here.
     */
    public ProjectView view(ProjectService.Project project) {
        String reason = "WORKSPACE_RECONCILIATION_REQUIRED".equals(project.failureReason())
            ? project.failureReason() : null;
        if (ProjectProvisioningService.WORKSPACE_STORAGE_MISSING.equals(project.failureReason())) {
            reason = "Workspace storage is missing. Existing files cannot be accessed.";
        }
        ProjectRuntimeSpec spec = runtimeStore == null
            ? ProjectRuntimeSpec.console() : runtimeStore.loadSpec(project.id());
        String endpointState = runtimeStore == null
            ? ProjectRuntimeStore.ENDPOINT_NONE : runtimeStore.endpointState(project.id());
        ProjectDependencies.DependencyStatus status = dependencies == null
            ? null : dependencies.status(project.id(), spec);
        List<ProjectView.EndpointView> endpointViews = new ArrayList<>();
        for (ProjectRuntimeSpec.Port port : spec.publicPorts()) {
            endpointViews.add(new ProjectView.EndpointView(port.name(), port.targetPort(),
                port.publicPort(), endpointUrl(port.publicPort())));
        }
        return new ProjectView(project.id(), project.name(), project.state(),
            project.createdAt().toString(), reason,
            new ProjectView.RuntimeView(spec.templateId(), spec.mysql(), spec.redis(),
                spec.publicPorts().stream()
                    .map(port -> new ProjectView.PortView(port.name(), port.targetPort(), port.publicPort()))
                    .toList()),
            endpointState,
            status == null ? null : new ProjectView.DependencyView(status.mysql(), status.redis()),
            List.copyOf(endpointViews), project.teamContext());
    }

    /** The public entry host is deployment configuration; without it only the ports are known. */
    private String endpointUrl(int publicPort) {
        return publicEntryHost == null ? null : "http://" + publicEntryHost + ":" + publicPort;
    }

    ProjectView getViewForTest(ProjectService.Project project) { return view(project); }

    public record ProjectView(String id, String name, String state, String createdAt, String failureReason,
                              RuntimeView runtime, String endpointState,
                              DependencyView dependencies, List<EndpointView> endpoints,
                              @JsonInclude(JsonInclude.Include.NON_NULL) ProjectTeamContext teamContext) {
        /** The exact requested runtime configuration; the first port decides the primary port. */
        public record RuntimeView(String templateId, boolean mysql, boolean redis,
                                  List<PortView> publicPorts) {}
        public record PortView(String name, int targetPort, int publicPort) {}
        /** Live dependency readiness; a dependency that was never selected stays ABSENT. */
        public record DependencyView(String mysql, String redis) {}
        /** One public access point; the URL needs a deployment-configured public entry host. */
        public record EndpointView(String name, int targetPort, int publicPort, String url) {}
    }
    public record ProjectListResponse(List<ProjectView> items, int limit, int personalCount) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreateProjectRequest(@NotBlank @Size(max = 160) String name,
                                       @Size(max = 36) String creationKey, String templateId, Boolean mysql,
                                       Boolean redis, List<@NotNull Port> publicPorts) {
        /** True when the request carries any template configuration beyond the legacy name. */
        public boolean configured() {
            return templateId != null || mysql != null || redis != null
                || (publicPorts != null && !publicPorts.isEmpty());
        }

        /** Name-only legacy requests map to the console template; configured forms are structured. */
        public ProjectRuntimeSpec runtime() {
            if (!configured()) {
                return ProjectRuntimeSpec.console();
            }
            return new ProjectRuntimeSpec(
                templateId == null ? ProjectRuntimeSpec.TEMPLATE_JAVA_CONSOLE : templateId,
                Boolean.TRUE.equals(mysql), Boolean.TRUE.equals(redis),
                publicPorts == null ? List.of() : publicPorts);
        }
    }
}
