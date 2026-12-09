package com.manao.poc4.config;

import com.manao.poc4.kubernetes.Fabric8KubernetesGateway;
import com.manao.poc4.kubernetes.KubernetesGateway;
import com.manao.poc4.kubernetes.WorkspaceApiClient;
import com.manao.poc4.kubernetes.WorkspacePortForwardManager;
import com.manao.poc4.project.JdbcProjectRuntimeStore;
import com.manao.poc4.project.ProjectCleanupService;
import com.manao.poc4.project.ProjectDeletionRepository;
import com.manao.poc4.project.ProjectDependencies;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.project.ProjectProvisioningService;
import com.manao.poc4.project.ProjectRuntimeCleaner;
import com.manao.poc4.project.ProjectRuntimeStore;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.recovery.CreationEndpointRecoveryService;
import com.manao.poc4.recovery.ProjectRecoveryService;
import com.manao.poc4.team.JdbcTeamStore;
import com.manao.poc4.team.TeamActivityGuard;
import com.manao.poc4.team.TeamCleanupReconciler;
import com.manao.poc4.team.TeamMaterialBlobStore;
import com.manao.poc4.workspace.WorkspaceJdbcStore;
import com.manao.poc4.workspace.Ed25519Keys;
import com.manao.poc4.log.RunLogService;
import com.manao.poc4.workspace.WorkspaceAgent;
import com.manao.poc4.workspace.WorkspaceCapabilitySigner;
import com.manao.poc4.workspace.WorkspaceOperationService;
import com.manao.poc4.workspace.WorkspaceService;
import com.manao.poc4.workspace.WorkspaceStore;
import com.manao.poc4.workspace.WorkspaceTemplate;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientBuilder;
import org.springframework.scheduling.annotation.EnableScheduling;
import java.time.Clock;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Conditional;

/**
 * Workspace and Kubernetes wiring. Guarded on the DataSource so contract tests can load the
 * application configuration without MySQL or cluster access.
 */
@Configuration
@EnableScheduling
@Conditional(SecurityConfig.BackendAuthCondition.class)
public class WorkspaceConfig {

    @Bean
    ProjectLifecycleGate projectLifecycleGate() {
        return new ProjectLifecycleGate();
    }

    /**
     * The persistent half of the project write ownership (stage one): the same instance is the
     * {@code AgentTaskOccupancy} every browser write entry consults inside its lifecycle-gate
     * critical section and the task store the stage-one task service will build upon.
     */
    @Bean
    com.manao.poc4.ai.AgentTaskStore agentTaskStore(org.springframework.jdbc.core.JdbcTemplate jdbc,
                                                    org.springframework.transaction.PlatformTransactionManager transactions,
                                                    org.springframework.beans.factory.ObjectProvider<com.manao.poc4.ai.AgentAttachmentService> attachments) {
        return new com.manao.poc4.ai.AgentTaskStore(jdbc, transactions, Clock.systemUTC(), attachments.getIfAvailable());
    }

    @Bean
    KubernetesClient kubernetesClient(BackendProperties properties) {
        BackendProperties.Kubernetes kubernetes = properties.kubernetes();
        if (properties.profile() == BackendProfile.LOCAL_CLUSTER) {
            // 6A: temporary kubeconfig whose server points at the SSH-forwarded local API endpoint.
            try {
                String kubeconfig = java.nio.file.Files.readString(java.nio.file.Path.of(kubernetes.kubeconfigFile()));
                io.fabric8.kubernetes.client.Config config = io.fabric8.kubernetes.client.Config.fromKubeconfig(null, kubeconfig, null);
                config.setHttp2Disable(true);
                return new KubernetesClientBuilder().withConfig(config).build();
            } catch (java.io.IOException ex) {
                throw new IllegalStateException("kubeconfig for the local-cluster profile is unreadable", ex);
            }
        }
        // In-cluster: HTTP/1.1 must be forced. Run-receipt reads go through WebSocket exec
        // upgrades; with HTTP/2 (ALPN) negotiated, every exec fails immediately with an
        // opaque handshake rejection against kube-apiserver (observed live on v1.31,
        // 2026-09-22), which wedges run readiness arming at STARTING forever.
        io.fabric8.kubernetes.client.Config config = io.fabric8.kubernetes.client.Config.autoConfigure(null);
        config.setHttp2Disable(true);
        return new KubernetesClientBuilder().withConfig(config).build();
    }

