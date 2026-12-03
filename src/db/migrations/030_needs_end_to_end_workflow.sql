-- ═══════════════════════════════════════════════════════════════════════════════
-- 030_NEEDS_END_TO_END_WORKFLOW.SQL
-- Dynamic Need Categories, Attachments, Immutable Status History & Full Lifecycle
-- Non-destructive, idempotent migration
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. CONFIGURABLE NEED CATEGORIES ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS need_categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(80) UNIQUE NOT NULL,
    name            VARCHAR(120) NOT NULL,
    description     TEXT,
    icon            VARCHAR(80) DEFAULT 'volunteer_activism',
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    display_order   INTEGER NOT NULL DEFAULT 0,
    created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_need_categories_active ON need_categories(is_active, display_order);

INSERT INTO need_categories (code, name, description, icon, is_active, display_order)
VALUES
('MEDICAL_ASSISTANCE', 'Medical Assistance', 'Medical treatments, therapies, surgeries, and clinical care.', 'medical_services', TRUE, 1),
('EDUCATIONAL_SUPPORT', 'Educational Support', 'Books, Braille kits, scholarships, and special education materials.', 'school', TRUE, 2),
('FINANCIAL_ASSISTANCE', 'Financial Assistance', 'Direct emergency grants, fee support, and financial relief.', 'payments', TRUE, 3),
('ASSISTIVE_DEVICES', 'Assistive Devices', 'Hearing aids, wheelchairs, screen readers, and mobility aids.', 'accessibility_new', TRUE, 4),
('ACCESSIBILITY_SUPPORT', 'Accessibility Support', 'Ramps, tactile paving, captioning, and sign language interpreters.', 'accessible', TRUE, 5),
('EMPLOYMENT_OPPORTUNITIES', 'Employment Opportunities', 'Vocational kits, workplace adaptations, and job readiness tools.', 'work', TRUE, 6),
('FOOD_ESSENTIAL_SUPPLIES', 'Food and Essential Supplies', 'Nutrition kits, groceries, hygiene supplies, and daily essentials.', 'restaurant', TRUE, 7),
('VOLUNTEER_REQUIREMENTS', 'Volunteer Requirements', 'Skilled volunteers, scribes, caregivers, and event helpers.', 'handshake', TRUE, 8),
('INFRASTRUCTURE_REQUIREMENTS', 'Infrastructure Requirements', 'Sensory rooms, classroom equipment, computers, and centre upgrades.', 'domain', TRUE, 9),
('OTHER_NEEDS', 'Other Needs', 'Other verified community or disability support requirements.', 'category', TRUE, 10)
ON CONFLICT (code) DO NOTHING;

-- ─── 2. ADDITIVE COLUMNS ON NEEDS TABLE ───────────────────────────────────────
ALTER TABLE needs
    ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES need_categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS short_description VARCHAR(300),
    ADD COLUMN IF NOT EXISTS beneficiaries_count INTEGER CHECK (beneficiaries_count IS NULL OR beneficiaries_count >= 0),
    ADD COLUMN IF NOT EXISTS supporting_images JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS contact_info JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS additional_requirements TEXT,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assigned_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_needs_category ON needs(category_id);
CREATE INDEX IF NOT EXISTS idx_needs_priority ON needs(urgency_level);
CREATE INDEX IF NOT EXISTS idx_needs_created_at ON needs(created_at DESC);

-- Backfill category_id from existing need_type strings safely
UPDATE needs n
SET category_id = nc.id
FROM need_categories nc
WHERE n.category_id IS NULL
  AND (
    LOWER(n.need_type) = LOWER(nc.name)
    OR (LOWER(n.need_type) LIKE '%medical%' AND nc.code = 'MEDICAL_ASSISTANCE')
    OR (LOWER(n.need_type) LIKE '%assistive%' AND nc.code = 'ASSISTIVE_DEVICES')
    OR (LOWER(n.need_type) LIKE '%mobility%' AND nc.code = 'ASSISTIVE_DEVICES')
    OR (LOWER(n.need_type) LIKE '%educat%' AND nc.code = 'EDUCATIONAL_SUPPORT')
    OR (LOWER(n.need_type) LIKE '%food%' AND nc.code = 'FOOD_ESSENTIAL_SUPPLIES')
    OR (LOWER(n.need_type) LIKE '%financial%' AND nc.code = 'FINANCIAL_ASSISTANCE')
    OR (LOWER(n.need_type) LIKE '%volunteer%' AND nc.code = 'VOLUNTEER_REQUIREMENTS')
    OR (LOWER(n.need_type) LIKE '%infrastructure%' AND nc.code = 'INFRASTRUCTURE_REQUIREMENTS')
  );

-- ─── 3. NEED ATTACHMENTS (GCS IMAGES & PDF DOCUMENTS) ─────────────────────────
CREATE TABLE IF NOT EXISTS need_attachments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    need_id         UUID NOT NULL REFERENCES needs(id) ON DELETE CASCADE,
    attachment_type VARCHAR(20) NOT NULL DEFAULT 'DOCUMENT', -- 'IMAGE' | 'DOCUMENT'
    file_name       VARCHAR(255) NOT NULL,
    file_url        TEXT NOT NULL,
    mime_type       VARCHAR(120),
    file_size_bytes BIGINT,
    uploaded_by     UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_need_attachments_need ON need_attachments(need_id, attachment_type);

-- ─── 4. IMMUTABLE NEED STATUS & APPROVAL HISTORY ──────────────────────────────
CREATE TABLE IF NOT EXISTS need_status_history (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    need_id         UUID NOT NULL REFERENCES needs(id) ON DELETE CASCADE,
    previous_status VARCHAR(40),
    new_status      VARCHAR(40) NOT NULL,
    action          VARCHAR(64) NOT NULL,
    actor_id        UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_role      VARCHAR(32),
    comment         TEXT,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_need_status_history_need ON need_status_history(need_id, created_at DESC);

-- Prevent UPDATE/DELETE on need_status_history for immutability
CREATE OR REPLACE FUNCTION prevent_need_history_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'need_status_history is immutable and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_need_status_history_immutable_upd ON need_status_history;
CREATE TRIGGER trg_need_status_history_immutable_upd
    BEFORE UPDATE OR DELETE ON need_status_history
    FOR EACH ROW EXECUTE FUNCTION prevent_need_history_mutation();
