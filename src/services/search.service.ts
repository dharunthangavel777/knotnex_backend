import { query } from '../config/database';
import { logger } from '../config/logger';

export type SearchCategoryType =
  | 'all'
  | 'posts'
  | 'reels'
  | 'events'
  | 'jobs'
  | 'users'
  | 'organizations'
  | 'campaigns'
  | 'needs'
  | 'schemes'
  | 'resources';

const FALLBACK_UUID = '00000000-0000-0000-0000-000000000000';

// Simple TTL in-memory cache for public non-user-specific discovery/trending/suggestions
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const publicCache = new Map<string, CacheEntry<any>>();

function getCached<T>(key: string): T | null {
  const entry = publicCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    publicCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs: number = 60_000): void {
  if (publicCache.size > 300) {
    const firstKey = publicCache.keys().next().value;
    if (firstKey) publicCache.delete(firstKey);
  }
  publicCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function safeUuid(id?: string): string {
  return id && /^[0-9a-fA-F-]{36}$/.test(id) ? id : FALLBACK_UUID;
}

interface ParsedQuery {
  raw: string;
  clean: string;
  handle: string;
  hashtag: string;
  likePattern: string;
  prefixPattern: string;
  isHashtag: boolean;
  isHandle: boolean;
}

function parseQuery(rawQuery: string): ParsedQuery {
  const raw = (rawQuery || '').trim();
  const lower = raw.toLowerCase();
  const isHashtag = lower.startsWith('#');
  const isHandle = lower.startsWith('@') || lower.endsWith('@knotnex');

  let handle = lower.replace(/^@+/, '').replace(/@knotnex$/i, '').trim();
  let hashtag = lower.replace(/^#+/, '').trim();
  const clean = lower.replace(/^[#@]+/, '').replace(/@knotnex$/i, '').trim();

  if (!handle) handle = clean;
  if (!hashtag) hashtag = clean;

  return {
    raw,
    clean,
    handle,
    hashtag,
    likePattern: `%${clean}%`,
    prefixPattern: `${clean}%`,
    isHashtag,
    isHandle,
  };
}

export class SearchService {
  // ─── 1. UNIVERSAL SEARCH (ALL OR SPECIFIC CATEGORY) ──────────────────────

  static async universalSearch(params: {
    q: string;
    type?: SearchCategoryType;
    page?: number;
    limit?: number;
    userId?: string;
  }) {
    const parsed = parseQuery(params.q);
    const type = (params.type || 'all').toLowerCase() as SearchCategoryType;
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(params.limit) || 20));
    const currentUserId = safeUuid(params.userId);

    if (!parsed.clean) {
      return {
        query: '',
        type,
        page,
        limit,
        items: [],
        sections: {
          users: [],
          organizations: [],
          posts: [],
          reels: [],
          events: [],
          jobs: [],
          campaigns: [],
          needs: [],
          schemes: [],
          resources: [],
        },
      };
    }

    // Record search analytics asynchronously (never blocks response)
    this.recordSearchAnalytics(parsed.raw).catch(() => {});
    if (currentUserId !== FALLBACK_UUID) {
      this.recordUserSearchHistory(currentUserId, parsed.raw, type).catch(() => {});
    }

    if (type === 'all') {
      const sectionLimit = 5;
      const [
        users,
        organizations,
        posts,
        reels,
        events,
        jobs,
        campaigns,
        needs,
        schemes,
        resources,
      ] = await Promise.all([
        this.searchUsers(parsed, currentUserId, 1, sectionLimit),
        this.searchOrganizations(parsed, currentUserId, 1, sectionLimit),
        this.searchPosts(parsed, currentUserId, 1, sectionLimit, 'post'),
        this.searchPosts(parsed, currentUserId, 1, sectionLimit, 'reel'),
        this.searchEvents(parsed, 1, sectionLimit),
        this.searchJobs(parsed, 1, sectionLimit),
        this.searchCampaigns(parsed, 1, sectionLimit),
        this.searchNeeds(parsed, 1, sectionLimit),
        this.searchSchemes(parsed, 1, sectionLimit),
        this.searchResources(parsed, currentUserId, 1, sectionLimit),
      ]);

      return {
        query: parsed.raw,
        type: 'all',
        page: 1,
        limit: sectionLimit,
        sections: {
          users,
          organizations,
          posts,
          reels,
          events,
          jobs,
          campaigns,
          needs,
          schemes,
          resources,
        },
      };
    }

    let items: any[] = [];
    switch (type) {
      case 'users':
        items = await this.searchUsers(parsed, currentUserId, page, limit);
        break;
      case 'organizations':
        items = await this.searchOrganizations(parsed, currentUserId, page, limit);
        break;
      case 'posts':
        items = await this.searchPosts(parsed, currentUserId, page, limit, 'post');
        break;
      case 'reels':
        items = await this.searchPosts(parsed, currentUserId, page, limit, 'reel');
        break;
      case 'events':
        items = await this.searchEvents(parsed, page, limit);
        break;
      case 'jobs':
        items = await this.searchJobs(parsed, page, limit);
        break;
      case 'campaigns':
        items = await this.searchCampaigns(parsed, page, limit);
        break;
      case 'needs':
        items = await this.searchNeeds(parsed, page, limit);
        break;
      case 'schemes':
        items = await this.searchSchemes(parsed, page, limit);
        break;
      case 'resources':
        items = await this.searchResources(parsed, currentUserId, page, limit);
        break;
      default:
        items = [];
    }

    return {
      query: parsed.raw,
      type,
      page,
      limit,
      hasMore: items.length === limit,
      items,
    };
  }

  // ─── 2. INDIVIDUAL CATEGORY SEARCHES (RANKED & PRIVACY-SAFE) ─────────────

  static async searchUsers(
    parsed: ParsedQuery,
    currentUserId: string,
    page: number,
    limit: number
  ) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         u.id,
         u.full_name,
         u.username,
         u.avatar_url,
         u.role,
         u.is_verified,
         u.user_sector_code,
         up.bio,
         up.district,
         up.state,
         up.skills,
         up.disability_type,
         EXISTS(
           SELECT 1 FROM user_followers uf
           WHERE uf.following_id = u.id AND uf.follower_id = $4
         ) AS is_following,
         (
           CASE
             WHEN LOWER(COALESCE(u.username, '')) = $2 THEN 100
             WHEN LOWER(u.full_name) = $2 THEN 90
             WHEN LOWER(COALESCE(u.username, '')) LIKE $3 THEN 80
             WHEN LOWER(u.full_name) LIKE $3 THEN 70
             WHEN LOWER(u.full_name) LIKE $1 THEN 50
             WHEN LOWER(COALESCE(u.username, '')) LIKE $1 THEN 45
             WHEN EXISTS (SELECT 1 FROM unnest(COALESCE(up.skills, '{}')) s WHERE LOWER(s) LIKE $1) THEN 35
             ELSE 20
           END
         ) AS relevance_score
       FROM users u
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.is_banned = FALSE
         AND u.id <> $4
         AND u.role IN ('user', 'organization')
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = $4 AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = $4)
         )
         AND (
           LOWER(u.full_name) LIKE $1
           OR LOWER(COALESCE(u.username, '')) LIKE $1
           OR LOWER(COALESCE(u.user_sector_code, '')) LIKE $1
           OR LOWER(COALESCE(up.bio, '')) LIKE $1
           OR LOWER(COALESCE(up.district, '')) LIKE $1
           OR LOWER(COALESCE(up.state, '')) LIKE $1
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(up.skills, '{}')) s WHERE LOWER(s) LIKE $1)
         )
       ORDER BY relevance_score DESC, u.is_verified DESC, u.created_at DESC
       LIMIT $5 OFFSET $6`,
      [parsed.likePattern, parsed.handle, parsed.prefixPattern, currentUserId, limit, offset]
    );

    return res.rows.map((r: any) => ({
      id: r.id,
      fullName: r.full_name,
      username: r.username || '',
      knotnexId: r.username ? `${r.username}@knotnex` : '',
      avatarUrl: r.avatar_url || '',
      role: r.role,
      category: r.user_sector_code || (r.role === 'organization' ? 'Organization' : 'Member'),
      isVerified: Boolean(r.is_verified),
      bio: r.bio || '',
      location: [r.district, r.state].filter(Boolean).join(', '),
      skills: r.skills || [],
      isFollowing: Boolean(r.is_following),
      resultType: 'user',
    }));
  }

  static async searchOrganizations(
    parsed: ParsedQuery,
    currentUserId: string,
    page: number,
    limit: number
  ) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         o.id,
         o.owner_id,
         o.name,
         o.slug,
         o.type,
         o.logo_url,
         o.about,
         o.services,
         o.is_verified,
         o.followers_count,
         o.user_sector_code,
         EXISTS(
           SELECT 1 FROM org_followers ofl
           WHERE ofl.org_id = o.id AND ofl.user_id = $4
         ) AS is_following,
         (
           CASE
             WHEN LOWER(COALESCE(o.slug, '')) = $2 THEN 100
             WHEN LOWER(o.name) = $2 THEN 90
             WHEN LOWER(COALESCE(o.slug, '')) LIKE $3 THEN 80
             WHEN LOWER(o.name) LIKE $3 THEN 70
             WHEN LOWER(o.name) LIKE $1 THEN 50
             WHEN LOWER(o.type) LIKE $1 THEN 35
             ELSE 20
           END
         ) AS relevance_score
       FROM organizations o
       LEFT JOIN users owner ON owner.id = o.owner_id
       WHERE COALESCE(owner.is_banned, FALSE) = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE o.owner_id IS NOT NULL
             AND ((bu.blocker_id = $4 AND bu.blocked_id = o.owner_id)
               OR (bu.blocker_id = o.owner_id AND bu.blocked_id = $4))
         )
         AND (
           LOWER(o.name) LIKE $1
           OR LOWER(COALESCE(o.slug, '')) LIKE $1
           OR LOWER(o.type) LIKE $1
           OR LOWER(COALESCE(o.about, '')) LIKE $1
           OR LOWER(COALESCE(o.user_sector_code, '')) LIKE $1
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(o.services, '{}')) sv WHERE LOWER(sv) LIKE $1)
         )
       ORDER BY relevance_score DESC, o.is_verified DESC, o.followers_count DESC
       LIMIT $5 OFFSET $6`,
      [parsed.likePattern, parsed.handle, parsed.prefixPattern, currentUserId, limit, offset]
    );

    return res.rows.map((r: any) => ({
      id: r.id,
      ownerId: r.owner_id,
      name: r.name,
      slug: r.slug || '',
      knotnexId: r.slug ? `${r.slug}@knotnex` : '',
      type: r.type,
      category: r.user_sector_code || r.type,
      logoUrl: r.logo_url || '',
      about: r.about || '',
      services: r.services || [],
      isVerified: Boolean(r.is_verified),
      followersCount: Number(r.followers_count || 0),
      isFollowing: Boolean(r.is_following),
      resultType: 'organization',
    }));
  }

  static async searchPosts(
    parsed: ParsedQuery,
    currentUserId: string,
    page: number,
    limit: number,
    postType: 'post' | 'reel'
  ) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         p.*,
         u.full_name AS author_name,
         u.username  AS author_username,
         u.avatar_url AS author_avatar,
         u.role AS author_role,
         u.is_verified AS author_verified,
         EXISTS(SELECT 1 FROM post_reactions pr WHERE pr.post_id = p.id AND pr.user_id = $4) AS is_liked,
         EXISTS(SELECT 1 FROM saved_items si WHERE si.item_id = p.id AND si.user_id = $4 AND si.item_type = 'post') AS is_saved,
         EXISTS(SELECT 1 FROM user_followers uf WHERE uf.following_id = p.author_id AND uf.follower_id = $4) AS is_following_author,
         (
           CASE
             WHEN EXISTS (SELECT 1 FROM unnest(COALESCE(p.tags, '{}')) t WHERE LOWER(REPLACE(t, '#', '')) = $2) THEN 90
             WHEN LOWER(COALESCE(u.username, '')) = $2 OR LOWER(u.full_name) = $2 THEN 80
             WHEN LOWER(COALESCE(p.caption, '')) LIKE $3 THEN 65
             WHEN to_tsvector('english', COALESCE(p.caption, '')) @@ plainto_tsquery('english', $2) THEN 55
             WHEN LOWER(COALESCE(p.caption, '')) LIKE $1 THEN 40
             ELSE 20
           END
         ) AS relevance_score
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.is_moderated = FALSE
         AND COALESCE(p.audience, 'public') = 'public'
         AND p.post_type = $5
         AND u.is_banned = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = $4 AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = $4)
         )
         AND (
           LOWER(COALESCE(p.caption, '')) LIKE $1
           OR LOWER(COALESCE(p.location, '')) LIKE $1
           OR LOWER(u.full_name) LIKE $1
           OR LOWER(COALESCE(u.username, '')) LIKE $1
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(p.tags, '{}')) t WHERE LOWER(REPLACE(t, '#', '')) LIKE $1)
         )
       ORDER BY relevance_score DESC, (COALESCE(p.likes_count, 0) + COALESCE(p.comments_count, 0) * 2) DESC, p.created_at DESC
       LIMIT $6 OFFSET $7`,
      [parsed.likePattern, parsed.hashtag, parsed.prefixPattern, currentUserId, postType, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: postType,
    }));
  }

  static async searchEvents(parsed: ParsedQuery, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         e.id, e.org_id, e.title, e.category, e.type, e.cover_url,
         e.short_description, e.event_date, e.start_time, e.venue_name,
         e.district, e.state, e.is_free, e.ticket_price, e.status,
         e.registered_count, e.wheelchair_accessible, e.sign_language,
         o.name AS organizer_name, o.logo_url AS organizer_logo, o.is_verified AS organizer_verified,
         (
           CASE
             WHEN LOWER(e.title) = $2 THEN 100
             WHEN LOWER(e.title) LIKE $3 THEN 80
             WHEN LOWER(e.title) LIKE $1 THEN 60
             WHEN LOWER(COALESCE(e.category, '')) LIKE $1 THEN 40
             ELSE 20
           END
         ) AS relevance_score
       FROM events e
       LEFT JOIN organizations o ON o.id = e.org_id
       WHERE e.status IN ('published', 'upcoming', 'ongoing', 'completed')
         AND COALESCE(e.approval_status, 'APPROVED') NOT IN ('PENDING_APPROVAL', 'REJECTED', 'DRAFT')
         AND (
           LOWER(e.title) LIKE $1
           OR LOWER(COALESCE(e.short_description, '')) LIKE $1
           OR LOWER(COALESCE(e.detailed_description, '')) LIKE $1
           OR LOWER(COALESCE(e.category, '')) LIKE $1
           OR LOWER(COALESCE(e.venue_name, '')) LIKE $1
           OR LOWER(COALESCE(e.district, '')) LIKE $1
           OR LOWER(COALESCE(e.state, '')) LIKE $1
           OR LOWER(COALESCE(o.name, '')) LIKE $1
         )
       ORDER BY relevance_score DESC, e.event_date ASC
       LIMIT $4 OFFSET $5`,
      [parsed.likePattern, parsed.clean, parsed.prefixPattern, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'event',
    }));
  }

  static async searchJobs(parsed: ParsedQuery, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         j.id, j.org_id, j.title, j.department, j.type, j.location_type,
         j.location, j.description, j.requirements, j.experience_level,
         j.min_salary, j.max_salary, j.currency, j.status, j.applicants_count,
         o.name AS company_name, o.logo_url AS company_logo, o.is_verified AS company_verified,
         (
           CASE
             WHEN LOWER(j.title) = $2 THEN 100
             WHEN LOWER(j.title) LIKE $3 THEN 80
             WHEN LOWER(j.title) LIKE $1 THEN 60
             WHEN LOWER(COALESCE(o.name, '')) LIKE $1 THEN 45
             ELSE 20
           END
         ) AS relevance_score
       FROM jobs j
       LEFT JOIN organizations o ON o.id = j.org_id
       WHERE j.status = 'open'
         AND COALESCE(j.approval_status, 'APPROVED') NOT IN ('PENDING_APPROVAL', 'REJECTED', 'DRAFT')
         AND (
           LOWER(j.title) LIKE $1
           OR LOWER(COALESCE(j.description, '')) LIKE $1
           OR LOWER(COALESCE(j.department, '')) LIKE $1
           OR LOWER(COALESCE(j.location, '')) LIKE $1
           OR LOWER(COALESCE(j.type, '')) LIKE $1
           OR LOWER(COALESCE(o.name, '')) LIKE $1
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(j.requirements, '{}')) req WHERE LOWER(req) LIKE $1)
         )
       ORDER BY relevance_score DESC, j.created_at DESC
       LIMIT $4 OFFSET $5`,
      [parsed.likePattern, parsed.clean, parsed.prefixPattern, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'job',
    }));
  }

  static async searchCampaigns(parsed: ParsedQuery, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         c.id, c.org_id, c.title, c.goal, c.audience, c.description,
         c.spend, c.reach, c.status, c.created_at,
         o.name AS organization_name, o.logo_url AS organization_logo, o.is_verified AS organization_verified,
         (
           CASE
             WHEN LOWER(c.title) = $2 THEN 100
             WHEN LOWER(c.title) LIKE $3 THEN 80
             WHEN LOWER(c.title) LIKE $1 THEN 60
             ELSE 25
           END
         ) AS relevance_score
       FROM org_campaigns c
       LEFT JOIN organizations o ON o.id = c.org_id
       WHERE c.status = 'active'
         AND COALESCE(c.approval_status, 'APPROVED') NOT IN ('PENDING_APPROVAL', 'REJECTED', 'DRAFT')
         AND (
           LOWER(c.title) LIKE $1
           OR LOWER(COALESCE(c.description, '')) LIKE $1
           OR LOWER(COALESCE(c.audience, '')) LIKE $1
           OR LOWER(COALESCE(o.name, '')) LIKE $1
         )
       ORDER BY relevance_score DESC, c.created_at DESC
       LIMIT $4 OFFSET $5`,
      [parsed.likePattern, parsed.clean, parsed.prefixPattern, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'campaign',
    }));
  }

  static async searchNeeds(parsed: ParsedQuery, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         n.id, n.org_id, n.title, n.description, n.need_type, n.urgency_level,
         n.quantity_needed, n.quantity_fulfilled, n.unit, n.estimated_amount,
         n.amount_raised, n.currency, n.location, n.city, n.state, n.cover_url, n.status,
         o.name AS organization_name, o.logo_url AS organization_logo, o.is_verified AS organization_verified,
         (
           CASE
             WHEN LOWER(n.title) = $2 THEN 100
             WHEN LOWER(n.title) LIKE $3 THEN 80
             WHEN LOWER(n.title) LIKE $1 THEN 60
             ELSE 25
           END
         ) AS relevance_score
       FROM needs n
       LEFT JOIN organizations o ON o.id = n.org_id
       WHERE n.is_published = TRUE
         AND n.status IN ('PUBLISHED', 'PARTIALLY_FULFILLED')
         AND (
           LOWER(n.title) LIKE $1
           OR LOWER(n.description) LIKE $1
           OR LOWER(n.need_type) LIKE $1
           OR LOWER(COALESCE(n.location, '')) LIKE $1
           OR LOWER(COALESCE(n.city, '')) LIKE $1
           OR LOWER(COALESCE(n.state, '')) LIKE $1
           OR LOWER(COALESCE(o.name, '')) LIKE $1
         )
       ORDER BY relevance_score DESC, n.created_at DESC
       LIMIT $4 OFFSET $5`,
      [parsed.likePattern, parsed.clean, parsed.prefixPattern, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'need',
    }));
  }

  static async searchSchemes(parsed: ParsedQuery, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const res = await query(
      `SELECT
         s.id, s.org_id, s.title, s.provider_name, s.type, s.category,
         s.description, s.grant_amount, s.status, s.official_portal_url,
         (
           CASE
             WHEN LOWER(s.title) = $2 THEN 100
             WHEN LOWER(s.title) LIKE $3 THEN 80
             WHEN LOWER(s.title) LIKE $1 THEN 60
             ELSE 25
           END
         ) AS relevance_score
       FROM schemes s
       WHERE s.status IN ('active', 'upcoming')
         AND COALESCE(s.approval_status, 'APPROVED') NOT IN ('PENDING_APPROVAL', 'REJECTED', 'DRAFT')
         AND (
           LOWER(s.title) LIKE $1
           OR LOWER(s.description) LIKE $1
           OR LOWER(s.category) LIKE $1
           OR LOWER(s.provider_name) LIKE $1
         )
       ORDER BY relevance_score DESC, s.created_at DESC
       LIMIT $4 OFFSET $5`,
      [parsed.likePattern, parsed.clean, parsed.prefixPattern, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'scheme',
    }));
  }

  static async searchResources(
    parsed: ParsedQuery,
    currentUserId: string,
    page: number,
    limit: number
  ) {
    const offset = (page - 1) * limit;
    // Public informational posts tagged as article/resource/guide + active schemes
    const res = await query(
      `SELECT
         p.id,
         COALESCE(NULLIF(SPLIT_PART(p.caption, E'\n', 1), ''), 'Community Resource') AS title,
         p.caption AS description,
         p.tags,
         u.full_name AS author_name,
         u.avatar_url AS author_avatar,
         p.created_at,
         'article' AS resource_kind
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.is_moderated = FALSE
         AND COALESCE(p.audience, 'public') = 'public'
         AND u.is_banned = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = $2 AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = $2)
         )
         AND (
           EXISTS (
             SELECT 1 FROM unnest(COALESCE(p.tags, '{}')) t
             WHERE LOWER(REPLACE(t, '#', '')) IN ('resource', 'resources', 'article', 'articles', 'guide', 'accessibility', 'inclusion')
           )
           OR LOWER(COALESCE(p.caption, '')) LIKE '%guide%'
           OR LOWER(COALESCE(p.caption, '')) LIKE '%resource%'
         )
         AND (
           LOWER(COALESCE(p.caption, '')) LIKE $1
           OR LOWER(u.full_name) LIKE $1
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(p.tags, '{}')) t WHERE LOWER(REPLACE(t, '#', '')) LIKE $1)
         )
       ORDER BY p.likes_count DESC, p.created_at DESC
       LIMIT $3 OFFSET $4`,
      [parsed.likePattern, currentUserId, limit, offset]
    );

    return res.rows.map((r: any) => ({
      ...r,
      resultType: 'resource',
    }));
  }

  // ─── 3. EXPLORE / DISCOVERY GRID (REAL PUBLIC CONTENT) ───────────────────

  static async getDiscoveryFeed(params: { page?: number; limit?: number; userId?: string }) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(40, Math.max(6, Number(params.limit) || 24));
    const offset = (page - 1) * limit;
    const currentUserId = safeUuid(params.userId);

    const cacheKey = currentUserId === FALLBACK_UUID ? `discover_${page}_${limit}` : null;
    if (cacheKey) {
      const cached = getCached<any>(cacheKey);
      if (cached) return cached;
    }

    const postsRes = await query(
      `SELECT
         p.*,
         u.full_name AS author_name,
         u.username AS author_username,
         u.avatar_url AS author_avatar,
         u.role AS author_role,
         u.is_verified AS author_verified,
         EXISTS(SELECT 1 FROM post_reactions pr WHERE pr.post_id = p.id AND pr.user_id = $1) AS is_liked,
         EXISTS(SELECT 1 FROM saved_items si WHERE si.item_id = p.id AND si.user_id = $1 AND si.item_type = 'post') AS is_saved
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.is_moderated = FALSE
         AND COALESCE(p.audience, 'public') = 'public'
         AND u.is_banned = FALSE
         AND (
           COALESCE(array_length(p.media_urls, 1), 0) > 0
           OR COALESCE(p.thumbnail_url, '') <> ''
         )
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = $1 AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = $1)
         )
       ORDER BY (COALESCE(p.likes_count, 0) + COALESCE(p.comments_count, 0) * 2 + COALESCE(p.views_count, 0) * 0.1) DESC, p.created_at DESC
       LIMIT $2 OFFSET $3`,
      [currentUserId, limit, offset]
    );

    const result = {
      page,
      limit,
      hasMore: postsRes.rows.length === limit,
      items: postsRes.rows,
    };

    if (cacheKey) setCached(cacheKey, result, 60_000);
    return result;
  }

  // ─── 4. TRENDING & SUGGESTIONS ───────────────────────────────────────────

  static async getTrendingSearches() {
    const cached = getCached<any>('trending_searches');
    if (cached) return cached;

    const [analyticsRes, tagsRes] = await Promise.all([
      query(
        `SELECT display_query AS term, search_count
         FROM search_analytics
         ORDER BY search_count DESC, last_searched_at DESC
         LIMIT 8`
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT LOWER(REPLACE(tag, '#', '')) AS tag, COUNT(*)::int AS usage_count
         FROM posts p, unnest(COALESCE(p.tags, '{}')) AS tag
         WHERE p.is_moderated = FALSE AND COALESCE(p.audience, 'public') = 'public'
         GROUP BY LOWER(REPLACE(tag, '#', ''))
         ORDER BY usage_count DESC
         LIMIT 10`
      ).catch(() => ({ rows: [] })),
    ]);

    const result = {
      trendingQueries: analyticsRes.rows.map((r: any) => r.term),
      trendingHashtags: tagsRes.rows.map((r: any) => `#${r.tag}`),
    };

    setCached('trending_searches', result, 300_000);
    return result;
  }

  static async getSuggestions(q: string) {
    const parsed = parseQuery(q);
    if (!parsed.clean) return [];

    const cacheKey = `suggest_${parsed.clean}`;
    const cached = getCached<string[]>(cacheKey);
    if (cached) return cached;

    const [usersRes, orgsRes, eventsRes, jobsRes] = await Promise.all([
      query(
        `SELECT full_name AS label FROM users
         WHERE is_banned = FALSE AND (LOWER(full_name) LIKE $1 OR LOWER(COALESCE(username, '')) LIKE $1)
         LIMIT 3`,
        [parsed.likePattern]
      ),
      query(
        `SELECT name AS label FROM organizations WHERE LOWER(name) LIKE $1 LIMIT 3`,
        [parsed.likePattern]
      ),
      query(
        `SELECT title AS label FROM events
         WHERE status IN ('published','upcoming','ongoing') AND LOWER(title) LIKE $1
         LIMIT 2`,
        [parsed.likePattern]
      ),
      query(
        `SELECT title AS label FROM jobs WHERE status = 'open' AND LOWER(title) LIKE $1 LIMIT 2`,
        [parsed.likePattern]
      ),
    ]);

    const set = new Set<string>();
    for (const r of [...usersRes.rows, ...orgsRes.rows, ...eventsRes.rows, ...jobsRes.rows]) {
      if (r.label) set.add(String(r.label));
    }

    const suggestions = Array.from(set).slice(0, 8);
    setCached(cacheKey, suggestions, 60_000);
    return suggestions;
  }

  // ─── 5. USER SEARCH HISTORY ──────────────────────────────────────────────

  static async getRecentSearches(userId: string) {
    const uid = safeUuid(userId);
    if (uid === FALLBACK_UUID) return [];
    const res = await query(
      `SELECT query, search_type, created_at
       FROM search_history
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [uid]
    ).catch(() => ({ rows: [] }));
    return res.rows.map((r: any) => r.query);
  }

  static async clearRecentSearches(userId: string) {
    const uid = safeUuid(userId);
    if (uid === FALLBACK_UUID) return;
    await query(`DELETE FROM search_history WHERE user_id = $1`, [uid]).catch(() => {});
  }

  private static async recordUserSearchHistory(userId: string, rawQuery: string, type: string) {
    const trimmed = rawQuery.trim().slice(0, 200);
    if (!trimmed) return;
    await query(
      `INSERT INTO search_history (user_id, query, search_type, created_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id, LOWER(query))
       DO UPDATE SET search_type = EXCLUDED.search_type, created_at = NOW()`,
      [userId, trimmed, type]
    );
  }

  private static async recordSearchAnalytics(rawQuery: string) {
    const trimmed = rawQuery.trim().slice(0, 200);
    const norm = trimmed.toLowerCase();
    if (norm.length < 2) return;
    await query(
      `INSERT INTO search_analytics (query_normalized, display_query, search_count, last_searched_at)
       VALUES ($1, $2, 1, NOW())
       ON CONFLICT (query_normalized)
       DO UPDATE SET search_count = search_analytics.search_count + 1, last_searched_at = NOW()`,
      [norm, trimmed]
    );
  }
}