    @Bean
    WorkspaceCapabilitySigner workspaceCapabilitySigner(
        @Value("${MANAO_WORKSPACE_CAPABILITY_PRIVATE_KEY:}") String privateKeyBase64,
        @Value("${MANAO_WORKSPACE_CAPABILITY_PUBLIC_KEY:}") String publicKeyBase64) {
        if (privateKeyBase64.isBlank() || publicKeyBase64.isBlank()) {
            throw new IllegalStateException("workspace capability key pair is required");
        }
        WorkspaceCapabilitySigner signer = new WorkspaceCapabilitySigner(
            Ed25519Keys.decodeBase64(privateKeyBase64), Clock.systemUTC());
        verifyKeyPair(signer, Ed25519Keys.decodeBase64(publicKeyBase64));
        return signer;
    }

    @Bean
    WorkspaceAgent workspaceAgent(BackendProperties properties, WorkspaceCapabilitySigner signer,
                                  org.springframework.beans.factory.ObjectProvider<WorkspacePortForwardManager> bridges,
                                  WorkspaceStore store, ProjectLifecycleGate lifecycle) {
        // 6A resolves workspace Services through the backend-managed loopback port-forward bridge;
        // 6B (cluster profile, no bridge bean) resolves the Service directly in-namespace.
        WorkspaceApiClient.EndpointResolver inCluster = WorkspaceApiClient.clusterInternal(
            properties.kubernetes().namespace(), properties.workspace().agentPort());
        WorkspaceApiClient.EndpointResolver resolver = projectId -> {
            try (var lease = lifecycle.tryAcquire(projectId).orElseThrow(
                    () -> new IllegalStateException("project is busy"))) {
                WorkspaceStore.ProjectRecord project = store.findProject(projectId);
                if (project == null || "DELETING".equals(project.state())) {
                    throw new IllegalStateException("workspace endpoint is not available");
                }
                WorkspacePortForwardManager manager = bridges.getIfAvailable();
                if (manager != null) {
                    manager.allocate(projectId); // lazily (re)creates the 6A bridge for this project
                    return manager.endpoint(projectId);
                }
                return inCluster.endpoint(projectId);
            }
        };
        // The dependency prepare timeout follows the configured resolution budget plus a bounded
        // margin; the general workspace timeout is never raised for it.
        return new WorkspaceApiClient(resolver, signer, WorkspaceApiClient.DEFAULT_TIMEOUT,
            WorkspaceApiClient.prepareTimeout(properties.pythonDependency().resolutionSeconds()));
    }

    @Bean
    KubernetesGateway kubernetesGateway(KubernetesClient client, BackendProperties properties,
                                        ProjectRuntimeStore runtimeStore) {
        return new Fabric8KubernetesGateway(client, properties.kubernetes().namespace(), runtimeStore);
    }

    @Bean
    com.manao.poc4.kubernetes.PublicEndpointGateway publicEndpointGateway(KubernetesClient client,
                                                                          BackendProperties properties) {
        return new com.manao.poc4.kubernetes.Fabric8PublicEndpointGateway(client,
            properties.kubernetes().namespace());
    }

    @Bean
    ProjectRuntimeStore projectRuntimeStore(org.springframework.jdbc.core.JdbcTemplate jdbc) {
        return new JdbcProjectRuntimeStore(jdbc);
    }

    @Bean
    WorkspaceOperationService workspaceOperationService(WorkspaceStore store, WorkspaceAgent agent,
                                                        ProjectLifecycleGate lifecycle,
                                                        RuntimeFaultProperties faultProperties) {
        // The acceptance-only dependency-pending fault rides on the same instance that owns
        // the fail-closed semantics it reuses; empty (the default) can never trip it.
        return new WorkspaceOperationService(store, agent, lifecycle,
            faultProperties.dependencyPendingFaultPackage());
    }

    @Bean
    com.manao.poc4.workspace.PythonDependencyService pythonDependencyService(
        WorkspaceStore store, WorkspaceOperationService operations, WorkspaceAgent agent,
        ProjectLifecycleGate lifecycle, ProjectRuntimeStore runtimeStore,
        com.manao.poc4.project.AgentTaskOccupancy agentTasks) {
        // The SAME lifecycle gate instance as every other workspace consumer: reentrant within
        // one thread, refusing concurrent writers without a second lock. The agent-task
        // occupancy rides the same critical sections, so a task holding the project blocks
        // dependency changes exactly like an active Run does.
        return new com.manao.poc4.workspace.PythonDependencyService(store, operations, agent, lifecycle,
            runtimeStore, agentTasks);
    }

