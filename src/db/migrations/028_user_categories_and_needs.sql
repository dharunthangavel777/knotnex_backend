-- ═══════════════════════════════════════════════════════════════════════════════
-- 028_USER_CATEGORIES_AND_NEEDS.SQL
-- Dynamic User Category Management, Role-Based Organization Access, & Needs Module
-- Non-destructive, idempotent, and reversible migration
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. USER CATEGORIES ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_categories (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                      VARCHAR(64) UNIQUE NOT NULL,
    name                      VARCHAR(120) NOT NULL,
    short_label               VARCHAR(60),
    description               TEXT,
    examples                  JSONB NOT NULL DEFAULT '[]'::jsonb,
    icon                      VARCHAR(80) DEFAULT 'category',
    account_type              VARCHAR(32) NOT NULL DEFAULT 'USER', -- 'USER' | 'ORGANIZATION'
    status                    VARCHAR(32) NOT NULL DEFAULT 'DRAFT', -- 'DRAFT' | 'PUBLISHED' | 'DISABLED'
    requires_verification     BOOLEAN NOT NULL DEFAULT FALSE,
    requires_admin_approval   BOOLEAN NOT NULL DEFAULT FALSE,
    can_access_org_dashboard  BOOLEAN NOT NULL DEFAULT FALSE,
    is_system                 BOOLEAN NOT NULL DEFAULT FALSE,
    display_order             INTEGER NOT NULL DEFAULT 0,
    created_by                UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by                UUID REFERENCES users(id) ON DELETE SET NULL,
    published_at              TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_categories_status ON user_categories(status, display_order);
CREATE INDEX IF NOT EXISTS idx_user_categories_account_type ON user_categories(account_type, status);

-- ─── 2. CATEGORY PERMISSIONS MATRIX ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS category_permissions (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id               UUID NOT NULL REFERENCES user_categories(id) ON DELETE CASCADE,
    module_key                VARCHAR(64) NOT NULL,
    can_view                  BOOLEAN NOT NULL DEFAULT FALSE,
    can_create                BOOLEAN NOT NULL DEFAULT FALSE,
    can_edit                  BOOLEAN NOT NULL DEFAULT FALSE,
    can_delete                BOOLEAN NOT NULL DEFAULT FALSE,
    can_submit                BOOLEAN NOT NULL DEFAULT FALSE,
    can_publish               BOOLEAN NOT NULL DEFAULT FALSE,
    can_manage_applications   BOOLEAN NOT NULL DEFAULT FALSE,
    can_view_analytics        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (category_id, module_key)
);

CREATE INDEX IF NOT EXISTS idx_category_permissions_cat ON category_permissions(category_id);

-- ─── 3. ADDITIVE NON-DESTRUCTIVE COLUMNS ON EXISTING TABLES ───────────────────
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS user_category_id UUID REFERENCES user_categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_category_code VARCHAR(64);

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS user_category_id UUID REFERENCES user_categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_category_code VARCHAR(64);

ALTER TABLE organization_verification_requests
    ADD COLUMN IF NOT EXISTS user_category_id UUID REFERENCES user_categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_category_code VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_users_category_code ON users(user_category_code);
CREATE INDEX IF NOT EXISTS idx_orgs_category_code ON organizations(user_category_code);

-- ─── 4. USER CATEGORY ASSIGNMENTS (AUDIT + REVERSIBILITY) ─────────────────────
CREATE TABLE IF NOT EXISTS user_category_assignments (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id               UUID NOT NULL REFERENCES user_categories(id) ON DELETE RESTRICT,
    org_id                    UUID REFERENCES organizations(id) ON DELETE CASCADE,
    verification_request_id   UUID REFERENCES organization_verification_requests(id) ON DELETE SET NULL,
    assignment_status         VARCHAR(32) NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE' | 'PENDING_VERIFICATION' | 'REVOKED'
    assigned_by               UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    metadata                  JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_user_cat_assign_user ON user_category_assignments(user_id, assignment_status);
CREATE INDEX IF NOT EXISTS idx_user_cat_assign_cat ON user_category_assignments(category_id);

-- ─── 5. SEED DEFAULT SYSTEM CATEGORIES ────────────────────────────────────────
INSERT INTO user_categories (
    code, name, short_label, description, examples, icon, account_type,
    status, requires_verification, requires_admin_approval, can_access_org_dashboard,
    is_system, display_order, published_at
) VALUES
(
    'GENERAL_USER',
    'General User',
    'General User',
    'Individual community members, volunteers, job seekers, and allies exploring inclusive events, careers, schemes, and needs.',
    '["General public", "Individual users", "Community members", "Volunteers & donors", "People interested in disability inclusion"]'::jsonb,
    'person',
    'USER',
    'PUBLISHED',
    FALSE,
    FALSE,
    FALSE,
    TRUE,
    1,
    NOW()
),
(
    'KNOTNEX_ORG',
    'KnotNex Organization',
    'Disability-Focused Org',
    'Verified organizations directly serving persons with disabilities and disability inclusion initiatives with full Organization Dashboard access including Needs.',
    '["Disability support organizations", "NGOs", "Special education schools", "Rehabilitation centres", "Disability welfare trusts"]'::jsonb,
    'verified_user',
    'ORGANIZATION',
    'PUBLISHED',
    TRUE,
    TRUE,
    TRUE,
    TRUE,
    2,
    NOW()
),
(
    'OTHER_ORG',
    'Other Organization',
    'Partner Institution',
    'Educational institutions, employers, corporates, and partner communities contributing inclusive events, careers, and schemes (without Needs module access).',
    '["Colleges & universities", "Schools", "Corporates & CSR foundations", "Training institutes", "Government & public bodies"]'::jsonb,
    'corporate_fare',
    'ORGANIZATION',
    'PUBLISHED',
    TRUE,
    TRUE,
    TRUE,
    TRUE,
    3,
    NOW()
)
ON CONFLICT (code) DO NOTHING;

-- Seed default permissions matrix idempotently (only insert missing module keys per seeded category)
WITH cat_ids AS (
    SELECT id, code FROM user_categories WHERE code IN ('GENERAL_USER', 'KNOTNEX_ORG', 'OTHER_ORG')
),
seed_matrix AS (
    -- GENERAL_USER
    SELECT 'GENERAL_USER' AS code, 'user_app' AS module_key, TRUE AS can_view, FALSE AS can_create, FALSE AS can_edit, FALSE AS can_delete, FALSE AS can_submit, FALSE AS can_publish, FALSE AS can_manage_applications, FALSE AS can_view_analytics
    UNION ALL SELECT 'GENERAL_USER', 'org_dashboard', FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'events',        TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'careers',       TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'schemes',       TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'needs',         TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'volunteers',    FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'applications',  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'analytics',     FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'org_profile',   FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'campaigns',     FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'achievements',  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'GENERAL_USER', 'tickets',       TRUE,  TRUE,  FALSE, FALSE, TRUE,  FALSE, FALSE, FALSE

    -- KNOTNEX_ORG (Full Organization Dashboard + Needs)
    UNION ALL SELECT 'KNOTNEX_ORG', 'user_app',      TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'KNOTNEX_ORG', 'org_dashboard', TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'events',        TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'careers',       TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'schemes',       TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'needs',         TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'volunteers',    TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'applications',  TRUE,  FALSE, TRUE,  FALSE, FALSE, FALSE, TRUE,  TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'analytics',     TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'org_profile',   TRUE,  FALSE, TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'KNOTNEX_ORG', 'campaigns',     TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, FALSE, TRUE
    UNION ALL SELECT 'KNOTNEX_ORG', 'achievements',  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'KNOTNEX_ORG', 'tickets',       TRUE,  TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  FALSE

    -- OTHER_ORG (Restricted Org Dashboard — Needs & Volunteers strictly disabled)
    UNION ALL SELECT 'OTHER_ORG', 'user_app',        TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'OTHER_ORG', 'org_dashboard',   TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE
    UNION ALL SELECT 'OTHER_ORG', 'events',          TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'OTHER_ORG', 'careers',         TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'OTHER_ORG', 'schemes',         TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, TRUE,  TRUE
    UNION ALL SELECT 'OTHER_ORG', 'needs',           FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'OTHER_ORG', 'volunteers',      FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'OTHER_ORG', 'applications',    TRUE,  FALSE, TRUE,  FALSE, FALSE, FALSE, TRUE,  TRUE
    UNION ALL SELECT 'OTHER_ORG', 'analytics',       TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE
    UNION ALL SELECT 'OTHER_ORG', 'org_profile',     TRUE,  FALSE, TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'OTHER_ORG', 'campaigns',       TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, FALSE, TRUE
    UNION ALL SELECT 'OTHER_ORG', 'achievements',    TRUE,  TRUE,  TRUE,  TRUE,  FALSE, FALSE, FALSE, FALSE
    UNION ALL SELECT 'OTHER_ORG', 'tickets',         TRUE,  TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  FALSE
)
INSERT INTO category_permissions (
    category_id, module_key, can_view, can_create, can_edit, can_delete,
    can_submit, can_publish, can_manage_applications, can_view_analytics
)
SELECT c.id, s.module_key, s.can_view, s.can_create, s.can_edit, s.can_delete,
       s.can_submit, s.can_publish, s.can_manage_applications, s.can_view_analytics
FROM seed_matrix s
JOIN cat_ids c ON c.code = s.code
ON CONFLICT (category_id, module_key) DO NOTHING;

-- ─── 6. SAFE, IDEMPOTENT & REVERSIBLE BACKFILL OF EXISTING PRODUCTION ACCOUNTS ──
DO $$
DECLARE
    v_general_id UUID;
    v_knotnex_org_id UUID;
    v_other_org_id UUID;
BEGIN
    SELECT id INTO v_general_id FROM user_categories WHERE code = 'GENERAL_USER' LIMIT 1;
    SELECT id INTO v_knotnex_org_id FROM user_categories WHERE code = 'KNOTNEX_ORG' LIMIT 1;
    SELECT id INTO v_other_org_id FROM user_categories WHERE code = 'OTHER_ORG' LIMIT 1;

    -- Classify existing organizations conservatively:
    -- Corporate/CSR/College/School/University/Tech/Partner types -> OTHER_ORG; NGOs/Rehab/Hospital/Welfare -> KNOTNEX_ORG
    UPDATE organizations
    SET user_category_id = CASE
            WHEN LOWER(COALESCE(type, '')) ~ '(college|university|school|corporate|csr|company|startup|partner|institute)'
                THEN v_other_org_id
            ELSE v_knotnex_org_id
        END,
        user_category_code = CASE
            WHEN LOWER(COALESCE(type, '')) ~ '(college|university|school|corporate|csr|company|startup|partner|institute)'
                THEN 'OTHER_ORG'
            ELSE 'KNOTNEX_ORG'
        END
    WHERE user_category_id IS NULL;

    -- Sync organization owners & general users without touching existing roles or banned/verified flags
    UPDATE users u
    SET user_category_id = CASE
            WHEN LOWER(COALESCE(u.role, 'user')) = 'organization' THEN COALESCE(o.user_category_id, v_knotnex_org_id)
            ELSE v_general_id
        END,
        user_category_code = CASE
            WHEN LOWER(COALESCE(u.role, 'user')) = 'organization' THEN COALESCE(o.user_category_code, 'KNOTNEX_ORG')
            ELSE 'GENERAL_USER'
        END
    FROM (
        SELECT DISTINCT ON (owner_id) owner_id, user_category_id, user_category_code
        FROM organizations
        ORDER BY owner_id, created_at DESC
    ) o
    WHERE u.id = o.owner_id
      AND u.user_category_id IS NULL;

    -- Backfill remaining users who do not own an organization row
    UPDATE users
    SET user_category_id = CASE
            WHEN LOWER(COALESCE(role, 'user')) = 'organization' THEN v_knotnex_org_id
            ELSE v_general_id
        END,
        user_category_code = CASE
            WHEN LOWER(COALESCE(role, 'user')) = 'organization' THEN 'KNOTNEX_ORG'
            ELSE 'GENERAL_USER'
        END
    WHERE user_category_id IS NULL
      AND LOWER(COALESCE(role, 'user')) <> 'admin';

    -- Record reversible assignment ledger entries for newly backfilled users
    INSERT INTO user_category_assignments (user_id, category_id, org_id, assignment_status, metadata)
    SELECT u.id,
           u.user_category_id,
           o.id,
           'ACTIVE',
           '{"source":"migration_028_backfill"}'::jsonb
    FROM users u
    LEFT JOIN LATERAL (
        SELECT id FROM organizations WHERE owner_id = u.id ORDER BY created_at DESC LIMIT 1
    ) o ON TRUE
    WHERE u.user_category_id IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM user_category_assignments a
          WHERE a.user_id = u.id AND a.assignment_status = 'ACTIVE'
      );
END $$;

-- ─── 7. NEEDS MODULE TABLES ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS needs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
    title                 VARCHAR(200) NOT NULL,
    description           TEXT NOT NULL,
    need_type             VARCHAR(80) NOT NULL,
    required_items        JSONB NOT NULL DEFAULT '[]'::jsonb,
    quantity_needed       INTEGER NOT NULL DEFAULT 1 CHECK (quantity_needed >= 1),
    quantity_fulfilled    INTEGER NOT NULL DEFAULT 0 CHECK (quantity_fulfilled >= 0),
    unit                  VARCHAR(50) NOT NULL DEFAULT 'units',
    estimated_amount      NUMERIC(12, 2) CHECK (estimated_amount IS NULL OR estimated_amount >= 0),
    amount_raised         NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount_raised >= 0),
    currency              VARCHAR(10) NOT NULL DEFAULT 'INR',
    urgency_level         VARCHAR(20) NOT NULL DEFAULT 'Medium', -- 'Low' | 'Medium' | 'High' | 'Critical'
    target_beneficiaries  TEXT,
    city                  VARCHAR(120),
    state                 VARCHAR(120),
    location              VARCHAR(255),
    support_methods       JSONB NOT NULL DEFAULT '["PRODUCT","QUANTITY","VOLUNTEER"]'::jsonb,
    deadline              TIMESTAMPTZ,
    supporting_documents  JSONB NOT NULL DEFAULT '[]'::jsonb,
    cover_url             TEXT,
    status                VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    -- Allowed lifecycle: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED' | 'PUBLISHED' | 'PARTIALLY_FULFILLED' | 'FULFILLED' | 'CLOSED'
    approval_status       VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    is_published          BOOLEAN NOT NULL DEFAULT FALSE,
    admin_feedback        TEXT,
    rejection_reason      TEXT,
    submitted_at          TIMESTAMPTZ,
    approved_at           TIMESTAMPTZ,
    approved_by           UUID REFERENCES users(id) ON DELETE SET NULL,
    published_at          TIMESTAMPTZ,
    published_by          UUID REFERENCES users(id) ON DELETE SET NULL,
    fulfilled_at          TIMESTAMPTZ,
    closed_at             TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_needs_org ON needs(org_id, status);
