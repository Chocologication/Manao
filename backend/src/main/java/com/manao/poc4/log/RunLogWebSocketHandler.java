package com.manao.poc4.log;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.api.StrictWsFrame;
import com.manao.poc4.auth.UserSessionRevoker;
import com.manao.poc4.auth.UserStore;
import com.manao.poc4.persistence.RunState;
import com.manao.poc4.project.ProjectLifecycleGate;
import com.manao.poc4.run.RunSummary;
import java.io.IOException;
import java.net.URI;
import java.util.List;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiPredicate;
import java.util.function.Function;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/**
 * Log WebSocket: ticket-only handshake (4410 on missing/expired/reused tickets), one subscribe
 * frame with replay, then persistence-first live appends, heartbeats and run.state frames.
 * Terminal/PTY data can never travel on this socket; protocol violations fail closed.
 */
public final class RunLogWebSocketHandler extends TextWebSocketHandler {
    private static final CloseStatus TICKET_REJECTED = new CloseStatus(4410, "log ticket rejected");
    private static final CloseStatus PROJECT_ACCESS_REVOKED = new CloseStatus(4403, "project access revoked");
    /** Fixed client signal: the credentials behind this connection were revoked (design 8.2). */
    static final CloseStatus CREDENTIALS_REVOKED = new CloseStatus(4401, "credentials revoked");
    private static final ObjectMapper JSON = new ObjectMapper();

    private final LogTicketAuthenticator tickets;
    private final RunLogService logService;
    private final Function<String, RunSummary> runSummaryById;
    private final Clock clock;
    private final ProjectLifecycleGate gate;
    private final Function<String, String> projectState;
    private final UserSessionRevoker revoker;
    private final UserStore users;
    private final BiPredicate<String, String> projectLogAccess;
    private final Map<String, BoundSession> sessions = new ConcurrentHashMap<>();

    private static final class BoundSession {
        final WebSocketSession session;
        final String projectId;
        final String runId;
        final LogReplayCursor cursor;
        final RunLogService.LogListener listener;
        volatile boolean rejected;
        volatile boolean completeSent;
        volatile boolean revoked;
        volatile boolean ready;
        UserSessionRevoker.Registration registration;

        BoundSession(WebSocketSession session, String projectId, String runId, RunLogService.LogListener listener) {
            this.session = session;
            this.projectId = projectId;
            this.runId = runId;
            this.cursor = LogReplayCursor.forConnection();
            this.listener = listener;
        }
    }

    public RunLogWebSocketHandler(LogTicketAuthenticator tickets, RunLogService logService,
                                  Function<String, RunSummary> runSummaryById, Clock clock) {
        this(tickets, logService, runSummaryById, clock, null, null, null, null);
    }

    public RunLogWebSocketHandler(LogTicketAuthenticator tickets, RunLogService logService,
                                  Function<String, RunSummary> runSummaryById, Clock clock,
                                  ProjectLifecycleGate gate, Function<String, String> projectState) {
        this(tickets, logService, runSummaryById, clock, gate, projectState, null, null);
    }

    public RunLogWebSocketHandler(LogTicketAuthenticator tickets, RunLogService logService,
                                  Function<String, RunSummary> runSummaryById, Clock clock,
                                  ProjectLifecycleGate gate, Function<String, String> projectState,
                                  UserSessionRevoker revoker, UserStore users) {
        this(tickets, logService, runSummaryById, clock, gate, projectState, revoker, users,
            (userId, projectId) -> true);
    }