    @Bean
    WorkspaceService workspaceService(WorkspaceStore store, WorkspaceOperationService operations, WorkspaceAgent agent,
                                      ProjectLifecycleGate lifecycle,
                                      com.manao.poc4.project.AgentTaskOccupancy agentTasks) {
        return new WorkspaceService(store, operations, agent, lifecycle, agentTasks);
    }

    @Bean
    com.manao.poc4.kubernetes.WorkspaceResourceFactory workspaceResourceFactory(BackendProperties properties) {
        return new com.manao.poc4.kubernetes.WorkspaceResourceFactory(
            properties.kubernetes().namespace(),
            properties.workspace().storageClassName(),
            properties.workspace().agentImage(),
            properties.workspace().initializerImage());
    }

    @Bean
    com.manao.poc4.kubernetes.DependencyResourceFactory dependencyResourceFactory(BackendProperties properties) {
        var deps = properties.runtimeDeps();
        // The MySQL claim defaults to the workspace storage class; the deployment may override it.
        String storageClass = deps.mysqlStorageClassName() == null || deps.mysqlStorageClassName().isBlank()
            ? properties.workspace().storageClassName() : deps.mysqlStorageClassName();
        return new com.manao.poc4.kubernetes.DependencyResourceFactory(
            properties.kubernetes().namespace(),
            deps.mysqlImageDigest(), deps.redisImageDigest(), storageClass,
            com.manao.poc4.kubernetes.DependencyResourceFactory.MYSQL_RESOURCES,
            com.manao.poc4.kubernetes.DependencyResourceFactory.REDIS_RESOURCES);
    }

    @Bean
    ProjectDependencies projectDependencies(KubernetesClient client, BackendProperties properties,
                                            com.manao.poc4.kubernetes.DependencyResourceFactory factory,
                                            ProjectRuntimeStore runtimeStore) {
        return new com.manao.poc4.kubernetes.Fabric8ProjectDependencies(client,
            properties.kubernetes().namespace(), factory, runtimeStore);
    }

    @Bean
    ProjectProvisioningService projectProvisioningService(WorkspaceStore store, KubernetesGateway gateway,
                                                          WorkspaceService workspace,
                                                          com.manao.poc4.kubernetes.WorkspaceResourceFactory factory,
                                                          @Value("${MANAO_WORKSPACE_CAPABILITY_PUBLIC_KEY:}") String publicKeyBase64,
                                                          org.springframework.beans.factory.ObjectProvider<WorkspacePortForwardManager> bridges,
                                                          ProjectLifecycleGate lifecycle,
                                                          ProjectRuntimeStore runtimeStore,
                                                          ProjectDependencies dependencies, TeamActivityGuard teams) {
        WorkspacePortForwardManager manager = bridges.getIfAvailable();
        // 6A: the workspace bridge must exist before the first template write and dies with the project.
        ProjectProvisioningService.WorkspaceBridge bridge = manager == null ? null
            : new ProjectProvisioningService.WorkspaceBridge() {
                @Override public void allocate(String projectId) { manager.allocate(projectId); }
                @Override public void release(String projectId) { manager.release(projectId); }
                @Override public void hold(String projectId) { manager.hold(projectId); }
            };
        return new ProjectProvisioningService(store, gateway, workspace, factory,
            new WorkspaceTemplate(), publicKeyBase64, bridge,
            com.manao.poc4.project.ProvisioningDiagnosticHold.fromEnvironment(), 240, 500, lifecycle,
            runtimeStore, dependencies, teams);
    }

    @Bean
    ProjectCleanupService projectCleanupService(ProjectDeletionRepository deletions, ProjectLifecycleGate lifecycle,
                                                KubernetesGateway gateway, WorkspaceStore store,
                                                ProjectRuntimeCleaner runtime) {
        return new ProjectCleanupService(deletions, lifecycle, runtime, gateway, store);
    }

    @Bean
    ProjectRuntimeCleaner projectRuntimeCleaner(ObjectProvider<WorkspacePortForwardManager> bridges,
        ObjectProvider<com.manao.poc4.log.RunLogIngestor> logs, ObjectProvider<RunLogService> logService,
        ObjectProvider<com.manao.poc4.log.RunLogWebSocketHandler> logSockets,
        ObjectProvider<com.manao.poc4.terminal.TerminalWebSocketHandler> terminalSockets) {
        return new ProjectRuntimeCleaner(bridges.getIfAvailable(), logs.getIfAvailable(), logService.getIfAvailable(),
            logSockets.getIfAvailable(), terminalSockets.getIfAvailable());
    }

