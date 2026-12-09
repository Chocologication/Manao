package com.manao.poc4.team;

import static com.manao.poc4.team.TeamContracts.*;

import com.manao.poc4.config.SecurityConfig;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Conditional(SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1")
public final class TeamInvitationController {
    private final TeamInvitationService invitations;

    public TeamInvitationController(TeamInvitationService invitations) {
        this.invitations = invitations;
    }

    @PostMapping("/teams/{teamId}/invitations")
    public ResponseEntity<TeamInvitationView> invite(Authentication authentication, @PathVariable String teamId,
                                                     @Valid @RequestBody InviteMemberRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
            .body(invitations.invite(authentication.getName(), teamId, request));
    }

    @GetMapping("/teams/{teamId}/invitations")
    public ResponseEntity<List<TeamInvitationView>> listTeam(Authentication authentication, @PathVariable String teamId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(invitations.listTeamInvitations(authentication.getName(), teamId));
    }

    @DeleteMapping("/teams/{teamId}/invitations/{invitationId}")
    public ResponseEntity<Void> cancel(Authentication authentication, @PathVariable String teamId,
                                       @PathVariable String invitationId) {
        invitations.cancelInvitation(authentication.getName(), teamId, invitationId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/team-invitations")
    public ResponseEntity<List<TeamInvitationView>> listMine(Authentication authentication) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(invitations.listMyPendingInvitations(authentication.getName()));
    }

    @PostMapping("/team-invitations/{invitationId}/accept")
    public ResponseEntity<TeamSummary> accept(Authentication authentication, @PathVariable String invitationId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(invitations.acceptInvitation(authentication.getName(), invitationId));
    }

    @PostMapping("/team-invitations/{invitationId}/decline")
    public ResponseEntity<Void> decline(Authentication authentication, @PathVariable String invitationId) {
        invitations.declineInvitation(authentication.getName(), invitationId);
        return ResponseEntity.noContent().build();
    }
}
