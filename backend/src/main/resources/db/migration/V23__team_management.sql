-- V23: team management (Issue #16 Phase 1).
-- Additive migration; follows V4 explicit-clock, V11 VIRTUAL generated-column,
-- and V1-V21 schema-default collation inheritance rules.

CREATE TABLE team (
    id VARCHAR(64) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT NULL,
    captain_id VARCHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL,
    disband_requested_at TIMESTAMP(6) NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_captain FOREIGN KEY (captain_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_state CHECK (state IN ('ACTIVE', 'DISBANDING')),
    KEY ix_team_captain (captain_id, created_at, id),
    KEY ix_team_state (state, disband_requested_at)
) ENGINE=InnoDB;

CREATE TABLE team_member (
    team_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    role VARCHAR(16) NOT NULL,
    state VARCHAR(16) NOT NULL,
    joined_at TIMESTAMP(6) NOT NULL,
    removal_requested_at TIMESTAMP(6) NULL,
    captain_slot VARCHAR(64) GENERATED ALWAYS AS (
        CASE WHEN role = 'CAPTAIN' THEN team_id ELSE NULL END
    ) VIRTUAL,
    PRIMARY KEY (team_id, user_id),
    CONSTRAINT fk_team_member_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_member_user FOREIGN KEY (user_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_member_role CHECK (role IN ('CAPTAIN', 'MEMBER')),
    CONSTRAINT ck_team_member_state CHECK (state IN ('ACTIVE', 'REMOVING')),
    CONSTRAINT ck_team_member_captain_active CHECK (NOT (role = 'CAPTAIN' AND state = 'REMOVING')),
    UNIQUE KEY uq_team_single_captain (captain_slot),
    KEY ix_team_member_user (user_id, state, joined_at, team_id),
    KEY ix_team_member_removing (state, removal_requested_at)
) ENGINE=InnoDB;

CREATE TABLE team_invitation (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    inviter_id VARCHAR(64) NOT NULL,
    invitee_id VARCHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    responded_at TIMESTAMP(6) NULL,
    pending_marker TINYINT GENERATED ALWAYS AS (
        CASE WHEN state = 'PENDING' THEN 1 ELSE NULL END
    ) VIRTUAL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_invitation_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_invitation_inviter FOREIGN KEY (inviter_id) REFERENCES app_user(id),
    CONSTRAINT fk_team_invitation_invitee FOREIGN KEY (invitee_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_invitation_state CHECK (state IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED')),
    UNIQUE KEY uq_team_invitation_pending (team_id, invitee_id, pending_marker),
    KEY ix_team_invitation_team_state (team_id, state, created_at, id),
    KEY ix_team_invitation_invitee_state (invitee_id, state, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_task (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    title VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    template_id VARCHAR(64) NOT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_task_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_task_creator FOREIGN KEY (created_by) REFERENCES app_user(id),
    UNIQUE KEY uq_team_task_team_id (team_id, id),
    KEY ix_team_task_team_created (team_id, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_material (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    team_task_id VARCHAR(64) NULL,
    uploaded_by VARCHAR(64) NOT NULL,
    filename VARCHAR(255) NOT NULL,
    media_type VARCHAR(120) NOT NULL,
    size_bytes BIGINT NOT NULL,
    sha256 CHAR(64) NOT NULL,
    extracted_text MEDIUMTEXT NOT NULL,
    extracted_truncated BOOLEAN NOT NULL DEFAULT FALSE,
    preview_json MEDIUMTEXT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_material_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_material_task FOREIGN KEY (team_id, team_task_id) REFERENCES team_task(team_id, id),
    CONSTRAINT fk_team_material_uploader FOREIGN KEY (uploaded_by) REFERENCES app_user(id),
    CONSTRAINT ck_team_material_size CHECK (size_bytes > 0 AND size_bytes <= 8388608),
    CONSTRAINT ck_team_material_sha256 CHECK (REGEXP_LIKE(sha256, '^[0-9a-f]{64}$', 'c')),
    KEY ix_team_material_team_created (team_id, created_at, id),
    KEY ix_team_material_task (team_task_id, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_material_blob (
    material_id VARCHAR(64) NOT NULL,
    body MEDIUMBLOB NOT NULL,
    PRIMARY KEY (material_id),
    CONSTRAINT fk_team_material_blob_material FOREIGN KEY (material_id) REFERENCES team_material(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Project namespace isolation and team task binding (existing rows keep team_id/team_task_id NULL).
-- Split into two ALTER TABLE statements so VIRTUAL generated column name_scope references an already-existing
-- team_task_id column (aligning with V2/V11 precedent and avoiding MySQL 8.0 minor-version differences).
ALTER TABLE project
    ADD COLUMN team_id VARCHAR(64) NULL,
    ADD COLUMN team_task_id VARCHAR(64) NULL,
    ADD CONSTRAINT ck_project_team_scope CHECK (
        (team_id IS NULL AND team_task_id IS NULL)
        OR (team_id IS NOT NULL AND team_task_id IS NOT NULL)
    ),
    ADD CONSTRAINT fk_project_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_project_team_task FOREIGN KEY (team_id, team_task_id) REFERENCES team_task(team_id, id);

-- MySQL UNIQUE(team_task_id, owner_id) allows unlimited (NULL, owner_id) personal rows while enforcing
-- at most one project per (team_task_id, owner_id), matching V9's uq_project_creation convention.
ALTER TABLE project
    ADD COLUMN name_scope VARCHAR(72) GENERATED ALWAYS AS (
        CASE WHEN team_task_id IS NULL THEN 'P' ELSE CONCAT('T:', team_task_id) END
    ) VIRTUAL,
    DROP INDEX uq_project_owner_name,
    ADD UNIQUE INDEX uq_project_owner_scope_name (owner_id, name_scope, name),
    ADD UNIQUE INDEX uq_project_task_owner (team_task_id, owner_id),
    ADD INDEX ix_project_team_task (team_id, team_task_id, owner_id),
    ADD INDEX ix_project_owner_team (owner_id, team_id, created_at, id);

-- Support indexed run_share revocation by source_project_id during team disbandment / member removal.
ALTER TABLE run_share
    ADD INDEX ix_run_share_source_project (source_project_id);
