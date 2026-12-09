package com.manao.poc4.team;

import java.util.Optional;

public interface TeamMaterialBlobStore {
    void put(String materialId, byte[] body);
    Optional<byte[]> load(String materialId);
    void delete(String materialId);
    void deleteAllForTeam(String teamId);
}