    @Bean
    TeamCleanupReconciler teamCleanupReconciler(org.springframework.jdbc.core.JdbcTemplate jdbc,
        JdbcTeamStore teams, TeamMaterialBlobStore blobs, com.manao.poc4.share.JdbcRunShareStore shares,
        ProjectDeletionRepository deletions, WorkspaceJdbcStore workspace, ProjectLifecycleGate lifecycle,
        ProjectRuntimeCleaner runtime, KubernetesGateway gateway, com.manao.poc4.run.RunService runs,
        com.manao.poc4.ai.AgentTaskStore taskStore,
        ObjectProvider<com.manao.poc4.ai.AgentTaskService> tasks,
        ObjectProvider<com.manao.poc4.log.RunLogWebSocketHandler> logSockets,
        ObjectProvider<com.manao.poc4.terminal.TerminalWebSocketHandler> terminals,
        ObjectProvider<com.manao.poc4.ai.studio.StudioService> studio,
        ObjectProvider<com.manao.poc4.ai.studio.StudioController> studioStreams,
        ObjectProvider<com.manao.poc4.ai.AgentLiveOutput> agentOutput,
        ObjectProvider<com.manao.poc4.ai.AgentConversationStore> conversations) {
        return new TeamCleanupReconciler(jdbc, teams, blobs, shares, deletions, workspace, lifecycle,
            runtime, gateway, runs, tasks::getIfAvailable, taskStore::hasLiveToolClaims, (projectId, runIds) -> {
                disconnect(() -> logSockets.ifAvailable(handler -> handler.closeProject(projectId)));
                disconnect(() -> terminals.ifAvailable(handler -> {
                    handler.closeProject(projectId);
                    runIds.forEach(handler::closeRun);
                }));
                disconnect(() -> studio.ifAvailable(service -> service.cancelProjectChats(projectId)));
                disconnect(() -> studioStreams.ifAvailable(controller -> controller.closeProjectStreams(projectId)));
                disconnect(() -> agentOutput.ifAvailable(output -> output.detachProject(projectId)));
                disconnect(() -> conversations.ifAvailable(store -> store.abortProjectCompactions(projectId)));
            });
    }

    private static void disconnect(Runnable action) {
        try {
            action.run();
        } catch (RuntimeException ex) {
            org.slf4j.LoggerFactory.getLogger(WorkspaceConfig.class).warn("Team stream cleanup will retry", ex);
        }
    }

    @Bean
    ProjectRecoveryService projectRecoveryService(WorkspaceStore store, WorkspaceAgent agent,
                                                  KubernetesGateway gateway, ProjectLifecycleGate lifecycle) {
        return new ProjectRecoveryService(store, agent, gateway, Clock.systemUTC(), Duration.ofMinutes(10), lifecycle);
    }

    /**
     * One startup scan (ApplicationReadyEvent) for creations whose endpoint application never
     * reached a verdict; provisioning continues synchronously under the scan's own lifecycle
     * lease, so no other recovery loop can fail-and-clean the row behind the scan's back.
     */
    @Bean
    CreationEndpointRecoveryService creationEndpointRecoveryService(ProjectRuntimeStore store,
                                                                    com.manao.poc4.kubernetes.PublicEndpointGateway endpoints,
                                                                    ProjectService projects,
                                                                    ProjectProvisioningService provisioning,
                                                                    ProjectLifecycleGate lifecycle, TeamActivityGuard teams) {
        return new CreationEndpointRecoveryService(store, endpoints, projects,
            provisioning::provision, lifecycle, teams);
    }

    @Bean
    com.manao.poc4.run.RunPolicy runPolicy(BackendProperties properties) {
        return com.manao.poc4.run.RunPolicy.fromProperties(properties);
    }

