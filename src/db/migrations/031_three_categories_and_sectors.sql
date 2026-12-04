-- ═══════════════════════════════════════════════════════════════════════════════
-- 031_THREE_CATEGORIES_AND_SECTORS.SQL
-- Enforces 3 Primary User Categories + Dynamic Admin-Controlled Sectors
-- Non-destructive, idempotent migration preserving all existing accounts
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. ENSURE EXACTLY 3 PRIMARY CATEGORIES ARE ACTIVE & PUBLISHED ─────────────
UPDATE user_categories
SET name = CASE code
        WHEN 'GENERAL_USER' THEN 'General Users'
        WHEN 'KNOTNEX_ORG' THEN 'KnotNex Organization'
        WHEN 'OTHER_ORG' THEN 'Other Organizations'
        ELSE name
    END,
    short_label = CASE code
        WHEN 'GENERAL_USER' THEN 'Individual'
        WHEN 'KNOTNEX_ORG' THEN 'KnotNex Org'
        WHEN 'OTHER_ORG' THEN 'Other Org'
        ELSE short_label
    END,
    is_system = TRUE,
    status = 'PUBLISHED'
WHERE code IN ('GENERAL_USER', 'KNOTNEX_ORG', 'OTHER_ORG');

-- ─── 2. USER SECTORS TABLE ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_sectors (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id     UUID NOT NULL REFERENCES user_categories(id) ON DELETE CASCADE,
    code            VARCHAR(80) UNIQUE NOT NULL,
    name            VARCHAR(120) NOT NULL,
    description     TEXT,
    icon            VARCHAR(80) DEFAULT 'category',
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    display_order   INTEGER NOT NULL DEFAULT 0,
    created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (category_id, name)
);

CREATE INDEX IF NOT EXISTS idx_user_sectors_cat_active ON user_sectors(category_id, is_active, display_order);

-- ─── 3. ADDITIVE SECTOR COLUMNS ON EXISTING TABLES ────────────────────────────
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS user_sector_id UUID REFERENCES user_sectors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_sector_code VARCHAR(80);

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS user_sector_id UUID REFERENCES user_sectors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_sector_code VARCHAR(80);

ALTER TABLE organization_verification_requests
    ADD COLUMN IF NOT EXISTS user_sector_id UUID REFERENCES user_sectors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS user_sector_code VARCHAR(80);

