package com.manao.poc4.log;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.project.ProjectLifecycleGate;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;
import java.util.function.Function;
import java.util.function.Predicate;

/**
 * Single-use opaque log tickets bound to a run AND to the auth_version of the request that issued
 * them (design section 8.1). Only the SHA-256 hash is persisted. Issuing is a conditional INSERT
 * that re-checks the current account version, and consuming is a single atomic JOIN check over
 * hash, unconsumed, expiry, enabled and ticket.auth_version = user.auth_version; a NULL legacy
 * version (pre-V17 rows) is therefore never treated as current.
 */
public final class LogTicketService implements LogTicketAuthenticator {
    public static final Duration TICKET_TTL = Duration.ofSeconds(30);

    /** Ownership + existence gate applied at issuance time. */
    public interface RunAccess {
        boolean check(String ownerId, String projectId, String runId);
    }

    public interface Store {
        /** Conditional insert; false means the account is no longer at the request's version. */
        boolean insert(TicketRecord record);

        Optional<TicketRecord> consumeByHash(String ticketHash);
    }

    public record TicketRecord(String ticketHash, String userId, long authVersion, String projectId,
                               String runId, Instant expiresAt, Instant consumedAt) { }

    public record IssuedTicket(String ticket, Instant expiresAt) { }

    private final Store store;
    private final Clock clock;
    private final RunAccess runAccess;
    private final ProjectLifecycleGate gate;
    private final Function<String, String> projectState;
    private final Predicate<String> projectTeamActive;
    private final SecureRandom random = new SecureRandom();

    public LogTicketService(Store store, Clock clock, RunAccess runAccess) {
        this(store, clock, runAccess, null, null);
    }

    public LogTicketService(Store store, Clock clock, RunAccess runAccess, ProjectLifecycleGate gate,
                            Function<String, String> projectState) {
        this(store, clock, runAccess, gate, projectState, projectId -> true);
    }

    public LogTicketService(Store store, Clock clock, RunAccess runAccess, ProjectLifecycleGate gate,
                            Function<String, String> projectState, Predicate<String> projectTeamActive) {
        this.store = store;
        this.clock = clock;
        this.runAccess = runAccess;
        this.gate = gate;
        this.projectState = projectState;
        this.projectTeamActive = projectTeamActive;
    }

    /** Issues a ticket bound to the request's original auth_version. */
    public IssuedTicket issue(String ownerId, long authVersion, String projectId, String runId) {
        if (!runAccess.check(ownerId, projectId, runId)) {
            throw new ApiException("RUN_NOT_FOUND", 404, "Run not found");
        }
        return issueTicket(ownerId, authVersion, projectId, runId);
    }

    /** The caller must authorize the viewer and verify that the Run belongs to the project. */
    public IssuedTicket issueForAuthorizedViewer(String viewerUserId, long authVersion, String projectId, String runId) {
        return issueTicket(viewerUserId, authVersion, projectId, runId);
    }

    private IssuedTicket issueTicket(String userId, long authVersion, String projectId, String runId) {
        try (var lease = acquireProject(projectId)) {
            requireProjectTeamActive(projectId);
            if (projectState != null && "DELETING".equals(projectState.apply(projectId))) {
                throw new ApiException("PROJECT_LOCKED", 409, "Project is locked");
            }
            byte[] raw = new byte[32];
            random.nextBytes(raw);
            String ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
            Instant expiresAt = clock.instant().plus(TICKET_TTL);
            boolean inserted = store.insert(new TicketRecord(sha256Hex(ticket), userId, authVersion,
                projectId, runId, expiresAt, null));
            if (!inserted) {
                // The password changed between the HTTP authentication and this issuance: never
                // stamp the DB's newer version on a request carrying an old one.
                throw new ApiException("UNAUTHENTICATED", 401, "Authentication required");
            }
            return new IssuedTicket(ticket, expiresAt);
        }
    }

    private ProjectLifecycleGate.Lease acquireProject(String projectId) {
        if (gate == null) return () -> {};
        return gate.tryAcquire(projectId).orElseThrow(() -> {
            requireProjectTeamActive(projectId);
            return new ApiException("PROJECT_BUSY", 409, "Project is busy");
        });
    }

    private void requireProjectTeamActive(String projectId) {
        if (!projectTeamActive.test(projectId)) {
            throw new ApiException("ENTRY_NOT_FOUND", 404, "Entry not found");
        }
    }

    @Override
    public Optional<TicketRecord> consume(String ticket) {
        if (ticket == null || ticket.isBlank()) return Optional.empty();
        return store.consumeByHash(sha256Hex(ticket));
    }

    static String sha256Hex(String value) {
        try {
            StringBuilder builder = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
