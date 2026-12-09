package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;
import static com.manao.poc4.team.TeamServiceTest.expectCode;
import static org.assertj.core.api.Assertions.assertThat;

import com.manao.poc4.team.TeamServiceTest.Fixture;
import org.junit.jupiter.api.Test;

class TeamInvitationServiceTest {
    @Test
    void matchesLegacyUsernameAndNormalizedEmailAndConcealsUnusableAccounts() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();

            assertThat(invite(f, teamId, "legacy").inviteeId()).isEqualTo("legacy");
            assertThat(invite(f, teamId, " Member@Example.Test ").inviteeId()).isEqualTo("registered");
            expectCode("TEAM_INVITEE_NOT_FOUND", () -> invite(f, teamId, "disabled"));
            expectCode("TEAM_INVITEE_NOT_FOUND", () -> invite(f, teamId, "DISABLED@EXAMPLE.TEST"));
            expectCode("TEAM_INVITEE_NOT_FOUND", () -> invite(f, teamId, "missing"));
        }
    }

    @Test
    void restrictsResponsesToTheInviteeAndPermitsReinvitingAfterADeclineOrCancellation() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();
            var first = invite(f, teamId, "legacy");

            expectCode("TEAM_ALREADY_MEMBER", () -> invite(f, teamId, "captain"));
            expectCode("TEAM_INVITATION_ALREADY_PENDING", () -> invite(f, teamId, "legacy"));
            expectCode("TEAM_INVITATION_NOT_FOUND", () -> f.invitations.acceptInvitation("registered", first.id()));
            expectCode("TEAM_INVITATION_NOT_FOUND", () -> f.invitations.declineInvitation("registered", first.id()));
            assertThat(f.invitations.listMyPendingInvitations("legacy")).containsExactly(first);
            assertThat(f.invitations.listMyPendingInvitations("registered")).isEmpty();

            f.invitations.declineInvitation("legacy", first.id());
            expectCode("TEAM_INVITATION_NOT_PENDING", () -> f.invitations.acceptInvitation("legacy", first.id()));
            var second = invite(f, teamId, "legacy");
            f.invitations.cancelInvitation("captain", teamId, second.id());
            var third = invite(f, teamId, "legacy");
            assertThat(f.invitations.listTeamInvitations("captain", teamId)).containsExactly(third);

            var joined = f.invitations.acceptInvitation("legacy", third.id());
            assertThat(joined.role()).isEqualTo("MEMBER");
            assertThat(joined.memberCount()).isEqualTo(2);
            assertThat(f.invitations.listMyPendingInvitations("legacy")).isEmpty();
            expectCode("TEAM_ALREADY_MEMBER", () -> invite(f, teamId, "legacy"));
        }
    }

    @Test
    void enforcesPendingInvitationAndActiveMemberLimitsIndependently() {
        try (Fixture f = new Fixture(5, 2)) {
            String teamId = f.createTeam().id();
            f.insertUser("other", null, true);
            var first = invite(f, teamId, "legacy");
            var second = invite(f, teamId, "registered");

            expectCode("TEAM_INVITATION_ALREADY_PENDING", () -> invite(f, teamId, "legacy"));
            expectCode("TEAM_MEMBER_LIMIT_REACHED", () -> invite(f, teamId, "other"));
            f.invitations.acceptInvitation("legacy", first.id());
            expectCode("TEAM_MEMBER_LIMIT_REACHED", () -> f.invitations.acceptInvitation("registered", second.id()));
            assertThat(f.invitations.listMyPendingInvitations("registered")).containsExactly(second);
        }
    }

    @Test
    void hidesPendingInvitationsAndRejectsMutationsDuringDisbanding() {
        try (Fixture f = new Fixture()) {
            String teamId = f.createTeam().id();
            var invitation = invite(f, teamId, "legacy");
            f.jdbc.update("UPDATE team SET state = 'DISBANDING' WHERE id = ?", teamId);

            assertThat(f.invitations.listMyPendingInvitations("legacy")).isEmpty();
            expectCode("TEAM_DISBANDING", () -> f.invitations.acceptInvitation("legacy", invitation.id()));
            expectCode("TEAM_DISBANDING", () -> f.invitations.cancelInvitation("captain", teamId, invitation.id()));
            expectCode("TEAM_INVITATION_NOT_FOUND", () -> f.invitations.acceptInvitation("registered", invitation.id()));
            assertThat(f.teams.getTeam("captain", teamId).disbandProgress().state()).isEqualTo("DISBANDING");
        }
    }

    private static TeamInvitationView invite(Fixture f, String teamId, String identifier) {
        return f.invitations.invite("captain", teamId, new InviteMemberRequest(identifier));
    }
}
