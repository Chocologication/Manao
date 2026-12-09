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
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Conditional(SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1/teams")
public final class TeamController {
    private final TeamService teams;

    public TeamController(TeamService teams) {
        this.teams = teams;
    }

    @PostMapping
    public ResponseEntity<TeamSummary> create(Authentication authentication, @Valid @RequestBody CreateTeamRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
            .body(teams.createTeam(authentication.getName(), request));
    }

    @GetMapping
    public ResponseEntity<List<TeamSummary>> list(Authentication authentication) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(teams.listMyTeams(authentication.getName()));
    }

    @GetMapping("/{teamId}")
    public ResponseEntity<TeamDetail> get(Authentication authentication, @PathVariable String teamId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(teams.getTeam(authentication.getName(), teamId));
    }

    @PatchMapping("/{teamId}")
    public ResponseEntity<TeamSummary> update(Authentication authentication, @PathVariable String teamId,
                                              @Valid @RequestBody UpdateTeamRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(teams.updateTeam(authentication.getName(), teamId, request));
    }

    @DeleteMapping("/{teamId}/members/{userId}")
    public ResponseEntity<Void> remove(Authentication authentication, @PathVariable String teamId,
                                       @PathVariable String userId) {
        return removalResponse(teams.removeMember(authentication.getName(), teamId, userId));
    }

    @PostMapping("/{teamId}/leave")
    public ResponseEntity<Void> leave(Authentication authentication, @PathVariable String teamId) {
        return removalResponse(teams.leaveTeam(authentication.getName(), teamId));
    }

    @PostMapping("/{teamId}/disband")
    public ResponseEntity<DisbandProgress> disband(Authentication authentication, @PathVariable String teamId,
                                                    @Valid @RequestBody DisbandTeamRequest request) {
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
            .body(teams.disbandTeam(authentication.getName(), teamId, request));
    }

    private static ResponseEntity<Void> removalResponse(MemberRemovalOutcome outcome) {
        return ResponseEntity.status(outcome == MemberRemovalOutcome.REMOVING ? HttpStatus.ACCEPTED : HttpStatus.NO_CONTENT)
            .build();
    }
}
