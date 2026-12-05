-- ═══════════════════════════════════════════════════════════════════════════════
-- 032_UNIVERSAL_SEARCH_AND_HISTORY.SQL
-- PostgreSQL Full-Text + Trigram Search Indexes, Search History & Trending
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ─── 1. PER-USER RECENT SEARCH HISTORY ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS search_history (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    query       VARCHAR(200) NOT NULL,
    search_type VARCHAR(30) DEFAULT 'all',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_search_history_user_query
ON search_history (user_id, LOWER(query));

CREATE INDEX IF NOT EXISTS idx_search_history_user_recent
ON search_history (user_id, created_at DESC);

-- ─── 2. AGGREGATED TRENDING SEARCH ANALYTICS ─────────────────────────────────
CREATE TABLE IF NOT EXISTS search_analytics (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    query_normalized VARCHAR(200) UNIQUE NOT NULL,
    display_query    VARCHAR(200) NOT NULL,
    search_count     INTEGER NOT NULL DEFAULT 1,
    last_searched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_analytics_trending
ON search_analytics (search_count DESC, last_searched_at DESC);

-- ─── 3. TRIGRAM & FULL-TEXT SEARCH INDEXES ───────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_full_name_trgm
ON users USING gin (LOWER(full_name) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_users_username_trgm
ON users USING gin (LOWER(COALESCE(username, '')) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_orgs_name_trgm
ON organizations USING gin (LOWER(name) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_posts_caption_fts
ON posts USING gin (to_tsvector('english', COALESCE(caption, '')));

CREATE INDEX IF NOT EXISTS idx_posts_tags_gin
ON posts USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_events_title_trgm
ON events USING gin (LOWER(title) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_jobs_title_trgm
ON jobs USING gin (LOWER(title) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_schemes_title_trgm
ON schemes USING gin (LOWER(title) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_needs_title_trgm
ON needs USING gin (LOWER(title) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_campaigns_title_trgm
ON org_campaigns USING gin (LOWER(title) gin_trgm_ops);