    public RunLogWebSocketHandler(LogTicketAuthenticator tickets, RunLogService logService,
                                  Function<String, RunSummary> runSummaryById, Clock clock,
                                  ProjectLifecycleGate gate, Function<String, String> projectState,
                                  UserSessionRevoker revoker, UserStore users,
                                  BiPredicate<String, String> projectLogAccess) {
        this.tickets = tickets;
        this.logService = logService;
        this.runSummaryById = runSummaryById;
        this.clock = clock;
        this.gate = gate;
        this.projectState = projectState;
        this.revoker = revoker;
        this.users = users;
        this.projectLogAccess = projectLogAccess;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        String ticket = ticketParameter(session.getUri());
        Optional<LogTicketService.TicketRecord> record = ticket == null ? Optional.empty() : tickets.consume(ticket);
        if (record.isEmpty()) {
            closeQuietly(session, TICKET_REJECTED);
            return;
        }
        var consumed = record.get();
        String projectId = consumed.projectId();
        try (ProjectLifecycleGate.Lease ignored = acquireHandshake(projectId)) {
            if (projectState != null && "DELETING".equals(projectState.apply(projectId))) {
                closeQuietly(session, TICKET_REJECTED);
                return;
            }
            String runId = consumed.runId();
            BoundSession bound = new BoundSession(session, projectId, runId,
                (chunk, meta) -> publishAppend(runId, chunk, meta));
            // Publish the pending session before checking team access so closeProject can find
            // it if disbandment commits during the handshake. Pending sessions cannot send frames.
            sessions.put(session.getId(), bound);
            try {
                authorizeSession(bound, consumed);
            } catch (RuntimeException ex) {
                closeBound(bound, TICKET_REJECTED);
                if (!(ex instanceof ApiException)) throw ex;
            }
        } catch (ApiException ex) {
            closeQuietly(session, TICKET_REJECTED);
        }
    }

    private void authorizeSession(BoundSession bound, LogTicketService.TicketRecord ticket) {
        if (!projectLogAccess.test(ticket.userId(), bound.projectId)) {
            closeBound(bound, TICKET_REJECTED);
            return;
        }
        synchronized (bound) {
            if (bound.revoked) return;
            if (revoker != null) {
                bound.registration = revoker.register(ticket.userId(), ticket.authVersion(),
                    () -> closeBound(bound, CREDENTIALS_REVOKED));
            }
        }
        // Check the current account after registering so a concurrent password change either
        // appears in this read or finds the new registration.
        if (!versionCurrent(ticket)) {
            closeBound(bound, CREDENTIALS_REVOKED);
            return;
        }
        synchronized (bound) {
            if (bound.revoked) return;
            logService.addListener(bound.runId, bound.listener);
            bound.ready = true;
        }
    }

    private boolean detach(BoundSession bound) {
        synchronized (bound) {
            if (bound.revoked) return false;
            bound.revoked = true;
            sessions.remove(bound.session.getId(), bound);
            logService.removeListener(bound.runId, bound.listener);
            if (bound.registration != null) bound.registration.close();
            return true;
        }
    }

    private void closeBound(BoundSession bound, CloseStatus status) {
        if (detach(bound)) closeQuietly(bound.session, status);
    }

    private boolean versionCurrent(LogTicketService.TicketRecord record) {
        if (users == null) return true;
        return users.findById(record.userId()).filter(UserStore.UserAccount::enabled)
            .map(account -> account.authVersion() == record.authVersion())
            .orElse(false);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        BoundSession bound = sessions.get(session.getId());
        if (bound == null || !bound.ready || bound.revoked || bound.rejected) return;
        Long lastSeq;
        try {
            ObjectNode frame = StrictWsFrame.object(JSON, message.getPayload());
            StrictWsFrame.requireExactFields(frame, "type", "lastSeq");
            if (!"log.subscribe".equals(StrictWsFrame.requireText(frame, "type"))) {
                reject(bound);
                return;
            }
            lastSeq = StrictWsFrame.requireNullableNonNegativeLong(frame, "lastSeq");
        } catch (IllegalArgumentException ex) {
            reject(bound);
            return;
        }
        subscribe(bound, lastSeq);
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession session, org.springframework.web.socket.BinaryMessage message) {
        // Binary payloads belong to the terminal channel only; the log socket never echoes them.
        BoundSession bound = sessions.get(session.getId());
        if (bound != null && bound.ready) bound.rejected = true;
    }

