package com.manao.poc4.config;

import com.manao.poc4.auth.UserSessionRevoker;
import com.manao.poc4.auth.UserStore;
import com.manao.poc4.log.LogTicketAuthenticator;
import com.manao.poc4.log.RunLogService;
import com.manao.poc4.log.RunLogWebSocketHandler;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.run.RunService;
import com.manao.poc4.run.RunStore;
import com.manao.poc4.team.TeamProjectAccessService;
import com.manao.poc4.terminal.PtyBridge;
import com.manao.poc4.terminal.TerminalSessionService;
import com.manao.poc4.terminal.TerminalWebSocketHandler;
import java.time.Clock;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/** Registers the stage-five same-origin WebSocket endpoints (log and terminal). */
@Configuration
@EnableWebSocket
@Conditional(SecurityConfig.BackendAuthCondition.class)
public class WebSocketConfig implements WebSocketConfigurer {
    private final ObjectProvider<RunLogWebSocketHandler> runLogHandlerProvider;
    private final ObjectProvider<TerminalWebSocketHandler> terminalHandlerProvider;

    public WebSocketConfig(ObjectProvider<RunLogWebSocketHandler> runLogHandlerProvider,
                           ObjectProvider<TerminalWebSocketHandler> terminalHandlerProvider) {
        this.runLogHandlerProvider = runLogHandlerProvider;
        this.terminalHandlerProvider = terminalHandlerProvider;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        // Same-origin contract: only the local Vite dev server origins are accepted; no wildcard.
        List<String> allowed = java.util.Arrays.stream(new String[] {
                "http://localhost:4173", "http://127.0.0.1:4173",
                System.getenv().getOrDefault("MANAO_WS_EXTRA_ORIGIN", "")})
            .filter(origin -> !origin.isBlank()).toList();
        RunLogWebSocketHandler runLogHandler = runLogHandlerProvider.getIfAvailable();
        if (runLogHandler != null) {
            registry.addHandler(runLogHandler, "/api/v1/ws/run-logs")
                .setAllowedOrigins(allowed.toArray(new String[0]));
        }
        TerminalWebSocketHandler terminalHandler = terminalHandlerProvider.getIfAvailable();
        if (terminalHandler != null) {
            registry.addHandler(terminalHandler, "/api/v1/ws/terminals")
                .setAllowedOrigins(allowed.toArray(new String[0]));
        }
    }

    @Bean
    RunLogWebSocketHandler runLogWebSocketHandler(RunLogService logService, LogTicketAuthenticator tickets,
                                                  RunService runService, RunStore runStore,
                                                  ProjectLifecycleGate lifecycle,
                                                  UserSessionRevoker revoker, UserStore users,
                                                  TeamProjectAccessService teamAccess) {
        return new RunLogWebSocketHandler(tickets, logService, runService::findSummaryById, Clock.systemUTC(),
            lifecycle, projectId -> {
                RunStore.ProjectRecord project = runStore.findProject(projectId);
                return project == null ? null : project.state();
            }, revoker, users, teamAccess::canStreamProjectLogs);
    }

    @Bean
    TerminalWebSocketHandler terminalWebSocketHandler(TerminalSessionService sessions, PtyBridge bridge,
                                                      RunService runService, com.manao.poc4.kubernetes.JobCoordinator coordinator,
                                                      RunStore runStore, ProjectLifecycleGate lifecycle,
                                                      UserSessionRevoker revoker, UserStore users) {
        return new TerminalWebSocketHandler(sessions, bridge, runService::findSummaryById, Clock.systemUTC(),
            runId -> coordinator.findLivePod(runId).map(pod ->
                new com.manao.poc4.kubernetes.JobCoordinator.LivePod(pod.podName(), pod.containerName())),
            lifecycle, projectId -> {
                RunStore.ProjectRecord project = runStore.findProject(projectId);
                return project == null ? null : project.state();
            }, revoker, users);
    }
}
