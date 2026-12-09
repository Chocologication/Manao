package com.manao.poc4.config;

import com.manao.poc4.kubernetes.PublicEndpointGateway;
import com.manao.poc4.project.ProjectCreationService;
import com.manao.poc4.project.ProjectProvisioningService;
import com.manao.poc4.project.ProjectRuntimeStore;
import com.manao.poc4.project.ProjectService;
import com.manao.poc4.team.JdbcTeamStore;
import com.manao.poc4.team.TeamInvitationService;
import com.manao.poc4.team.TeamProjectService;
import com.manao.poc4.team.TeamProperties;
import com.manao.poc4.team.TeamService;
import com.manao.poc4.team.TeamTaskService;
import java.time.Clock;
import java.util.Set;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

@Configuration(proxyBeanMethods = false)
@Conditional(SecurityConfig.BackendAuthCondition.class)
@EnableConfigurationProperties(TeamProperties.class)
public class TeamConfig {
    @Bean
    JdbcTeamStore jdbcTeamStore(JdbcTemplate jdbc, PlatformTransactionManager transactions) {
        return new JdbcTeamStore(jdbc, transactions);
    }

    @Bean
    TeamService teamService(JdbcTeamStore teams, TeamProperties properties) {
        return new TeamService(teams, properties, Clock.systemUTC());
    }

    @Bean
    TeamInvitationService teamInvitationService(JdbcTeamStore teams, TeamService service,
                                                TeamProperties properties) {
        return new TeamInvitationService(teams, service, properties, Clock.systemUTC());
    }

    @Bean
    TeamTaskService teamTaskService(JdbcTeamStore teams, JdbcTemplate jdbc) {
        return new TeamTaskService(teams, jdbc, Clock.systemUTC());
    }

    @Bean
    ProjectCreationService projectCreationService(ProjectService projects, ProjectProvisioningService provisioning,
                                                  PublicEndpointGateway endpoints, ProjectRuntimeStore runtimeStore,
                                                  BackendProperties properties) {
        return new ProjectCreationService(projects, provisioning, endpoints, runtimeStore,
            Set.copyOf(properties.runtimeDeps().reservedPublicPorts()));
    }

    @Bean
    TeamProjectService teamProjectService(JdbcTeamStore teams, TeamTaskService tasks, TeamProperties properties,
                                          ProjectService projects, ProjectCreationService creation) {
        return new TeamProjectService(teams, tasks, properties, projects, creation);
    }
}
