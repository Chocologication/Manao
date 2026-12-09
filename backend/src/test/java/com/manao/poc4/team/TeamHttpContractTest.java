package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.manao.poc4.api.ApiError;
import com.manao.poc4.api.GlobalExceptionHandler;
import com.manao.poc4.auth.JwtService;
import com.manao.poc4.config.BackendProfile;
import com.manao.poc4.config.BackendProperties;
import com.manao.poc4.config.SecurityConfig;
import com.manao.poc4.config.StrictHttpJsonConfig;
import com.manao.poc4.config.TeamConfig;
import com.manao.poc4.kubernetes.PublicEndpointGateway;
import com.manao.poc4.project.ProjectProvisioningService;
import com.manao.poc4.project.ProjectRuntimeStore;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.team.TeamServiceTest.Fixture;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.http.HttpMessageConvertersAutoConfiguration;
import org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration;
import org.springframework.boot.autoconfigure.security.servlet.SecurityAutoConfiguration;
import org.springframework.boot.autoconfigure.validation.ValidationAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.DispatcherServletAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;

class TeamHttpContractTest {
    @Test
    void usesRealJwtAndStrictJsonAndKeepsTeamOperationsScopedToTheCaller() {
        try (Fixture f = new Fixture()) {
            var transactions = new DataSourceTransactionManager(f.jdbc.getDataSource());
            new WebApplicationContextRunner()
                .withConfiguration(AutoConfigurations.of(DispatcherServletAutoConfiguration.class,
                    WebMvcAutoConfiguration.class, SecurityAutoConfiguration.class, JacksonAutoConfiguration.class,
                    HttpMessageConvertersAutoConfiguration.class, ValidationAutoConfiguration.class))
                .withUserConfiguration(StrictHttpJsonConfig.class, SecurityConfig.class,
                    TeamConfig.class, TeamController.class, TeamInvitationController.class, GlobalExceptionHandler.class)
                .withBean(JdbcTemplate.class, () -> f.jdbc)
                .withBean(PlatformTransactionManager.class, () -> transactions)
                .withBean(ProjectService.class, () -> new ProjectService(f.jdbc, transactions))
                .withBean(ProjectProvisioningService.class, () -> mock(ProjectProvisioningService.class))
                .withBean(PublicEndpointGateway.class, () -> mock(PublicEndpointGateway.class))
                .withBean(ProjectRuntimeStore.class, () -> mock(ProjectRuntimeStore.class))
                .withBean(BackendProperties.class, () -> new BackendProperties(BackendProfile.LOCAL_CLUSTER,
                    null, null, null, new BackendProperties.Kubernetes(
                        "https://localhost", "team-test", false, false, null, null, 0, null, null),
                    null, null, null, null, null))
                .withPropertyValues("MANAO_JWT_SECRET=0123456789abcdef0123456789abcdef",
                    "manao.poc4.team.max-teams-per-captain=1")
                .run(context -> {
                    var mvc = MockMvcBuilders.webAppContextSetup(context)
                        .addFilters(context.getBean(FilterChainProxy.class)).build();
                    JwtService jwt = context.getBean(JwtService.class);
                    String captain = authorization(jwt, "captain");
                    String member = authorization(jwt, "legacy");
                    String outsider = authorization(jwt, "registered");

                    mvc.perform(get("/api/v1/teams"))
                        .andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
                    mvc.perform(get("/api/v1/team-invitations")
                            .header("Authorization", authorization(jwt, "disabled")))
                        .andExpect(status().isUnauthorized());
                    mvc.perform(post("/api/v1/teams").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"name":"Robotics","captainId":"legacy"}
                                """))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
                    mvc.perform(post("/api/v1/teams").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"name":"   "}
                                """))
                        .andExpect(status().isUnprocessableEntity());

                    var created = mvc.perform(post("/api/v1/teams").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"name":"Robotics"}
                                """))
                        .andExpect(status().isCreated())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(jsonPath("$.role").value("CAPTAIN"))
                        .andExpect(jsonPath("$.captainId").value("captain"))
                        .andReturn();
                    String team = "/api/v1/teams/" + JsonPath.<String>read(created.getResponse().getContentAsString(), "$.id");
                    mvc.perform(post("/api/v1/teams").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"name":"Second"}
                                """))
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("TEAM_LIMIT_REACHED"))
                        .andExpect(jsonPath("$.message").value("Team limit reached"));
                    mvc.perform(get(team).header("Authorization", outsider))
                        .andExpect(status().isNotFound())
                        .andExpect(jsonPath("$.message").value("Team not found"));
                    mvc.perform(post(team + "/invitations").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"identifier":"legacy","teamId":"forged"}
                                """))
                        .andExpect(status().isUnprocessableEntity());
                    var invited = mvc.perform(post(team + "/invitations").header("Authorization", captain)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"identifier":"legacy"}
                                """))
                        .andExpect(status().isCreated())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(jsonPath("$.inviteeId").value("legacy"))
                        .andExpect(jsonPath("$.email").doesNotExist())
                        .andReturn();
                    String invitation = "/api/v1/team-invitations/"
                        + JsonPath.<String>read(invited.getResponse().getContentAsString(), "$.id");

                    mvc.perform(post(invitation + "/accept").header("Authorization", outsider))
                        .andExpect(status().isNotFound())
                        .andExpect(jsonPath("$.code").value("TEAM_INVITATION_NOT_FOUND"));
                    mvc.perform(post(invitation + "/accept").header("Authorization", member))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.role").value("MEMBER"));
                    mvc.perform(patch(team).header("Authorization", member)
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                {"name":"Forged"}
                                """))
                        .andExpect(status().isNotFound());
                    mvc.perform(post(team + "/leave").header("Authorization", captain))
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("TEAM_CAPTAIN_CANNOT_LEAVE"));

                    mvc.perform(post(team + "/leave").header("Authorization", member))
                        .andExpect(status().isNoContent());
                    String teamId = team.substring(team.lastIndexOf('/') + 1);
                    f.join(teamId, "legacy");
                    f.insertTeamProject(teamId, "legacy");
                    mvc.perform(delete(team + "/members/legacy").header("Authorization", captain))
                        .andExpect(status().isAccepted());
                    mvc.perform(get(team).header("Authorization", member))
                        .andExpect(status().isNotFound());
                });
        }
    }

    @Test
    void allTeamCodesHaveBrowserSafeMessages() {
        assertSafe("TEAM_NOT_FOUND", "Team not found");
        assertSafe("TEAM_DISBANDING", "Team is being disbanded");
        assertSafe("TEAM_LIMIT_REACHED", "Team limit reached");
        assertSafe("TEAM_MEMBER_LIMIT_REACHED", "Team member limit reached");
        assertSafe("TEAM_INVITEE_NOT_FOUND", "Target user was not found");
        assertSafe("TEAM_ALREADY_MEMBER", "User is already a member of this team");
        assertSafe("TEAM_MEMBER_REMOVING", "Member removal cleanup is still in progress");
        assertSafe("TEAM_INVITATION_ALREADY_PENDING", "An invitation is already pending for this user");
        assertSafe("TEAM_INVITATION_NOT_FOUND", "Team invitation not found");
        assertSafe("TEAM_INVITATION_NOT_PENDING", "Team invitation is no longer pending");
        assertSafe("TEAM_CAPTAIN_CANNOT_LEAVE", "Team captain cannot leave without disbanding");
        assertSafe("TEAM_TASK_NOT_FOUND", "Team task not found");
        assertSafe("TEAM_TEMPLATE_LOCKED", "Project template must match the team task template");
        assertSafe("TEAM_TASK_PROJECT_ALREADY_EXISTS", "You already have a project for this team task");
        assertSafe("TEAM_PROJECT_LIMIT_REACHED", "Team project limit reached");
        assertSafe("PROJECT_NAME_TAKEN", "Project name is already used in this scope");
        assertSafe("TEAM_MATERIAL_NOT_FOUND", "Team material not found");
        assertSafe("TEAM_MATERIAL_UNSUPPORTED", "Only JPG, PDF, DOCX and XLSX files are supported");
        assertSafe("TEAM_MATERIAL_TOO_LARGE", "Team material exceeds the 8 MiB file size limit");
        assertSafe("TEAM_MATERIAL_QUOTA_EXCEEDED", "Team material storage quota exceeded");
        assertSafe("TEAM_MATERIAL_PARSE_FAILED", "Team material could not be parsed");
        assertSafe("TEAM_MATERIAL_PARSER_BUSY", "Material parser is busy; try again shortly");
        assertSafe("TEAM_MATERIAL_PREVIEW_UNSUPPORTED", "Structured preview is only available for DOCX and XLSX materials");
    }

    private static void assertSafe(String code, String message) {
        ApiError error = new ApiError(code, "sensitive details", null);
        assertThat(error.code()).isEqualTo(code);
        assertThat(error.message()).isEqualTo(message);
    }

    private static String authorization(JwtService jwt, String userId) {
        return "Bearer " + jwt.issue(userId, 0).accessToken();
    }
}