    private void subscribe(BoundSession bound, Long lastSeq) {
        RunLogWindow window = logService.windowFor(bound.runId);
        RunLogWindow.WindowMeta meta = window.meta();
        LogReplayCursor.ReplayPlan plan = LogReplayCursor.plan(lastSeq, meta);
        var chunks = plan.startSeq() == null ? List.<RunLogWindow.Chunk>of() : window.chunksAfter(plan.startSeq() - 1);
        var accepted = new java.util.ArrayList<RunLogWindow.Chunk>();
        for (RunLogWindow.Chunk chunk : chunks) {
            if (bound.cursor.accept(chunk.seq())) accepted.add(chunk);
        }
        ObjectNode replay = replayFrame(accepted, meta);
        if (plan.gap()) {
            // Single LOG_GAP marker: the client's strict parser ignores unknown fields, and the
            // gap range makes the discontinuity explicit alongside firstAvailableSeq.
            ObjectNode gap = replay.putObject("gap");
            gap.put("kind", "LOG_GAP");
            gap.put("fromSeq", lastSeq == null ? 1 : lastSeq + 1);
            gap.put("toSeq", meta.firstAvailableSeq() - 1);
        }
        send(bound, replay);
        RunSummary run = runSummaryById.apply(bound.runId);
        if (run != null && RunStateReducerBridge.isTerminal(run.state())) {
            bound.completeSent = true;
            send(bound, completeFrame(meta.lastAvailableSeq()));
        }
    }

    public void closeRun(String runId) {
        for (BoundSession bound : List.copyOf(sessions.values())) {
            if (runId.equals(bound.runId)) {
                closeBound(bound, CloseStatus.GOING_AWAY);
            }
        }
    }

    /** Ends all log streams for a project after the team revokes access. */
    public void closeProject(String projectId) {
        for (BoundSession bound : List.copyOf(sessions.values())) {
            if (projectId.equals(bound.projectId)) closeBound(bound, PROJECT_ACCESS_REVOKED);
        }
    }

    /** Sends one completion frame after the terminal Run's persisted log has been flushed. */
    public void publishComplete(String runId) {
        Long lastSeq = logService.windowFor(runId).meta().lastAvailableSeq();
        for (BoundSession bound : sessions.values()) {
            if (!bound.runId.equals(runId) || !bound.ready || bound.rejected || bound.revoked || bound.completeSent) continue;
            bound.completeSent = true;
            send(bound, completeFrame(lastSeq));
        }
    }

    /** Publishes one persisted chunk to subscribed sessions of the run; duplicates are dropped. */
    public void publishAppend(String runId, RunLogWindow.Chunk chunk, RunLogWindow.WindowMeta meta) {
        for (BoundSession bound : sessions.values()) {
            if (!bound.runId.equals(runId) || !bound.ready || bound.rejected || bound.revoked) continue;
            if (!bound.cursor.accept(chunk.seq())) continue;
            send(bound, appendFrame(chunk, meta));
        }
    }

    /** Pushes a run.state frame so the browser can reload a settled run. */
    public void publishRunState(String runId, RunSummary summary) {
        for (BoundSession bound : sessions.values()) {
            if (!bound.runId.equals(runId) || bound.rejected || bound.revoked) continue;
            ObjectNode frame = JSON.createObjectNode();
            frame.put("type", "run.state");
            frame.set("run", JSON.valueToTree(summary));
            send(bound, frame);
        }
    }

