-- ═══════════════════════════════════════════════════════════════════════════════
-- 026_ORGANIZATION_CONTENT_APPROVAL_WORKFLOW.SQL
-- Centralized Admin Approval Lifecycle for Events, Jobs, Schemes & Campaigns
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. EVENTS APPROVAL STATUS & AUDIT COLUMNS ───
ALTER TABLE events ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) DEFAULT 'PENDING_APPROVAL';
ALTER TABLE events ADD COLUMN IF NOT EXISTS admin_feedback TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE events ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE events ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- ─── 2. JOBS APPROVAL STATUS & AUDIT COLUMNS ───
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) DEFAULT 'PENDING_APPROVAL';
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS admin_feedback TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- ─── 3. SCHEMES APPROVAL STATUS & AUDIT COLUMNS ───
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) DEFAULT 'PENDING_APPROVAL';
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS admin_feedback TEXT;
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE schemes ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- ─── 4. CAMPAIGNS APPROVAL STATUS & AUDIT COLUMNS ───
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) DEFAULT 'PENDING_APPROVAL';
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT FALSE;
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS admin_feedback TEXT;
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE org_campaigns ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- ─── 5. CENTRALIZED CONTENT MODERATION HISTORY TABLE ───
CREATE TABLE IF NOT EXISTS content_moderation_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content_id UUID NOT NULL,
    content_type VARCHAR(50) NOT NULL, -- 'event', 'job', 'scheme', 'campaign'
    org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
    previous_status VARCHAR(50) NOT NULL,
    new_status VARCHAR(50) NOT NULL,
    action VARCHAR(50) NOT NULL, -- 'approve', 'reject', 'request_changes', 'unpublish', 'suspend', 'archive', 'submit', 'resubmit'
    admin_feedback TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mod_history_content ON content_moderation_history(content_type, content_id);
CREATE INDEX IF NOT EXISTS idx_mod_history_org ON content_moderation_history(org_id);
CREATE INDEX IF NOT EXISTS idx_mod_history_created ON content_moderation_history(created_at DESC);

-- ─── 6. BACKFILL EXISTING PRODUCTION RECORDS SAFELY ───
-- For events:
UPDATE events
SET approval_status = 'APPROVED', is_verified = TRUE
WHERE (is_verified = TRUE OR status IN ('published', 'upcoming', 'ongoing', 'completed'))
  AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

UPDATE events
SET approval_status = 'REJECTED', is_verified = FALSE
WHERE status = 'rejected' AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

UPDATE events
SET approval_status = 'DRAFT', is_verified = FALSE
WHERE status = 'draft' AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

-- For jobs:
UPDATE jobs
SET approval_status = 'APPROVED', is_verified = TRUE
WHERE (is_verified = TRUE OR status = 'open')
  AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

UPDATE jobs
SET approval_status = 'REJECTED', is_verified = FALSE
WHERE status = 'rejected' AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

UPDATE jobs
SET approval_status = 'DRAFT', is_verified = FALSE
WHERE status = 'draft' AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

-- For schemes:
UPDATE schemes
SET approval_status = 'APPROVED', is_verified = TRUE
WHERE (is_verified = TRUE OR status = 'active')
  AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

UPDATE schemes
SET approval_status = 'REJECTED', is_verified = FALSE
WHERE status = 'rejected' AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

-- For campaigns:
UPDATE org_campaigns
SET approval_status = 'APPROVED', is_verified = TRUE
WHERE status = 'active'
  AND (approval_status IS NULL OR approval_status = 'PENDING_APPROVAL');

-- ─── 7. PERFORMANCE & FILTER INDEXES ───
CREATE INDEX IF NOT EXISTS idx_events_approval_status ON events(approval_status, is_verified);
CREATE INDEX IF NOT EXISTS idx_jobs_approval_status ON jobs(approval_status, is_verified);
CREATE INDEX IF NOT EXISTS idx_schemes_approval_status ON schemes(approval_status, is_verified);
CREATE INDEX IF NOT EXISTS idx_org_campaigns_approval_status ON org_campaigns(approval_status, is_verified);
