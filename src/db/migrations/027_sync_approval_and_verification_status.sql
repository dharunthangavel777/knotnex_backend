-- ============================================================================
-- Migration 027: Synchronize approval_status and is_verified for all active/live content
-- Ensures previously approved/published content is immediately visible in the User App
-- ============================================================================

-- 1. Events: Synchronize approved status
UPDATE events 
SET approval_status = 'APPROVED', 
    is_verified = TRUE,
    reviewed_at = COALESCE(reviewed_at, verified_at, updated_at, NOW())
WHERE (is_verified = TRUE OR status IN ('published', 'upcoming', 'ongoing'))
  AND (approval_status IS NULL OR approval_status != 'REJECTED');

-- 2. Jobs: Synchronize approved status
UPDATE jobs 
SET approval_status = 'APPROVED', 
    is_verified = TRUE,
    reviewed_at = COALESCE(reviewed_at, verified_at, updated_at, NOW())
WHERE (is_verified = TRUE OR status = 'open')
  AND (approval_status IS NULL OR approval_status != 'REJECTED');

-- 3. Schemes: Synchronize approved status
UPDATE schemes 
SET approval_status = 'APPROVED', 
    is_verified = TRUE,
    reviewed_at = COALESCE(reviewed_at, verified_at, updated_at, NOW())
WHERE (is_verified = TRUE OR status = 'active')
  AND (approval_status IS NULL OR approval_status != 'REJECTED');

-- 4. Campaigns: Synchronize approved status
UPDATE org_campaigns 
SET approval_status = 'APPROVED', 
    is_verified = TRUE,
    reviewed_at = COALESCE(reviewed_at, updated_at, NOW())
WHERE (is_verified = TRUE OR status IN ('active', 'published'))
  AND (approval_status IS NULL OR approval_status != 'REJECTED');

-- 5. Create index for super-fast public listing queries
CREATE INDEX IF NOT EXISTS idx_events_public_approval ON events (approval_status, is_verified, status);
CREATE INDEX IF NOT EXISTS idx_jobs_public_approval ON jobs (approval_status, is_verified, status);
CREATE INDEX IF NOT EXISTS idx_schemes_public_approval ON schemes (approval_status, is_verified, status);
CREATE INDEX IF NOT EXISTS idx_campaigns_public_approval ON org_campaigns (approval_status, is_verified, status);