CREATE INDEX IF NOT EXISTS idx_needs_status ON needs(status, is_published, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_needs_urgency ON needs(urgency_level, deadline);

CREATE TABLE IF NOT EXISTS need_contributions (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    need_id               UUID NOT NULL REFERENCES needs(id) ON DELETE CASCADE,
    contributor_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contributor_name      VARCHAR(150),
    contributor_email     VARCHAR(255),
    contributor_phone     VARCHAR(40),
    support_method        VARCHAR(32) NOT NULL, -- 'PRODUCT' | 'QUANTITY' | 'FINANCIAL' | 'VOLUNTEER' | 'SERVICE'
    quantity_contributed  INTEGER NOT NULL DEFAULT 0 CHECK (quantity_contributed >= 0),
    financial_amount      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (financial_amount >= 0),
    item_details          JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes                 TEXT,
    availability_date     TIMESTAMPTZ,
    status                VARCHAR(32) NOT NULL DEFAULT 'CONFIRMED', -- 'CONFIRMED' | 'VERIFIED' | 'FULFILLED' | 'CANCELLED' | 'REJECTED'
    verified_by           UUID REFERENCES users(id) ON DELETE SET NULL,
    verified_at           TIMESTAMPTZ,
    org_notes             TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_need_contrib_need ON need_contributions(need_id, status);
CREATE INDEX IF NOT EXISTS idx_need_contrib_user ON need_contributions(contributor_user_id, created_at DESC);

-- ─── 8. ADMIN APPROVAL & CATEGORY AUDIT LOGS ──────────────────────────────────
CREATE TABLE IF NOT EXISTS admin_approval_logs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type           VARCHAR(50) NOT NULL, -- 'user_category' | 'need' | 'org_verification'
    entity_id             UUID NOT NULL,
    action                VARCHAR(64) NOT NULL, -- 'create' | 'update' | 'approve' | 'reject' | 'request_changes' | 'publish' | 'unpublish' | 'disable' | 'close' | 'assign_category'
    previous_status       VARCHAR(50),
    new_status            VARCHAR(50),
    actor_id              UUID REFERENCES users(id) ON DELETE SET NULL,
    remarks               TEXT,
    metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_approval_logs_entity ON admin_approval_logs(entity_type, entity_id, created_at DESC);