    @Bean
    com.manao.poc4.kubernetes.JobResourceFactory jobResourceFactory(BackendProperties properties,
                                                                    @Value("${MANAO_MAVEN_RUNNER_IMAGE:}") String mavenImage,
                                                                    @Value("${MANAO_PYTHON_RUNNER_IMAGE:}") String pythonImage,
                                                                    @Value("${MANAO_NODE_RUNNER_IMAGE:}") String nodeImage,
                                                                    com.manao.poc4.project.ProjectRuntimeStore runtimeStore) {
        com.manao.poc4.run.RunPolicy policy = com.manao.poc4.run.RunPolicy.fromProperties(properties);
        return new com.manao.poc4.kubernetes.JobResourceFactory(
            properties.kubernetes().namespace(),
            policy.timeoutSeconds(),
            properties.workspace().initializerImage(),
            new com.manao.poc4.kubernetes.JobResourceFactory.RunResources(policy.requests().cpuMillis(),
                policy.requests().memoryBytes(), policy.requests().ephemeralStorageBytes()),
            new com.manao.poc4.kubernetes.JobResourceFactory.RunResources(policy.limits().cpuMillis(),
                policy.limits().memoryBytes(), policy.limits().ephemeralStorageBytes()),
            requiredMavenImage(mavenImage), requiredPythonImage(pythonImage), nodeImage, runtimeStore);
    }

    @Bean
    com.manao.poc4.kubernetes.ResourceIdentityVerifier resourceIdentityVerifier() {
        return new com.manao.poc4.kubernetes.ResourceIdentityVerifier();
    }

    @Bean
    com.manao.poc4.kubernetes.JobCoordinator jobCoordinator(org.springframework.beans.factory.ObjectProvider<KubernetesClient> client,
                                                            com.manao.poc4.kubernetes.JobResourceFactory factory,
                                                            com.manao.poc4.kubernetes.ResourceIdentityVerifier verifier,
                                                            com.manao.poc4.kubernetes.ExecTransport execTransport,
                                                            BackendProperties properties) {
        KubernetesClient kubernetesClient = client.getIfAvailable();
        if (kubernetesClient == null) {
            throw new IllegalStateException("Kubernetes client is required for Job coordination");
        }
        return new com.manao.poc4.kubernetes.Fabric8JobCoordinator(kubernetesClient, factory, verifier,
            properties.kubernetes().namespace(), execTransport);
    }

    @Bean
    com.manao.poc4.run.RunService runService(com.manao.poc4.run.RunStore store,
                                             com.manao.poc4.kubernetes.JobCoordinator coordinator,
                                             com.manao.poc4.run.RunPolicy policy,
                                             ProjectLifecycleGate lifecycle,
                                             com.manao.poc4.project.AgentTaskOccupancy agentTasks,
                                             ProjectRuntimeStore runtimeStore,
                                             ProjectDependencies dependencies,
                                             com.manao.poc4.kubernetes.PublicEndpointGateway endpoints) {
        return new com.manao.poc4.run.RunService(store, coordinator, policy, lifecycle, agentTasks,
            runtimeStore, dependencies, endpoints);
    }

    @Bean
    com.manao.poc4.run.RunRecoveryService runRecoveryService(com.manao.poc4.run.RunStore store,
                                                             com.manao.poc4.kubernetes.JobCoordinator coordinator,
                                                             com.manao.poc4.log.RunLogIngestor logIngestor,
                                                             org.springframework.beans.factory.ObjectProvider<com.manao.poc4.log.RunLogWebSocketHandler> logSockets,
                                                             ProjectLifecycleGate lifecycle,
                                                             com.manao.poc4.kubernetes.PublicEndpointGateway endpoints) {
        return new com.manao.poc4.run.RunRecoveryService(store, coordinator, logIngestor, runId -> {
            com.manao.poc4.log.RunLogWebSocketHandler handler = logSockets.getIfAvailable();
            if (handler != null) handler.publishComplete(runId);
        }, lifecycle, endpoints);
    }

    @Bean
    com.manao.poc4.run.RunObservationService runObservationService(com.manao.poc4.run.RunStore store,
                                                                   com.manao.poc4.kubernetes.JobCoordinator coordinator,
                                                                   com.manao.poc4.log.RunLogIngestor logIngestor,
                                                                   org.springframework.beans.factory.ObjectProvider<com.manao.poc4.log.RunLogWebSocketHandler> logSockets,
                                                                   ProjectLifecycleGate lifecycle,
                                                                   com.manao.poc4.kubernetes.PublicEndpointGateway endpoints) {
        return new com.manao.poc4.run.RunObservationService(store, coordinator, logIngestor, runId -> {
            com.manao.poc4.log.RunLogWebSocketHandler handler = logSockets.getIfAvailable();
            if (handler != null) handler.publishComplete(runId);
        }, lifecycle, endpoints);
    }

