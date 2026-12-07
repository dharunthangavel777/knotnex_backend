-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 033_remove_mock_org_and_seed_data.sql
-- Description: Removes the mock/seeded 'KnotNex Verified Foundation' organization
--              and its associated seeded campaigns/content for clean production.
-- ═══════════════════════════════════════════════════════════════════════════════

DELETE FROM org_campaigns
WHERE org_id = '20000000-0000-0000-0000-000000000001';

DELETE FROM organizations
WHERE id = '20000000-0000-0000-0000-000000000001'
   OR LOWER(slug) = 'knotnex-foundation';
