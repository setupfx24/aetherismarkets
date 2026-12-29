-- Reporting and blocking of client-written content in copy trading (master profiles and announcements).
CREATE TABLE IF NOT EXISTS social_blocks (
    tenant_id   BIGINT NOT NULL REFERENCES tenants(id),
    user_id     BIGINT NOT NULL,
    master_id   BIGINT NOT NULL REFERENCES social_masters(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id, master_id)
);

CREATE TABLE IF NOT EXISTS social_reports (
    id              BIGSERIAL PRIMARY KEY,
    tenant_id       BIGINT NOT NULL REFERENCES tenants(id),
    user_id         BIGINT NOT NULL,
    master_id       BIGINT NOT NULL REFERENCES social_masters(id),
    -- NULL: the profile itself
    announcement_id BIGINT REFERENCES social_announcements(id),
    reason          TEXT NOT NULL CHECK (reason IN ('spam', 'misleading', 'abusive', 'other')),
    details         TEXT NOT NULL DEFAULT '',
    -- the text as it was when it was reported
    content         TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'removed', 'dismissed')),
    review_note     TEXT,
    reviewed_by     TEXT,
    reviewed_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_reports_status_idx ON social_reports (tenant_id, status, id DESC);
-- one open report per client and item
CREATE UNIQUE INDEX IF NOT EXISTS social_reports_open_idx ON social_reports (tenant_id, user_id, master_id, COALESCE(announcement_id, 0)) WHERE status = 'open';

-- set when the Back Office takes an announcement down
ALTER TABLE social_announcements ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['social_blocks','social_reports'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
            EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''aetherismarkets.tenant_id'', true), '''')::bigint)', t);
        END IF;
    END LOOP;
END $$;
