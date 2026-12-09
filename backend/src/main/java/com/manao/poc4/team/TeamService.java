package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;

import com.manao.poc4.api.ApiException;
import com.manao.poc4.team.JdbcTeamStore.TeamRow;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.function.BiConsumer;

public final class TeamService {
    private final JdbcTeamStore store;
    private final TeamProperties properties;
    private final Clock clock;
    private final BiConsumer<String, String> cleanupRequested;

    public TeamService(JdbcTeamStore store, TeamProperties properties, Clock clock) {
        this(store, properties, clock, (teamId, ownerId) -> {});
    }

    public TeamService(JdbcTeamStore store, TeamProperties properties, Clock clock,
                       BiConsumer<String, String> cleanupRequested) {
        this.store = store;
        this.properties = properties;
        this.clock = clock;
        this.cleanupRequested = cleanupRequested;
    }

    public TeamSummary createTeam(String captainId, CreateTeamRequest request) {
        String name = teamName(request.name());
        String description = teamDescription(request.description());
        return store.inTransaction(() -> {
            if (!store.lockEnabledUser(captainId)) {
                throw new ApiException("UNAUTHENTICATED", 401, "Authentication required");
            }
            if (store.countTeamsByCaptain(captainId) >= properties.maxTeamsPerCaptain()) {
                throw new ApiException("TEAM_LIMIT_REACHED", 409, "Team limit reached");
            }
            String teamId = UUID.randomUUID().toString();
            Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
            store.insertTeam(new TeamRow(teamId, name, description, captainId, "ACTIVE", now, now));
            store.insertMember(teamId, captainId, "CAPTAIN", now);
            return summary(teamId, captainId);
        });
    }

    public List<TeamSummary> listMyTeams(String userId) {
        return store.listTeams(userId);
    }

    public TeamDetail getTeam(String userId, String teamId) {
        TeamSummary team = summary(teamId, userId);
        DisbandProgress progress = null;
        if ("DISBANDING".equals(team.state())) {
            if (!"CAPTAIN".equals(team.role()) || !team.captainId().equals(userId)) {
                throw teamNotFound();
            }
            progress = new DisbandProgress(team.id(), team.state(), store.countTeamProjects(team.id()), team.materialCount());
        }
        return new TeamDetail(team, store.listMembers(team.id()), store.countPendingInvitations(team.id()), progress);
    }

    public TeamSummary updateTeam(String captainId, String teamId, UpdateTeamRequest request) {
        return store.inTransaction(() -> {
            TeamRow team = lockActiveCaptainTeam(captainId, teamId);
            if (request.name() == null && request.description() == null) {
                throw new IllegalArgumentException("A team update must include a name or description");
            }
            String name = request.name() == null ? team.name() : teamName(request.name());
            String description = request.description() == null ? team.description() : teamDescription(request.description());
            store.updateTeam(team.id(), name, description, clock.instant());
            return summary(team.id(), captainId);
        });
    }

    public MemberRemovalOutcome removeMember(String captainId, String teamId, String memberUserId) {
        MemberRemovalOutcome outcome = store.inTransaction(() -> {
            TeamRow team = lockActiveCaptainTeam(captainId, teamId);
            TeamMemberView member = store.findMember(team.id(), memberUserId).orElseThrow(TeamService::teamNotFound);
            if ("CAPTAIN".equals(member.role())) {
                throw captainCannotLeave();
            }
            return remove(team.id(), member);
        });
        if (outcome == MemberRemovalOutcome.REMOVING) cleanupRequested.accept(teamId, memberUserId);
        return outcome;
    }

    public MemberRemovalOutcome leaveTeam(String userId, String teamId) {
        MemberRemovalOutcome outcome = store.inTransaction(() -> {
            TeamRow team = store.lockTeam(teamId).orElseThrow(TeamService::teamNotFound);
            TeamMemberView member = store.findMember(team.id(), userId)
                .filter(found -> "ACTIVE".equals(found.state())).orElseThrow(TeamService::teamNotFound);
            requireActive(team);
            if ("CAPTAIN".equals(member.role())) {
                throw captainCannotLeave();
            }
            return remove(team.id(), member);
        });
        if (outcome == MemberRemovalOutcome.REMOVING) cleanupRequested.accept(teamId, userId);
        return outcome;
    }

    public DisbandProgress disbandTeam(String captainId, String teamId, DisbandTeamRequest request) {
        DisbandProgress progress = store.inTransaction(() -> {
            TeamRow team = store.lockTeam(teamId).orElseThrow(TeamService::teamNotFound);
            requireCaptain(team, captainId);
            if (!team.name().equals(request.confirmName())) {
                throw new ApiException("VALIDATION_ERROR", 422, "Request validation failed");
            }
            store.requestDisband(teamId, clock.instant());
            TeamSummary summary = summary(teamId, captainId);
            return new DisbandProgress(teamId, summary.state(), store.countTeamProjects(teamId), summary.materialCount());
        });
        cleanupRequested.accept(teamId, null);
        return progress;
    }

    TeamRow lockActiveCaptainTeam(String captainId, String teamId) {
        TeamRow team = store.lockTeam(teamId).orElseThrow(TeamService::teamNotFound);
        requireCaptain(team, captainId);
        requireActive(team);
        return team;
    }

    void requireCaptain(TeamRow team, String userId) {
        if (!team.captainId().equals(userId)
            || store.findMember(team.id(), userId)
                .filter(member -> "CAPTAIN".equals(member.role()) && "ACTIVE".equals(member.state())).isEmpty()) {
            throw teamNotFound();
        }
    }

    static void requireActive(TeamRow team) {
        if (!"ACTIVE".equals(team.state())) {
            throw new ApiException("TEAM_DISBANDING", 409, "Team is being disbanded");
        }
    }

    TeamSummary summary(String teamId, String userId) {
        return store.findSummary(teamId, userId).orElseThrow(TeamService::teamNotFound);
    }

    private MemberRemovalOutcome remove(String teamId, TeamMemberView member) {
        if ("REMOVING".equals(member.state())) {
            return MemberRemovalOutcome.REMOVING;
        }
        Instant now = clock.instant();
        store.cancelMemberInvitations(teamId, member.userId(), now);
        if (store.hasMemberProjects(teamId, member.userId())) {
            store.markMemberRemoving(teamId, member.userId(), now);
            return MemberRemovalOutcome.REMOVING;
        }
        store.deleteMember(teamId, member.userId());
        return MemberRemovalOutcome.REMOVED;
    }

    private static String teamName(String name) {
        if (name == null || name.isBlank() || name.length() > 100) {
            throw new IllegalArgumentException("Team name must be between 1 and 100 characters");
        }
        return name.strip();
    }

    private static String teamDescription(String description) {
        if (description == null || description.isBlank()) {
            return null;
        }
        if (description.length() > 2000) {
            throw new IllegalArgumentException("Team description cannot exceed 2000 characters");
        }
        return description;
    }

    private static ApiException teamNotFound() {
        return new ApiException("TEAM_NOT_FOUND", 404, "Team not found");
    }

    private static ApiException captainCannotLeave() {
        return new ApiException("TEAM_CAPTAIN_CANNOT_LEAVE", 409, "Team captain cannot leave without disbanding");
    }
}
