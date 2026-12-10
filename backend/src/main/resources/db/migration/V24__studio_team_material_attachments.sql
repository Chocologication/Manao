ALTER TABLE assistant_attachment
    ADD COLUMN source_team_material_id VARCHAR(64) NULL,
    ADD INDEX ix_assistant_attachment_source_material (source_team_material_id);
