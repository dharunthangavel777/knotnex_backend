-- ═══════════════════════════════════════════════════════════════════════════════
-- 029_TWO_LEVEL_USER_GROUPS_AND_SUBCATEGORIES.SQL
-- Dynamic Two-Level User Group & Subcategory Management System
-- Non-destructive, idempotent, and reversible migration
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. LEVEL 1: MAIN USER GROUPS ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_groups (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(64) UNIQUE NOT NULL,
    name            VARCHAR(120) NOT NULL,
    description     TEXT,
    icon            VARCHAR(80) DEFAULT 'groups',
    image_url       TEXT,
    account_type    VARCHAR(32) NOT NULL DEFAULT 'USER', -- 'USER' | 'ORGANIZATION'
    status          VARCHAR(32) NOT NULL DEFAULT 'PUBLISHED', -- 'DRAFT' | 'PUBLISHED' | 'DISABLED'
    is_system       BOOLEAN NOT NULL DEFAULT FALSE,
    display_order   INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_groups_status ON user_groups(status, display_order);

-- ─── 2. LEVEL 2: USER SUBCATEGORIES ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_subcategories (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id                  UUID NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
    code                      VARCHAR(80) UNIQUE NOT NULL,
    name                      VARCHAR(120) NOT NULL,
    description               TEXT,
    icon                      VARCHAR(80) DEFAULT 'category',
    image_url                 TEXT,
    eligibility_description   TEXT,
    registration_schema       JSONB NOT NULL DEFAULT '[]'::jsonb,
    requires_verification     BOOLEAN NOT NULL DEFAULT FALSE,
    requires_admin_approval   BOOLEAN NOT NULL DEFAULT FALSE,
    can_access_org_dashboard  BOOLEAN NOT NULL DEFAULT FALSE,
    is_registration_enabled   BOOLEAN NOT NULL DEFAULT TRUE,
    is_system                 BOOLEAN NOT NULL DEFAULT FALSE,
    status                    VARCHAR(32) NOT NULL DEFAULT 'DRAFT', -- 'DRAFT' | 'PUBLISHED' | 'DISABLED'
    display_order             INTEGER NOT NULL DEFAULT 0,
    published_at              TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_subcategories_group ON user_subcategories(group_id, status, display_order);

-- ─── 3. SUBCATEGORY PERMISSIONS MATRIX ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS subcategory_permissions (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subcategory_id            UUID NOT NULL REFERENCES user_subcategories(id) ON DELETE CASCADE,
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
    UNIQUE (subcategory_id, module_key)
);

CREATE INDEX IF NOT EXISTS idx_subcategory_permissions_sub ON subcategory_permissions(subcategory_id);

-- ─── 4. ADDITIVE TWO-LEVEL REFERENCES ON EXISTING TABLES ──────────────────────
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS user_group_id UUID REFERENCES user_groups(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_id UUID REFERENCES user_subcategories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_code VARCHAR(80);

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS user_group_id UUID REFERENCES user_groups(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_id UUID REFERENCES user_subcategories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_code VARCHAR(80),
    ADD COLUMN IF NOT EXISTS category_classification_reviewed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE organization_verification_requests
    ADD COLUMN IF NOT EXISTS user_group_id UUID REFERENCES user_groups(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_id UUID REFERENCES user_subcategories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_subcategory_code VARCHAR(80);

ALTER TABLE user_category_assignments
    ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES user_groups(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS subcategory_id UUID REFERENCES user_subcategories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32) DEFAULT 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_users_subcategory ON users(user_subcategory_id);
CREATE INDEX IF NOT EXISTS idx_orgs_subcategory ON organizations(user_subcategory_id);

-- ─── 5. SEED INITIAL THREE MAIN GROUPS ────────────────────────────────────────
INSERT INTO user_groups (code, name, description, icon, account_type, status, is_system, display_order)
VALUES
(
    'GENERAL_USERS',
    'General Users',
    'For individual people, independent professionals, creators, volunteers, and community members.',
    'person',
    'USER',
    'PUBLISHED',
    TRUE,
    1
),
(
    'KNOTNEX_ORGANIZATIONS',
    'KnotNex Organizations',
    'For organizations primarily working with people with disabilities, accessibility, inclusion, special education, and community welfare.',
    'volunteer_activism',
    'ORGANIZATION',
    'PUBLISHED',
    TRUE,
    2
),
(
    'OTHER_ORGANIZATIONS',
    'Other Organizations',
    'For institutions, businesses, colleges, companies, and CSR partners outside the primary disability-focused organizational group.',
    'corporate_fare',
    'ORGANIZATION',
    'PUBLISHED',
    TRUE,
    3
)
ON CONFLICT (code) DO NOTHING;

-- ─── 6. SEED INITIAL SUBCATEGORIES PER GROUP ──────────────────────────────────
WITH grp AS (SELECT id, code FROM user_groups),
sub_seed(group_code, code, name, description, icon, req_verif, req_approval, org_dash, ord) AS (
    -- Group 1: General Users
    VALUES
    ('GENERAL_USERS', 'GENERAL_INDIVIDUAL', 'General Individual', 'Community members exploring inclusive events, careers, schemes, and needs.', 'person_outline', FALSE, FALSE, FALSE, 1),
    ('GENERAL_USERS', 'ARTIST', 'Artist', 'Independent artists, performers, illustrators, and inclusive creatives.', 'palette', FALSE, FALSE, FALSE, 2),
    ('GENERAL_USERS', 'CONTENT_CREATOR', 'Content Creator', 'Digital storytellers, accessibility advocates, and media creators.', 'video_camera_front', FALSE, FALSE, FALSE, 3),
    ('GENERAL_USERS', 'FREELANCER', 'Freelancer', 'Independent consultants, designers, and skilled professionals.', 'laptop_mac', FALSE, FALSE, FALSE, 4),
    ('GENERAL_USERS', 'STUDENT', 'Student', 'Learners and university students seeking inclusive opportunities.', 'school', FALSE, FALSE, FALSE, 5),
    ('GENERAL_USERS', 'VOLUNTEER', 'Volunteer', 'Community volunteers supporting accessible events and local needs.', 'handshake', FALSE, FALSE, FALSE, 6),
    ('GENERAL_USERS', 'SOCIAL_WORKER', 'Social Worker', 'Social welfare practitioners and community coordinators.', 'diversity_3', FALSE, FALSE, FALSE, 7),
    ('GENERAL_USERS', 'ENTREPRENEUR', 'Entrepreneur', 'Independent founders and social impact builders.', 'rocket_launch', FALSE, FALSE, FALSE, 8),
    ('GENERAL_USERS', 'INDIVIDUAL_CONTRIBUTOR', 'Individual Contributor', 'Donors, mentors, and domain contributors.', 'star_outline', FALSE, FALSE, FALSE, 9),
    ('GENERAL_USERS', 'GENERAL_OTHER', 'Other', 'Other individual community members.', 'more_horiz', FALSE, FALSE, FALSE, 10),

    -- Group 2: KnotNex Organizations
    ('KNOTNEX_ORGANIZATIONS', 'NGO', 'NGO', 'Non-governmental organizations dedicated to disability welfare and inclusion.', 'volunteer_activism', TRUE, TRUE, TRUE, 1),
    ('KNOTNEX_ORGANIZATIONS', 'SPECIAL_SCHOOL', 'Special School', 'Schools providing specialized education and support for children with disabilities.', 'school', TRUE, TRUE, TRUE, 2),
    ('KNOTNEX_ORGANIZATIONS', 'REHABILITATION_CENTRE', 'Rehabilitation Centre', 'Physical, occupational, speech, and therapeutic rehabilitation centres.', 'medical_services', TRUE, TRUE, TRUE, 3),
    ('KNOTNEX_ORGANIZATIONS', 'DISABILITY_SUPPORT_ORG', 'Disability Support Organization', 'Organizations delivering direct services and advocacy for persons with disabilities.', 'accessibility_new', TRUE, TRUE, TRUE, 4),
    ('KNOTNEX_ORGANIZATIONS', 'SPECIAL_EDUCATION_INSTITUTION', 'Special Education Institution', 'Higher or vocational special education institutions.', 'menu_book', TRUE, TRUE, TRUE, 5),
    ('KNOTNEX_ORGANIZATIONS', 'INCLUSIVE_EDUCATION_CENTRE', 'Inclusive Education Centre', 'Centres running inclusive classrooms and adaptive learning programs.', 'cast_for_education', TRUE, TRUE, TRUE, 6),
    ('KNOTNEX_ORGANIZATIONS', 'DISABILITY_WELFARE_ORG', 'Disability Welfare Organization', 'Trusts and societies managing welfare programs for differently abled communities.', 'shield_with_heart', TRUE, TRUE, TRUE, 7),
    ('KNOTNEX_ORGANIZATIONS', 'ASSISTIVE_TECH_ORG', 'Assistive Technology Organization', 'Organizations developing or distributing assistive devices and accessibility tools.', 'devices_other', TRUE, TRUE, TRUE, 8),
    ('KNOTNEX_ORGANIZATIONS', 'COMMUNITY_SUPPORT_ORG', 'Community Support Organization', 'Grassroots disability peer networks and local community welfare groups.', 'groups_2', TRUE, TRUE, TRUE, 9),
    ('KNOTNEX_ORGANIZATIONS', 'KNOTNEX_ORG_OTHER', 'Other', 'Other disability-focused organizations.', 'more_horiz', TRUE, TRUE, TRUE, 10),

    -- Group 3: Other Organizations
    ('OTHER_ORGANIZATIONS', 'IT_COMPANY', 'Information Technology Company', 'Technology firms offering inclusive hiring, events, and accessibility initiatives.', 'computer', TRUE, TRUE, TRUE, 1),
    ('OTHER_ORGANIZATIONS', 'SOFTWARE_COMPANY', 'Software Development Company', 'Software engineering companies hiring diverse talent and hosting tech events.', 'code', TRUE, TRUE, TRUE, 2),
    ('OTHER_ORGANIZATIONS', 'COLLEGE', 'College', 'Degree colleges hosting inclusive campus programs and career drives.', 'account_balance', TRUE, TRUE, TRUE, 3),
    ('OTHER_ORGANIZATIONS', 'UNIVERSITY', 'University', 'Universities offering inclusive scholarships, research, and events.', 'domain', TRUE, TRUE, TRUE, 4),
    ('OTHER_ORGANIZATIONS', 'SCHOOL', 'School', 'Mainstream schools partnering on awareness and inclusive programs.', 'class', TRUE, TRUE, TRUE, 5),
    ('OTHER_ORGANIZATIONS', 'CORPORATE_ORG', 'Corporate Organization', 'Enterprises running inclusive employment and workplace accessibility drives.', 'business', TRUE, TRUE, TRUE, 6),
    ('OTHER_ORGANIZATIONS', 'CSR_ORG', 'CSR Organization', 'Corporate Social Responsibility foundations funding inclusive programs.', 'workspace_premium', TRUE, TRUE, TRUE, 7),
    ('OTHER_ORGANIZATIONS', 'PRODUCT_MANUFACTURER', 'Product Manufacturer', 'Manufacturers partnering on equipment, supplies, or inclusive hiring.', 'precision_manufacturing', TRUE, TRUE, TRUE, 8),
    ('OTHER_ORGANIZATIONS', 'SERVICE_PROVIDER', 'Service Provider', 'Service organizations supporting events, training, and partner programs.', 'support_agent', TRUE, TRUE, TRUE, 9),
    ('OTHER_ORGANIZATIONS', 'STARTUP', 'Startup', 'Early-stage companies hiring inclusive talent and running community events.', 'trending_up', TRUE, TRUE, TRUE, 10),
    ('OTHER_ORGANIZATIONS', 'OTHER_ORG_OTHER', 'Other', 'Other partner institutions or organizations.', 'more_horiz', TRUE, TRUE, TRUE, 11)
)
INSERT INTO user_subcategories (
    group_id, code, name, description, icon,
    requires_verification, requires_admin_approval, can_access_org_dashboard,
    is_registration_enabled, is_system, status, display_order, published_at
)
SELECT g.id, s.code, s.name, s.description, s.icon,
       s.req_verif, s.req_approval, s.org_dash,
       TRUE, TRUE, 'PUBLISHED', s.ord, NOW()
FROM sub_seed s
JOIN grp g ON g.code = s.group_code
ON CONFLICT (code) DO NOTHING;

-- ─── 7. SEED DEFAULT PERMISSION TEMPLATES FOR ALL SEEDED SUBCATEGORIES ─────────
WITH sub_with_group AS (
    SELECT sc.id AS subcategory_id, ug.code AS group_code
    FROM user_subcategories sc
    JOIN user_groups ug ON ug.id = sc.group_id
),
modules(module_key) AS (
    VALUES ('user_app'), ('org_dashboard'), ('events'), ('careers'), ('schemes'),
           ('needs'), ('volunteers'), ('applications'), ('analytics'),
           ('org_profile'), ('campaigns'), ('achievements'), ('tickets')
)
INSERT INTO subcategory_permissions (
    subcategory_id, module_key, can_view, can_create, can_edit, can_delete,
    can_submit, can_publish, can_manage_applications, can_view_analytics
)
SELECT
    swg.subcategory_id,
    m.module_key,
    -- can_view
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN m.module_key IN ('user_app', 'events', 'careers', 'schemes', 'needs', 'tickets')
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN TRUE
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key NOT IN ('needs', 'volunteers')
        ELSE FALSE
    END,
    -- can_create
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN m.module_key = 'tickets'
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'needs', 'volunteers', 'campaigns', 'achievements', 'tickets')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'campaigns', 'achievements', 'tickets')
        ELSE FALSE
    END,
    -- can_edit
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN FALSE
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key NOT IN ('user_app', 'org_dashboard', 'analytics')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key NOT IN ('user_app', 'org_dashboard', 'analytics', 'needs', 'volunteers')
        ELSE FALSE
    END,
    -- can_delete
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN FALSE
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'needs', 'volunteers', 'campaigns', 'achievements')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'campaigns', 'achievements')
        ELSE FALSE
    END,
    -- can_submit
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN m.module_key = 'tickets'
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'needs', 'volunteers', 'campaigns', 'tickets')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'campaigns', 'tickets')
        ELSE FALSE
    END,
    -- can_publish (explicit Admin authorization only)
    FALSE,
    -- can_manage_applications
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN FALSE
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'needs', 'volunteers', 'applications', 'tickets')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key IN ('events', 'careers', 'schemes', 'applications', 'tickets')
        ELSE FALSE
    END,
    -- can_view_analytics
    CASE
        WHEN swg.group_code = 'GENERAL_USERS' THEN FALSE
        WHEN swg.group_code = 'KNOTNEX_ORGANIZATIONS' THEN m.module_key IN ('org_dashboard', 'events', 'careers', 'schemes', 'needs', 'volunteers', 'applications', 'analytics', 'campaigns')
        WHEN swg.group_code = 'OTHER_ORGANIZATIONS' THEN m.module_key IN ('org_dashboard', 'events', 'careers', 'schemes', 'applications', 'analytics', 'campaigns')
        ELSE FALSE
    END