    /** Periodic keep-alive for all subscribed sessions. */
    public void heartbeat() {
        for (BoundSession bound : sessions.values()) {
            if (bound.rejected || bound.revoked) continue;
            ObjectNode frame = JSON.createObjectNode();
            frame.put("type", "stream.heartbeat");
            frame.put("serverTime", clock.instant().toString());
            send(bound, frame);
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        BoundSession bound = sessions.get(session.getId());
        if (bound != null) detach(bound);
    }

    private void reject(BoundSession bound) {
        bound.rejected = true;
        sendError(bound, "PROTOCOL_ERROR");
    }

    private void sendError(BoundSession bound, String code) {
        ObjectNode frame = JSON.createObjectNode();
        frame.put("type", "stream.error");
        frame.put("code", code);
        frame.put("retryable", false);
        send(bound, frame);
    }

    private ObjectNode replayFrame(java.util.List<RunLogWindow.Chunk> chunks, RunLogWindow.WindowMeta meta) {
        ObjectNode frame = JSON.createObjectNode();
        frame.put("type", "log.replay");
        ArrayNode array = frame.putArray("chunks");
        for (RunLogWindow.Chunk chunk : chunks) {
            array.add(chunkNode(chunk));
        }
        frame.set("window", metaNode(meta));
        return frame;
    }

    private ObjectNode appendFrame(RunLogWindow.Chunk chunk, RunLogWindow.WindowMeta meta) {
        ObjectNode frame = JSON.createObjectNode();
        frame.put("type", "log.append");
        frame.set("chunk", chunkNode(chunk));
        frame.set("window", metaNode(meta));
        return frame;
    }

    private ObjectNode completeFrame(Long lastSeq) {
        ObjectNode frame = JSON.createObjectNode();
        frame.put("type", "log.complete");
        if (lastSeq == null) {
            frame.putNull("lastSeq");
        } else {
            frame.put("lastSeq", lastSeq);
        }
        return frame;
    }

    private ObjectNode chunkNode(RunLogWindow.Chunk chunk) {
        ObjectNode node = JSON.createObjectNode();
        node.put("seq", chunk.seq());
        node.put("text", chunk.text());
        node.put("byteLength", chunk.byteLength());
        node.put("persistedAt", chunk.persistedAt().toString());
        return node;
    }

    private ObjectNode metaNode(RunLogWindow.WindowMeta meta) {
        ObjectNode node = JSON.createObjectNode();
        if (meta.firstAvailableSeq() == null) {
            node.putNull("firstAvailableSeq");
            node.putNull("lastAvailableSeq");
        } else {
            node.put("firstAvailableSeq", meta.firstAvailableSeq());
            node.put("lastAvailableSeq", meta.lastAvailableSeq());
        }
        node.put("retainedBytes", meta.retainedBytes());
        node.put("truncated", meta.truncated());
        node.put("evictedBytes", meta.evictedBytes());
        return node;
    }

    private void send(BoundSession bound, ObjectNode frame) {
        if (!bound.ready || bound.revoked) return;
        try {
            if (bound.session.isOpen()) {
                bound.session.sendMessage(new TextMessage(JSON.writeValueAsBytes(frame)));
            }
        } catch (IOException ignored) {
            // Broken transports are handled by afterConnectionClosed.
        }
    }

    private static void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            session.close(status);
        } catch (IOException ignored) { }
    }

    private ProjectLifecycleGate.Lease acquireHandshake(String projectId) {
        if (gate == null) {
            return () -> { };
        }
        return gate.tryAcquire(projectId).orElseThrow(
            () -> new ApiException("PROJECT_BUSY", 409, "Project is busy"));
    }

    private static String ticketParameter(URI uri) {
        if (uri == null || uri.getQuery() == null) return null;
        for (String pair : uri.getQuery().split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length == 2 && parts[0].equals("ticket")) {
                return java.net.URLDecoder.decode(parts[1], StandardCharsets.UTF_8);
            }
        }
        return null;
    }

    /** Bridges run states without a hard dependency on the run package's reducer. */
    private static final class RunStateReducerBridge {
        static boolean isTerminal(String state) {
            return RunState.SUCCEEDED.name().equals(state) || RunState.FAILED.name().equals(state)
                || RunState.CANCELLED.name().equals(state) || RunState.TIMED_OUT.name().equals(state);
        }
    }
}