    @Bean
    com.manao.poc4.log.PodLogGateway podLogGateway(KubernetesClient client) {
        return new com.manao.poc4.kubernetes.Fabric8PodLogGateway(client);
    }

    @Bean
    com.manao.poc4.log.RunLogIngestor runLogIngestor(com.manao.poc4.log.PodLogGateway gateway,
                                                     RunLogService logService,
                                                     BackendProperties properties) {
        return new com.manao.poc4.log.RunLogIngestor(gateway, logService,
            properties.kubernetes().namespace());
    }

    @Bean
    com.manao.poc4.log.LogTicketService logTicketService(com.manao.poc4.log.JdbcLogStore store,
                                                         com.manao.poc4.run.RunStore runStore,
                                                         ProjectLifecycleGate lifecycle, TeamActivityGuard teams) {
        return new com.manao.poc4.log.LogTicketService(store, Clock.systemUTC(),
            (ownerId, projectId, runId) -> runStore.findRunForOwner(ownerId, projectId, runId).isPresent(),
            lifecycle,
            projectId -> {
                com.manao.poc4.run.RunStore.ProjectRecord project = runStore.findProject(projectId);
                return project == null ? null : project.state();
            }, teams::isProjectTeamActive);
    }

    @Bean
    com.manao.poc4.log.RunLogService runLogService(com.manao.poc4.log.JdbcLogStore store) {
        return new com.manao.poc4.log.RunLogService(store);
    }

    @Bean
    com.manao.poc4.terminal.TerminalSessionService terminalSessionService(
        com.manao.poc4.terminal.JdbcTerminalStore store, com.manao.poc4.run.RunStore runStore, TeamActivityGuard teams) {
        return new com.manao.poc4.terminal.TerminalSessionService(store, runStore, Clock.systemUTC(), teams);
    }

    @Bean
    com.manao.poc4.kubernetes.ExecTransport execTransport(KubernetesClient client, BackendProperties properties) {
        return new com.manao.poc4.kubernetes.Fabric8ExecTransport(client, properties.kubernetes().namespace());
    }

    @Bean
    com.manao.poc4.terminal.PtyBridge ptyBridge(com.manao.poc4.kubernetes.ExecTransport transport) {
        return new com.manao.poc4.kubernetes.ExecPtyClient(transport,
            com.manao.poc4.terminal.PtyWrapperCommand.command());
    }

    @Bean
    com.manao.poc4.audit.AuditService auditService(com.manao.poc4.audit.JdbcAuditStore store) {
        return new com.manao.poc4.audit.AuditService(store, Clock.systemUTC());
    }

    @Bean
    com.manao.poc4.audit.RetentionCleanupJob retentionCleanupJob(com.manao.poc4.audit.JdbcAuditStore store) {
        return new com.manao.poc4.audit.RetentionCleanupJob(store, Clock.systemUTC());
    }

    private static String requiredMavenImage(String mavenImage) {
        if (mavenImage == null || mavenImage.isBlank()) {
            throw new IllegalStateException("MANAO_MAVEN_RUNNER_IMAGE is required for Maven runs");
        }
        return mavenImage;
    }

    private static String requiredPythonImage(String pythonImage) {
        if (pythonImage == null || pythonImage.isBlank()) {
            throw new IllegalStateException("MANAO_PYTHON_RUNNER_IMAGE is required for Python runs");
        }
        return pythonImage;
    }

    private static void verifyKeyPair(WorkspaceCapabilitySigner signer, byte[] rawPublicKey) {
        try {
            String header = signer.sign("GET", "/probe", new byte[0], "probe");
            String[] parts = header.split("\\.");
            String canonical = "v1\nGET\n/probe\n" + WorkspaceCapabilitySigner.sha256Hex(new byte[0])
                + "\nprobe\n" + parts[2] + "\n" + parts[3];
            java.security.Signature verifier = java.security.Signature.getInstance("Ed25519");
            verifier.initVerify(Ed25519Keys.publicKeyFromRaw(rawPublicKey));
            verifier.update(canonical.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            if (!verifier.verify(java.util.Base64.getUrlDecoder().decode(parts[4]))) {
                throw new IllegalStateException("workspace capability key pair is not a matching Ed25519 pair");
            }
        } catch (IllegalStateException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new IllegalStateException("workspace capability key pair is not a matching Ed25519 pair", ex);
        }
    }
}
