package com.manao.poc4.team;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties(prefix = "manao.poc4.team", ignoreUnknownFields = false)
public record TeamProperties(@DefaultValue("5") int maxTeamsPerCaptain,
                             @DefaultValue("5") int maxMembersPerTeam,
                             @DefaultValue("5") int maxProjectsPerTeam,
                             @DefaultValue Material material) {
    public TeamProperties {
        if (maxTeamsPerCaptain < 1 || maxMembersPerTeam < 1 || maxProjectsPerTeam < 1 || material == null) {
            throw new IllegalArgumentException("Team limits and material configuration are required");
        }
    }

    public record Material(@DefaultValue("8388608") int maxBytes,
                           @DefaultValue("30") int maxFilesPerTeam,
                           @DefaultValue("67108864") long maxTotalBytesPerTeam) {
        public Material {
            if (maxBytes < 1 || maxFilesPerTeam < 1 || maxTotalBytesPerTeam < 1) {
                throw new IllegalArgumentException("Team material limits must be positive");
            }
        }
    }
}