FROM sub_with_group swg
CROSS JOIN modules m
ON CONFLICT (subcategory_id, module_key) DO NOTHING;

-- ─── 8. SAFE BACKFILL OF EXISTING USERS & ORGANIZATIONS (PENDING ADMIN REVIEW) ─
DO $$
DECLARE
    v_grp_general UUID;
    v_grp_knotnex UUID;
    v_grp_other UUID;
    v_sub_general UUID;
    v_sub_ngo UUID;
    v_sub_corp UUID;
BEGIN
    SELECT id INTO v_grp_general FROM user_groups WHERE code = 'GENERAL_USERS' LIMIT 1;
    SELECT id INTO v_grp_knotnex FROM user_groups WHERE code = 'KNOTNEX_ORGANIZATIONS' LIMIT 1;
    SELECT id INTO v_grp_other FROM user_groups WHERE code = 'OTHER_ORGANIZATIONS' LIMIT 1;

    SELECT id INTO v_sub_general FROM user_subcategories WHERE code = 'GENERAL_INDIVIDUAL' LIMIT 1;
    SELECT id INTO v_sub_ngo FROM user_subcategories WHERE code = 'NGO' LIMIT 1;
    SELECT id INTO v_sub_corp FROM user_subcategories WHERE code = 'CORPORATE_ORG' LIMIT 1;

    -- Map organizations conservatively using prior explicit user_category_code (NOT name guessing),
    -- flagged with category_classification_reviewed = FALSE so Admin can verify on Migration Review screen.
    UPDATE organizations
    SET user_group_id = CASE
            WHEN user_category_code = 'OTHER_ORG' THEN v_grp_other
            ELSE v_grp_knotnex
        END,
        user_subcategory_id = CASE
            WHEN user_category_code = 'OTHER_ORG' THEN v_sub_corp
            ELSE v_sub_ngo
        END,
        user_subcategory_code = CASE
            WHEN user_category_code = 'OTHER_ORG' THEN 'CORPORATE_ORG'
            ELSE 'NGO'
        END
    WHERE user_subcategory_id IS NULL;

    -- Sync organization owners first
    UPDATE users u
    SET user_group_id = o.user_group_id,
        user_subcategory_id = o.user_subcategory_id,
        user_subcategory_code = o.user_subcategory_code
    FROM (
        SELECT DISTINCT ON (owner_id) owner_id, user_group_id, user_subcategory_id, user_subcategory_code
        FROM organizations
        ORDER BY owner_id, created_at DESC
    ) o
    WHERE u.id = o.owner_id
      AND LOWER(COALESCE(u.role, 'user')) = 'organization'
      AND u.user_subcategory_id IS NULL;

    -- Sync remaining non-admin users to General Users / General Individual
    UPDATE users
    SET user_group_id = CASE
            WHEN LOWER(COALESCE(role, 'user')) = 'organization' THEN v_grp_knotnex
            ELSE v_grp_general
        END,
        user_subcategory_id = CASE
            WHEN LOWER(COALESCE(role, 'user')) = 'organization' THEN v_sub_ngo
            ELSE v_sub_general
        END,
        user_subcategory_code = CASE
            WHEN LOWER(COALESCE(role, 'user')) = 'organization' THEN 'NGO'
            ELSE 'GENERAL_INDIVIDUAL'
        END
    WHERE user_subcategory_id IS NULL
      AND LOWER(COALESCE(role, 'user')) <> 'admin';
END $$;