-- ─── 4. SEED INITIAL SECTORS UNDER THE 3 PRIMARY CATEGORIES ───────────────────
WITH cat AS (SELECT id, code FROM user_categories WHERE code IN ('GENERAL_USER', 'KNOTNEX_ORG', 'OTHER_ORG')),
sec_seed(cat_code, code, name, description, icon, ord) AS (
    VALUES
    -- Category 1: General Users (Individual)
    ('GENERAL_USER', 'ARTIST', 'Artist', 'Independent artists, performers, and creatives.', 'palette', 1),
    ('GENERAL_USER', 'CONTENT_CREATOR', 'Content Creator', 'Digital storytellers, educators, and media creators.', 'video_camera_front', 2),
    ('GENERAL_USER', 'STUDENT', 'Student', 'Learners and students exploring inclusive opportunities.', 'school', 3),
    ('GENERAL_USER', 'FREELANCER', 'Freelancer', 'Independent consultants, designers, and developers.', 'laptop_mac', 4),
    ('GENERAL_USER', 'VOLUNTEER', 'Volunteer', 'Community volunteers supporting events and needs.', 'handshake', 5),
    ('GENERAL_USER', 'INDIVIDUAL', 'Individual', 'General public and community members.', 'person_outline', 6),
    ('GENERAL_USER', 'ENTREPRENEUR', 'Entrepreneur', 'Founders and social impact builders.', 'rocket_launch', 7),
    ('GENERAL_USER', 'PROFESSIONAL', 'Professional', 'Working professionals and accessibility allies.', 'work', 8),

    -- Category 2: KnotNex Organization
    ('KNOTNEX_ORG', 'NGO', 'NGO', 'Non-governmental organizations working for disability welfare.', 'volunteer_activism', 1),
    ('KNOTNEX_ORG', 'SPECIAL_SCHOOL', 'Special School', 'Special education schools for children with disabilities.', 'school', 2),
    ('KNOTNEX_ORG', 'REHABILITATION_CENTRE', 'Rehabilitation Centre', 'Therapy and physical rehabilitation centres.', 'medical_services', 3),
    ('KNOTNEX_ORG', 'DISABILITY_SUPPORT_ORG', 'Disability Support Organization', 'Direct disability support and advocacy organizations.', 'accessibility_new', 4),
    ('KNOTNEX_ORG', 'CHARITY_ORG', 'Charity Organization', 'Charitable organizations serving differently abled communities.', 'favorite', 5),
    ('KNOTNEX_ORG', 'COMMUNITY_ORG', 'Community Organization', 'Local disability welfare and peer support groups.', 'groups', 6),
    ('KNOTNEX_ORG', 'SOCIAL_WELFARE_ORG', 'Social Welfare Organization', 'Social welfare trusts and inclusion centres.', 'shield_with_heart', 7),
    ('KNOTNEX_ORG', 'FOUNDATION', 'Foundation', 'Disability inclusion and welfare foundations.', 'workspace_premium', 8),

    -- Category 3: Other Organizations
    ('OTHER_ORG', 'INFORMATION_TECHNOLOGY', 'Information Technology', 'IT firms offering inclusive hiring and events.', 'computer', 1),
    ('OTHER_ORG', 'BANKING', 'Banking', 'Banking and financial institutions.', 'account_balance', 2),
    ('OTHER_ORG', 'FINANCE', 'Finance', 'Financial services and fintech partners.', 'payments', 3),
    ('OTHER_ORG', 'HEALTHCARE', 'Healthcare', 'Hospitals, clinics, and healthcare providers.', 'local_hospital', 4),
    ('OTHER_ORG', 'EDUCATION', 'Education', 'Colleges, universities, and training institutes.', 'domain', 5),
    ('OTHER_ORG', 'MANUFACTURING', 'Manufacturing', 'Product manufacturers and industrial partners.', 'precision_manufacturing', 6),
    ('OTHER_ORG', 'CORPORATE_COMPANIES', 'Corporate Companies', 'Enterprises and CSR partner companies.', 'business', 7),
    ('OTHER_ORG', 'RETAIL', 'Retail', 'Retail and commerce organizations.', 'storefront', 8),
    ('OTHER_ORG', 'LOGISTICS', 'Logistics', 'Supply chain and logistics partners.', 'local_shipping', 9),
    ('OTHER_ORG', 'SOFTWARE_COMPANIES', 'Software Companies', 'Software engineering and SaaS companies.', 'code', 10),
    ('OTHER_ORG', 'OTHER_INDUSTRIES', 'Other Industries', 'Other partner organizations and industries.', 'more_horiz', 11)
)
INSERT INTO user_sectors (category_id, code, name, description, icon, is_active, display_order)
SELECT c.id, s.code, s.name, s.description, s.icon, TRUE, s.ord
FROM sec_seed s
JOIN cat c ON c.code = s.cat_code
ON CONFLICT (code) DO NOTHING;

-- ─── 5. BACKFILL EXISTING USERS WITH DEFAULT SECTOR SAFELY ────────────────────
UPDATE users u
SET user_sector_id = (
        SELECT us.id FROM user_sectors us
        WHERE us.category_id = u.user_category_id
        ORDER BY us.display_order ASC LIMIT 1
    ),
    user_sector_code = (
        SELECT us.code FROM user_sectors us
        WHERE us.category_id = u.user_category_id
        ORDER BY us.display_order ASC LIMIT 1
    )
WHERE u.user_category_id IS NOT NULL
  AND u.user_sector_id IS NULL;
