package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.auth.AuthContracts;
import com.manao.poc4.team.JdbcTeamStore.TeamRow;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public final class TeamInvitationService {
    private final JdbcTeamStore store;
    private final TeamService teams;
    private final TeamProperties properties;
    private final Clock clock;

    public TeamInvitationService(JdbcTeamStore store, TeamService teams, TeamProperties properties, Clock clock) {
        this.store = store;
        this.teams = teams;
        this.properties = properties;
        this.clock = clock;
    }

    public TeamInvitationView invite(String captainId, String teamId, InviteMemberRequest request) {
        return store.inTransaction(() -> {
            TeamRow team = teams.lockActiveCaptainTeam(captainId, teamId);
            String inviteeId = resolveInvitee(request.identifier()).orElseThrow(TeamInvitationService::inviteeNotFound);
            requireNonMember(team.id(), inviteeId);
            if (store.hasPendingInvitation(team.id(), inviteeId)) {
                throw new ApiException("TEAM_INVITATION_ALREADY_PENDING", 409, "An invitation is already pending for this user");
            }
            if (store.countPendingInvitations(team.id()) >= properties.maxMembersPerTeam()) {
                throw memberLimitReached();
            }
            String invitationId = UUID.randomUUID().toString();
            store.insertInvitation(invitationId, team.id(), captainId, inviteeId, now());
            return store.findInvitation(team.id(), invitationId).orElseThrow();
        });
    }

    public List<TeamInvitationView> listTeamInvitations(String captainId, String teamId) {
        TeamRow team = store.findTeam(teamId)
            .orElseThrow(() -> new ApiException("TEAM_NOT_FOUND", 404, "Team not found"));
        teams.requireCaptain(team, captainId);
        TeamService.requireActive(team);
        return store.listPendingTeamInvitations(team.id());
    }

    public void cancelInvitation(String captainId, String teamId, String invitationId) {
        store.inTransaction(() -> {
            TeamRow team = teams.lockActiveCaptainTeam(captainId, teamId);
            TeamInvitationView invitation = store.findInvitation(team.id(), invitationId)
                .orElseThrow(TeamInvitationService::invitationNotFound);
            requirePending(invitation);
            store.respondToInvitation(team.id(), invitation.id(), "CANCELLED", now());
            return null;
        });
    }

    public List<TeamInvitationView> listMyPendingInvitations(String userId) {
        return store.listPendingUserInvitations(userId);
    }

    public TeamSummary acceptInvitation(String userId, String invitationId) {
        return store.inTransaction(() -> {
            TeamInvitationView invitation = lockPendingInvitation(userId, invitationId);
            if (!store.isEnabledUser(userId)) {
                throw invitationNotFound();
            }
            requireNonMember(invitation.teamId(), userId);
            if (store.countActiveMembers(invitation.teamId()) >= properties.maxMembersPerTeam()) {
                throw memberLimitReached();
            }
            Instant now = now();
            store.insertMember(invitation.teamId(), userId, "MEMBER", now);
            store.respondToInvitation(invitation.teamId(), invitation.id(), "ACCEPTED", now);
            return teams.summary(invitation.teamId(), userId);
        });
    }

    public void declineInvitation(String userId, String invitationId) {
        store.inTransaction(() -> {
            TeamInvitationView invitation = lockPendingInvitation(userId, invitationId);
            store.respondToInvitation(invitation.teamId(), invitation.id(), "DECLINED", now());
            return null;
        });
    }

    private TeamInvitationView lockPendingInvitation(String userId, String invitationId) {
        // The first read only discovers the owning team. Lock the parent before reading and
        // changing the invitation so accept, decline, cancellation and disband serialize.
        String teamId = store.findInvitationTeamForInvitee(invitationId, userId)
            .orElseThrow(TeamInvitationService::invitationNotFound);
        TeamRow team = store.lockTeam(teamId).orElseThrow(TeamInvitationService::invitationNotFound);
        TeamInvitationView invitation = store.findInvitation(team.id(), invitationId)
            .filter(found -> found.inviteeId().equals(userId)).orElseThrow(TeamInvitationService::invitationNotFound);
        TeamService.requireActive(team);
        requirePending(invitation);
        return invitation;
    }

    private Optional<String> resolveInvitee(String identifier) {
        if (identifier == null || identifier.isBlank() || identifier.length() > 254) {
            throw new IllegalArgumentException("Invitation identifier is required");
        }
        String username = identifier.strip();
        Optional<String> user = store.findEnabledUserByUsername(username);
        if (user.isPresent() || !username.contains("@")) {
            return user;
        }
        String email;
        try {
            email = AuthContracts.normalizeEmail(username);
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
        return store.findEnabledUserByEmail(email);
    }

    private void requireNonMember(String teamId, String userId) {
        var existing = store.findMember(teamId, userId);
        if (existing.isEmpty()) {
            return;
        }
        if ("REMOVING".equals(existing.get().state())) {
            throw new ApiException("TEAM_MEMBER_REMOVING", 409, "Member removal cleanup is still in progress");
        }
        throw new ApiException("TEAM_ALREADY_MEMBER", 409, "User is already a member of this team");
    }

    private static void requirePending(TeamInvitationView invitation) {
        if (!"PENDING".equals(invitation.state())) {
            throw new ApiException("TEAM_INVITATION_NOT_PENDING", 409, "Team invitation is no longer pending");
        }
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    private static ApiException memberLimitReached() {
        return new ApiException("TEAM_MEMBER_LIMIT_REACHED", 409, "Team member limit reached");
    }

    private static ApiException invitationNotFound() {
        return new ApiException("TEAM_INVITATION_NOT_FOUND", 404, "Team invitation not found");
    }

    private static ApiException inviteeNotFound() {
        return new ApiException("TEAM_INVITEE_NOT_FOUND", 404, "Target user was not found");
    }
}
