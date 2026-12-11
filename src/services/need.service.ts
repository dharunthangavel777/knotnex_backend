import { query, getClient } from '../config/database';
import { CategoryService } from './category.service';
import { NotificationService } from './notification.service';
import { logger } from '../config/logger';

export const NEED_TYPES = [
  'Medical Assistance',
  'Educational Support',
  'Financial Assistance',
  'Assistive Devices',
  'Accessibility Support',
  'Employment Opportunities',
  'Food and Essential Supplies',
  'Volunteer Requirements',
  'Infrastructure Requirements',
  'Other Needs',
] as const;

export const URGENCY_LEVELS = ['Low', 'Medium', 'High', 'Critical'] as const;

export const SUPPORT_METHODS = [
  'PRODUCT',
  'QUANTITY',
  'FINANCIAL',
  'VOLUNTEER',
  'SERVICE',
  'INTEREST',
  'ASSISTANCE',
] as const;

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_APPROVAL'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'],
  CHANGES_REQUESTED: ['PENDING_APPROVAL', 'DRAFT'],
  REJECTED: ['DRAFT', 'PENDING_APPROVAL'],
  APPROVED: ['PUBLISHED', 'ARCHIVED'],
  PUBLISHED: ['UNPUBLISHED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'COMPLETED', 'ARCHIVED'],
  PARTIALLY_FULFILLED: ['UNPUBLISHED', 'FULFILLED', 'COMPLETED', 'ARCHIVED'],
  UNPUBLISHED: ['PUBLISHED', 'ARCHIVED'],
  FULFILLED: ['COMPLETED', 'ARCHIVED'],
  COMPLETED: ['ARCHIVED'],
  CLOSED: ['ARCHIVED'],
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertTransitionAllowed(currentStatus: string, nextStatus: string) {
  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw Object.assign(
      new Error(`Invalid status transition from "${currentStatus}" to "${nextStatus}"`),
      { statusCode: 400 }
    );
  }
}

function normalizeNeedRow(row: any) {
  if (!row) return null;
  const qtyNeeded = Number(row.quantity_needed || 0);
  const qtyFulfilled = Number(row.quantity_fulfilled || 0);
  const qtyRemaining = Math.max(0, qtyNeeded - qtyFulfilled);
  const estimatedAmount =
    row.estimated_amount !== null && row.estimated_amount !== undefined
      ? Number(row.estimated_amount)
      : null;
  const amountRaised = Number(row.amount_raised || 0);
  const progressPercent =
    qtyNeeded > 0
      ? Math.min(100, Math.round((qtyFulfilled / qtyNeeded) * 100))
      : estimatedAmount && estimatedAmount > 0
        ? Math.min(100, Math.round((amountRaised / estimatedAmount) * 100))
        : 0;

  return {
    id: row.id,
    orgId: row.org_id,
    orgName: row.org_name || null,
    orgLogo: row.org_logo || null,
    orgVerified: Boolean(row.org_verified),
    orgCategoryCode: row.org_subcategory_code || row.org_category_code || null,
    createdBy: row.created_by,
    categoryId: row.category_id || null,
    categoryName: row.category_name || row.need_type,
    title: row.title,
    shortDescription: row.short_description || '',
    description: row.description,
    needType: row.category_name || row.need_type,
    requiredItems: Array.isArray(row.required_items) ? row.required_items : [],
    beneficiariesCount:
      row.beneficiaries_count !== null && row.beneficiaries_count !== undefined
        ? Number(row.beneficiaries_count)
        : null,
    quantityNeeded: qtyNeeded,
    quantityFulfilled: qtyFulfilled,
    quantityRemaining: qtyRemaining,
    unit: row.unit || 'units',
    estimatedAmount,
    amountRaised,
    currency: row.currency || 'INR',
    urgencyLevel: row.urgency_level || 'Medium',
    priority: row.urgency_level || 'Medium',
    targetBeneficiaries: row.target_beneficiaries || '',
    city: row.city || '',
    state: row.state || '',
    location: row.location || '',
    supportMethods: Array.isArray(row.support_methods) ? row.support_methods : ['PRODUCT', 'QUANTITY'],
    deadline: row.deadline,
    supportingImages: Array.isArray(row.supporting_images) ? row.supporting_images : [],
    supportingDocuments: Array.isArray(row.supporting_documents) ? row.supporting_documents : [],
    contactInfo: row.contact_info || {},
    additionalRequirements: row.additional_requirements || '',
    coverUrl: row.cover_url || (Array.isArray(row.supporting_images) && row.supporting_images[0]) || null,
    status: row.status,
    approvalStatus: row.approval_status,
    isPublished: Boolean(row.is_published),
    adminFeedback: row.admin_feedback || null,
    rejectionReason: row.rejection_reason || null,
    assignedReviewerId: row.assigned_reviewer_id || null,
    assignedReviewerName: row.reviewer_name || null,
    progressPercent,
    contributorsCount: Number(row.contributors_count || 0),
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    approvedAt: row.approved_at,
    publishedAt: row.published_at,
    completedAt: row.completed_at,
    fulfilledAt: row.fulfilled_at,
    archivedAt: row.archived_at,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeContributionRow(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    needId: row.need_id,
    needTitle: row.need_title || null,
    needType: row.need_type || null,
    needStatus: row.need_status || null,
    orgId: row.org_id || null,
    orgName: row.org_name || null,
    contributorUserId: row.contributor_user_id,
    contributorName: row.contributor_name || row.user_full_name || 'Supporter',
    contributorEmail: row.contributor_email || row.user_email || null,
    contributorPhone: row.contributor_phone || null,
    supportMethod: row.support_method,
    quantityContributed: Number(row.quantity_contributed || 0),
    financialAmount: Number(row.financial_amount || 0),
    itemDetails: row.item_details || {},
    notes: row.notes || '',
    availabilityDate: row.availability_date,
    status: row.status,
    verifiedBy: row.verified_by,
    verifiedAt: row.verified_at,
    orgNotes: row.org_notes || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function recordStatusHistory(params: {
  needId: string;
  previousStatus: string | null;
  newStatus: string;
  action: string;
  actorId?: string | null;
  actorRole?: string;
  comment?: string | null;
  metadata?: Record<string, any>;
}) {
  const actorUuid = params.actorId && UUID_REGEX.test(params.actorId) ? params.actorId : null;
  try {
    await query(
      `INSERT INTO need_status_history (
        need_id, previous_status, new_status, action, actor_id, actor_role, comment, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        params.needId,
        params.previousStatus,
        params.newStatus,
        params.action,
        actorUuid,
        params.actorRole || 'system',
        params.comment || null,
        JSON.stringify(params.metadata || {}),
      ]
    );
  } catch (err: any) {
    logger.warn('[NeedService] status history insert notice', { error: err.message });
  }

  await CategoryService.recordApprovalLog({
    entityType: 'need',
    entityId: params.needId,
    action: params.action,
    previousStatus: params.previousStatus,
    newStatus: params.newStatus,
    actorId: params.actorId,
    remarks: params.comment,
    metadata: params.metadata,
  });
}

async function notifyAdminsAboutNeed(params: {
  needId: string;
  title: string;
  orgName: string;
  actorId: string;
  isResubmit: boolean;
}) {
  try {
    const admins = await query(`SELECT id FROM users WHERE role = 'admin'`);
    const notifType = params.isResubmit ? 'need_resubmitted' : 'need_submitted';
    const notifTitle = params.isResubmit ? 'Need Resubmitted After Corrections' : 'New Need Submitted for Review';
    const notifBody = `${params.orgName} ${params.isResubmit ? 'resubmitted' : 'submitted'} "${params.title}".`;

    for (const a of admins.rows) {
      // Avoid duplicate notification for same need+type in last 2 minutes
      const dup = await query(
        `SELECT 1 FROM notifications
         WHERE user_id = $1 AND type = $2 AND data->>'needId' = $3
           AND created_at > NOW() - INTERVAL '2 minutes'
         LIMIT 1`,
        [a.id, notifType, params.needId]
      ).catch(() => ({ rows: [] }));
      if (dup.rows.length === 0) {
        await NotificationService.createNotification(
          a.id,
          UUID_REGEX.test(params.actorId) ? params.actorId : null,
          notifType,
          notifTitle,
          notifBody,
          { needId: params.needId, status: 'PENDING_APPROVAL' }
        );
      }
    }
  } catch (err: any) {
    logger.warn('[NeedService] notifyAdminsAboutNeed warning', { error: err.message });
  }
}

export class NeedService {
  static async resolveOrgIdForUser(userId: string, preferredOrgId?: string | null): Promise<string | null> {
    if (preferredOrgId && UUID_REGEX.test(preferredOrgId)) {
      const owns = await query(
        `SELECT id FROM organizations
         WHERE id = $1
           AND (owner_id = $2 OR EXISTS (SELECT 1 FROM org_team_members m WHERE m.org_id = id AND m.user_id = $2))
         LIMIT 1`,
        [preferredOrgId, userId]
      );
      if (owns.rows.length > 0) return owns.rows[0].id;
    }

    const res = await query(
      `SELECT id FROM organizations
       WHERE owner_id = $1
          OR EXISTS (SELECT 1 FROM org_team_members m WHERE m.org_id = organizations.id AND m.user_id = $1)
       ORDER BY (owner_id = $1) DESC, created_at DESC
       LIMIT 1`,
      [userId]
    );
    return res.rows[0]?.id || null;
  }

  private static async resolveCategory(categoryId?: string, needType?: string): Promise<{ id: string | null; name: string }> {
    if (categoryId && UUID_REGEX.test(categoryId)) {
      const res = await query(`SELECT id, name, is_active FROM need_categories WHERE id = $1 LIMIT 1`, [categoryId]);
      if (res.rows.length === 0) {
        throw Object.assign(new Error('Selected need category not found'), { statusCode: 400 });
      }
      if (!res.rows[0].is_active) {
        throw Object.assign(new Error('Selected need category is disabled'), { statusCode: 400 });
      }
      return { id: res.rows[0].id, name: res.rows[0].name };
    }
    if (needType) {
      const res = await query(
        `SELECT id, name FROM need_categories WHERE LOWER(name) = LOWER($1) OR UPPER(code) = UPPER($1) LIMIT 1`,
        [needType.trim()]
      );
      if (res.rows.length > 0) {
        return { id: res.rows[0].id, name: res.rows[0].name };
      }
      return { id: null, name: needType.trim() };
    }
    return { id: null, name: 'Other Needs' };
  }

  private static async syncAttachments(needId: string, userId: string, images: any[], docs: any[]) {
    try {
      await query(`DELETE FROM need_attachments WHERE need_id = $1`, [needId]);
      for (const img of images) {
        const url = typeof img === 'string' ? img : img?.url;
        if (!url) continue;
        await query(
          `INSERT INTO need_attachments (need_id, attachment_type, file_name, file_url, mime_type, file_size_bytes, uploaded_by)
           VALUES ($1, 'IMAGE', $2, $3, $4, $5, $6)`,
          [
            needId,
            (typeof img === 'object' ? img?.name : null) || 'image',
            url,
            typeof img === 'object' ? img?.mimeType || 'image/jpeg' : 'image/jpeg',
            typeof img === 'object' ? Number(img?.size || 0) : null,
            UUID_REGEX.test(userId) ? userId : null,
          ]
        );
      }
      for (const doc of docs) {
        const url = typeof doc === 'string' ? doc : doc?.url;
        if (!url) continue;
        await query(
          `INSERT INTO need_attachments (need_id, attachment_type, file_name, file_url, mime_type, file_size_bytes, uploaded_by)
           VALUES ($1, 'DOCUMENT', $2, $3, $4, $5, $6)`,
          [
            needId,
            (typeof doc === 'object' ? doc?.name : null) || 'document.pdf',
            url,
            typeof doc === 'object' ? doc?.mimeType || 'application/pdf' : 'application/pdf',
            typeof doc === 'object' ? Number(doc?.size || 0) : null,
            UUID_REGEX.test(userId) ? userId : null,
          ]
        );
      }
    } catch (err: any) {
      logger.warn('[NeedService.syncAttachments] Notice', { error: err.message });
    }
  }

  // ─── PUBLIC / USER APP ───────────────────────────────────────────────────────
  static async listPublicNeeds(filters: {
    search?: string;
    categoryId?: string;
    needType?: string;
    urgencyLevel?: string;
    city?: string;
    orgId?: string;
    supportMethod?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(50, Math.max(1, Number(filters.limit || 20)));
    const offset = (page - 1) * limit;

    // Strictly display ONLY approved-org, admin-approved, published, non-archived, open needs
    const conditions: string[] = [
      `o.is_verified = TRUE`,
      `n.approval_status = 'APPROVED'`,
      `n.is_published = TRUE`,
      `n.status IN ('PUBLISHED', 'PARTIALLY_FULFILLED')`,
      `n.archived_at IS NULL`,
    ];
    const params: any[] = [];

    if (filters.search) {
      params.push(`%${filters.search.trim()}%`);
      conditions.push(
        `(n.title ILIKE $${params.length} OR n.short_description ILIKE $${params.length} OR n.description ILIKE $${params.length} OR o.name ILIKE $${params.length})`
      );
    }
    if (filters.categoryId && UUID_REGEX.test(filters.categoryId)) {
      params.push(filters.categoryId);
      conditions.push(`n.category_id = $${params.length}`);
    }
    if (filters.needType) {
      params.push(filters.needType.trim());
      conditions.push(`(LOWER(n.need_type) = LOWER($${params.length}) OR LOWER(nc.name) = LOWER($${params.length}))`);
    }
    if (filters.urgencyLevel) {
      params.push(filters.urgencyLevel.trim());
      conditions.push(`LOWER(n.urgency_level) = LOWER($${params.length})`);
    }
    if (filters.city) {
      params.push(`%${filters.city.trim()}%`);
      conditions.push(`(n.city ILIKE $${params.length} OR n.state ILIKE $${params.length} OR n.location ILIKE $${params.length})`);
    }
    if (filters.orgId && UUID_REGEX.test(filters.orgId)) {
      params.push(filters.orgId);
      conditions.push(`n.org_id = $${params.length}`);
    }
    if (filters.supportMethod) {
      params.push(JSON.stringify([filters.supportMethod.toUpperCase().trim()]));
      conditions.push(`n.support_methods @> $${params.length}::jsonb`);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const countRes = await query(
      `SELECT COUNT(*)::int AS total
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       LEFT JOIN need_categories nc ON nc.id = n.category_id
       ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.total || 0);

    let orderSql = `CASE n.urgency_level WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC, n.published_at DESC NULLS LAST`;
    if (filters.sort === 'latest') {
      orderSql = `n.published_at DESC NULLS LAST, n.created_at DESC`;
    } else if (filters.sort === 'recommended') {
      orderSql = `(n.quantity_needed - n.quantity_fulfilled) DESC, n.published_at DESC NULLS LAST`;
    }

    const dataParams = [...params, limit, offset];
    const res = await query(
      `SELECT n.*,
              nc.name AS category_name,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              o.user_subcategory_code AS org_subcategory_code,
              (SELECT COUNT(*)::int FROM need_contributions c WHERE c.need_id = n.id AND c.status NOT IN ('CANCELLED', 'REJECTED')) AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       LEFT JOIN need_categories nc ON nc.id = n.category_id
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    return {
      items: res.rows.map(normalizeNeedRow),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
      },
    };
  }

  static async getNeedDetails(id: string, requester?: { userId?: string; isAdmin?: boolean; orgId?: string | null }) {
    if (!UUID_REGEX.test(id)) {
      throw Object.assign(new Error('Invalid need ID'), { statusCode: 400 });
    }

    const res = await query(
      `SELECT n.*,
              nc.name AS category_name,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              o.user_subcategory_code AS org_subcategory_code,
              o.contact_email AS org_email,
              o.contact_phone AS org_phone,
              o.city AS org_city,
              o.state AS org_state,
              rev.full_name AS reviewer_name,
              (SELECT COUNT(*)::int FROM need_contributions c WHERE c.need_id = n.id AND c.status NOT IN ('CANCELLED', 'REJECTED')) AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       LEFT JOIN need_categories nc ON nc.id = n.category_id
       LEFT JOIN users rev ON rev.id = COALESCE(n.assigned_reviewer_id, n.reviewed_by)
       WHERE n.id = $1 LIMIT 1`,
      [id]
    );

    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    }

    const row = res.rows[0];
    const isOwner = requester?.orgId && row.org_id === requester.orgId;
    const isAdmin = Boolean(requester?.isAdmin);

    if (
      !isAdmin &&
      !isOwner &&
      (!row.org_verified ||
        row.approval_status !== 'APPROVED' ||
        !row.is_published ||
        !['PUBLISHED', 'PARTIALLY_FULFILLED'].includes(row.status) ||
        row.archived_at !== null)
    ) {
      throw Object.assign(new Error('This need is not currently published'), { statusCode: 403 });
    }

    const need = normalizeNeedRow(row);
    const attachmentsRes = await query(
      `SELECT id, attachment_type, file_name, file_url, mime_type, file_size_bytes, created_at
       FROM need_attachments WHERE need_id = $1 ORDER BY created_at ASC`,
      [id]
    ).catch(() => ({ rows: [] }));

    const logsRes = isAdmin || isOwner
      ? await query(
          `SELECT h.*, u.full_name AS actor_name
           FROM need_status_history h
           LEFT JOIN users u ON u.id = h.actor_id
           WHERE h.need_id = $1
           ORDER BY h.created_at DESC`,
          [id]
        ).catch(() => ({ rows: [] }))
      : { rows: [] };

    return {
      ...need,
      attachments: attachmentsRes.rows,
      organization: {
        id: row.org_id,
        name: row.org_name,
        logoUrl: row.org_logo,
        isVerified: Boolean(row.org_verified),
        categoryCode: row.org_subcategory_code || row.org_category_code,
        email: row.org_email,
        phone: row.org_phone,
        city: row.org_city,
        state: row.org_state,
      },
      history: logsRes.rows,
    };
  }

  // ─── ORGANIZATION OPERATIONS ─────────────────────────────────────────────────
  static async listOrgNeeds(orgId: string, filters?: { status?: string; categoryId?: string; priority?: string; search?: string }) {
    const conditions: string[] = [`n.org_id = $1`];
    const params: any[] = [orgId];

    if (filters?.status && filters.status !== 'ALL') {
      params.push(filters.status.toUpperCase());
      conditions.push(`n.status = $${params.length}`);
    }
    if (filters?.categoryId && UUID_REGEX.test(filters.categoryId)) {
      params.push(filters.categoryId);
      conditions.push(`n.category_id = $${params.length}`);
    }
    if (filters?.priority && filters.priority !== 'ALL') {
      params.push(filters.priority);
      conditions.push(`LOWER(n.urgency_level) = LOWER($${params.length})`);
    }
    if (filters?.search) {
      params.push(`%${filters.search.trim()}%`);
      conditions.push(`(n.title ILIKE $${params.length} OR n.description ILIKE $${params.length})`);
    }

    const res = await query(
      `SELECT n.*,
              nc.name AS category_name,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              o.user_subcategory_code AS org_subcategory_code,
              (SELECT COUNT(*)::int FROM need_contributions c WHERE c.need_id = n.id AND c.status NOT IN ('CANCELLED', 'REJECTED')) AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       LEFT JOIN need_categories nc ON nc.id = n.category_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY n.created_at DESC`,
      params
    );

    return res.rows.map(normalizeNeedRow);
  }

  static async createOrgNeed(orgId: string, userId: string, data: any) {
    if (!data.title?.trim() || !data.description?.trim()) {
      throw Object.assign(new Error('Title and detailed description are required'), { statusCode: 400 });
    }

    const resolvedCat = await this.resolveCategory(data.categoryId, data.needType);
    const quantityNeeded = Math.max(1, Number(data.quantityNeeded ?? 1));
    const submitImmediately = Boolean(data.submitForApproval);
    // Organizations can NEVER create directly as APPROVED or PUBLISHED
    const initialStatus = submitImmediately ? 'PENDING_APPROVAL' : 'DRAFT';
    const images = Array.isArray(data.supportingImages) ? data.supportingImages : [];
    const docs = Array.isArray(data.supportingDocuments) ? data.supportingDocuments : [];

    const res = await query(
      `INSERT INTO needs (
        org_id, created_by, category_id, title, short_description, description, need_type,
        required_items, beneficiaries_count, quantity_needed, unit, estimated_amount, currency,
        urgency_level, target_beneficiaries, city, state, location, support_methods, deadline,
        supporting_images, supporting_documents, contact_info, additional_requirements, cover_url,
        status, approval_status, is_published, submitted_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8::jsonb, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18, $19::jsonb, $20,
        $21::jsonb, $22::jsonb, $23::jsonb, $24, $25,
        $26, $26, FALSE, $27
      ) RETURNING *`,
      [
        orgId,
        userId,
        resolvedCat.id,
        data.title.trim(),
        (data.shortDescription || data.description.trim().slice(0, 180)).trim(),
        data.description.trim(),
        resolvedCat.name,
        JSON.stringify(Array.isArray(data.requiredItems) ? data.requiredItems : []),
        data.beneficiariesCount !== undefined && data.beneficiariesCount !== '' ? Number(data.beneficiariesCount) : null,
        quantityNeeded,
        data.unit || 'units',
        data.estimatedAmount !== undefined && data.estimatedAmount !== '' ? Number(data.estimatedAmount) : null,
        data.currency || 'INR',
        data.urgencyLevel || data.priority || 'Medium',
        data.targetBeneficiaries || '',
        data.city || '',
        data.state || '',
        data.location || [data.city, data.state].filter(Boolean).join(', '),
        JSON.stringify(
          Array.isArray(data.supportMethods) && data.supportMethods.length > 0
            ? data.supportMethods
            : ['PRODUCT', 'QUANTITY', 'VOLUNTEER', 'INTEREST']
        ),
        data.deadline ? new Date(data.deadline) : null,
        JSON.stringify(images.map((i: any) => (typeof i === 'string' ? i : i?.url)).filter(Boolean)),
        JSON.stringify(docs.map((d: any) => (typeof d === 'string' ? d : d?.url)).filter(Boolean)),
        JSON.stringify(data.contactInfo || {}),
        data.additionalRequirements || '',
        data.coverUrl || (typeof images[0] === 'string' ? images[0] : images[0]?.url) || null,
        initialStatus,
        submitImmediately ? new Date() : null,
      ]
    );

    const created = res.rows[0];
    await this.syncAttachments(created.id, userId, images, docs);

    await recordStatusHistory({
      needId: created.id,
      previousStatus: null,
      newStatus: initialStatus,
      action: submitImmediately ? 'create_and_submit' : 'create_draft',
      actorId: userId,
      actorRole: 'organization',
      comment: submitImmediately ? 'Created and submitted for Admin review' : 'Saved as Draft',
    });

    if (submitImmediately) {
      const orgRes = await query(`SELECT name FROM organizations WHERE id = $1`, [orgId]);
      const orgName = orgRes.rows[0]?.name || 'Organization';
      await notifyAdminsAboutNeed({
        needId: created.id,
        title: created.title,
        orgName,
        actorId: userId,
        isResubmit: false,
      });
      NotificationService.createNotification(
        userId,
        null,
        'need_submitted',
        'Need Submitted for Review',
        `Your need "${created.title}" has been submitted for Admin approval.`,
        { needId: created.id, status: 'PENDING_APPROVAL' }
      ).catch(() => {});
    }

    return await this.getNeedDetails(created.id, { orgId });
  }

  static async updateOrgNeed(orgId: string, needId: string, userId: string, data: any) {
    const existingRes = await query(`SELECT * FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (existingRes.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    const existing = existingRes.rows[0];

    // Prevent arbitrary status tampering and block editing live/completed/archived needs
    if (!['DRAFT', 'REJECTED', 'CHANGES_REQUESTED'].includes(existing.status)) {
      throw Object.assign(
        new Error(`Need in "${existing.status}" status cannot be edited directly. Only Draft, Rejected, or Changes Requested needs are editable.`),
        { statusCode: 400 }
      );
    }

    const resolvedCat =
      data.categoryId || data.needType
        ? await this.resolveCategory(data.categoryId, data.needType)
        : { id: existing.category_id, name: existing.need_type };

    const nextQty =
      data.quantityNeeded !== undefined
        ? Math.max(Number(existing.quantity_fulfilled || 0), Math.max(1, Number(data.quantityNeeded)))
        : existing.quantity_needed;

    const images = Array.isArray(data.supportingImages) ? data.supportingImages : existing.supporting_images;
    const docs = Array.isArray(data.supportingDocuments) ? data.supportingDocuments : existing.supporting_documents;

    await query(
      `UPDATE needs
       SET category_id = $1,
           need_type = $2,
           title = COALESCE($3, title),
           short_description = COALESCE($4, short_description),
           description = COALESCE($5, description),
           required_items = COALESCE($6::jsonb, required_items),
           beneficiaries_count = COALESCE($7, beneficiaries_count),
           quantity_needed = $8,
           unit = COALESCE($9, unit),
           estimated_amount = $10,
           currency = COALESCE($11, currency),
           urgency_level = COALESCE($12, urgency_level),
           target_beneficiaries = COALESCE($13, target_beneficiaries),
           city = COALESCE($14, city),
           state = COALESCE($15, state),
           location = COALESCE($16, location),
           support_methods = COALESCE($17::jsonb, support_methods),
           deadline = $18,
           supporting_images = $19::jsonb,
           supporting_documents = $20::jsonb,
           contact_info = COALESCE($21::jsonb, contact_info),
           additional_requirements = COALESCE($22, additional_requirements),
           cover_url = COALESCE($23, cover_url),
           updated_at = NOW()
       WHERE id = $24`,
      [
        resolvedCat.id,
        resolvedCat.name,
        data.title?.trim() ?? null,
        data.shortDescription?.trim() ?? null,
        data.description?.trim() ?? null,
        data.requiredItems ? JSON.stringify(data.requiredItems) : null,
        data.beneficiariesCount !== undefined && data.beneficiariesCount !== '' ? Number(data.beneficiariesCount) : null,
        nextQty,
        data.unit ?? null,
        data.estimatedAmount !== undefined ? (data.estimatedAmount === '' || data.estimatedAmount === null ? null : Number(data.estimatedAmount)) : existing.estimated_amount,
        data.currency ?? null,
        data.urgencyLevel ?? data.priority ?? null,
        data.targetBeneficiaries ?? null,
        data.city ?? null,
        data.state ?? null,
        data.location ?? null,
        data.supportMethods ? JSON.stringify(data.supportMethods) : null,
        data.deadline !== undefined ? (data.deadline ? new Date(data.deadline) : null) : existing.deadline,
        JSON.stringify(Array.isArray(images) ? images.map((i: any) => (typeof i === 'string' ? i : i?.url)).filter(Boolean) : []),
        JSON.stringify(Array.isArray(docs) ? docs.map((d: any) => (typeof d === 'string' ? d : d?.url)).filter(Boolean) : []),
        data.contactInfo ? JSON.stringify(data.contactInfo) : null,
        data.additionalRequirements ?? null,
        data.coverUrl ?? null,
        needId,
      ]
    );

    if (Array.isArray(data.supportingImages) || Array.isArray(data.supportingDocuments)) {
      await this.syncAttachments(needId, userId, images, docs);
    }

    await recordStatusHistory({
      needId,
      previousStatus: existing.status,
      newStatus: existing.status,
      action: 'update',
      actorId: userId,
      actorRole: 'organization',
      comment: 'Organization updated need details',
    });

    return await this.getNeedDetails(needId, { orgId });
  }

  static async deleteOrgDraftNeed(orgId: string, needId: string) {
    const res = await query(`SELECT status FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    if (res.rows[0].status !== 'DRAFT') {
      throw Object.assign(new Error('Only Draft needs can be deleted'), { statusCode: 400 });
    }
    await query(`DELETE FROM needs WHERE id = $1 AND org_id = $2`, [needId, orgId]);
    return { deleted: true, id: needId };
  }

  static async submitNeedForApproval(orgId: string, needId: string, userId: string, isResubmit = false) {
    const res = await query(
      `SELECT n.*, o.name AS org_name FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 AND n.org_id = $2 LIMIT 1`,
      [needId, orgId]
    );
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    const existing = res.rows[0];
    assertTransitionAllowed(existing.status, 'PENDING_APPROVAL');

    await query(
      `UPDATE needs
       SET status = 'PENDING_APPROVAL',
           approval_status = 'PENDING_APPROVAL',
           is_published = FALSE,
           submitted_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [needId]
    );

    const wasCorrection = isResubmit || ['REJECTED', 'CHANGES_REQUESTED'].includes(existing.status);
    await recordStatusHistory({
      needId,
      previousStatus: existing.status,
      newStatus: 'PENDING_APPROVAL',
      action: wasCorrection ? 'resubmit' : 'submit',
      actorId: userId,
      actorRole: 'organization',
      comment: wasCorrection ? 'Organization resubmitted need after review feedback' : 'Organization submitted need for Admin approval',
    });

    await notifyAdminsAboutNeed({
      needId,
      title: existing.title,
      orgName: existing.org_name,
      actorId: userId,
      isResubmit: wasCorrection,
    });

    NotificationService.createNotification(
      userId,
      null,
      'need_submitted',
      wasCorrection ? 'Need Resubmitted for Review' : 'Need Submitted Successfully',
      `Your need "${existing.title}" is now pending Admin verification.`,
      { needId, status: 'PENDING_APPROVAL' }
    ).catch(() => {});

    return await this.getNeedDetails(needId, { orgId });
  }

  static async completeOrgNeed(orgId: string, needId: string, userId: string, remarks?: string) {
    const res = await query(`SELECT * FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    const existing = res.rows[0];
    assertTransitionAllowed(existing.status, 'COMPLETED');

    await query(
      `UPDATE needs
       SET status = 'COMPLETED',
           is_published = FALSE,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [needId]
    );

    await recordStatusHistory({
      needId,
      previousStatus: existing.status,
      newStatus: 'COMPLETED',
      action: 'complete',
      actorId: userId,
      actorRole: 'organization',
      comment: remarks || 'Organization marked need as completed',
    });

    return await this.getNeedDetails(needId, { orgId });
  }

  static async listNeedContributions(orgId: string, needId: string) {
    const needRes = await query(`SELECT id FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (needRes.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }

    const res = await query(
      `SELECT nc.*, u.full_name AS user_full_name, u.email AS user_email
       FROM need_contributions nc
       JOIN users u ON u.id = nc.contributor_user_id
       WHERE nc.need_id = $1
       ORDER BY nc.created_at DESC`,
      [needId]
    );

    return res.rows.map(normalizeContributionRow);
  }

  static async verifyContribution(
    orgId: string,
    needId: string,
    contributionId: string,
    verifierUserId: string,
    payload: { status: 'VERIFIED' | 'FULFILLED' | 'REJECTED'; orgNotes?: string }
  ) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const needRes = await client.query(`SELECT * FROM needs WHERE id = $1 AND org_id = $2 FOR UPDATE`, [needId, orgId]);
      if (needRes.rows.length === 0) throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
      const need = needRes.rows[0];

      const contribRes = await client.query(`SELECT * FROM need_contributions WHERE id = $1 AND need_id = $2 FOR UPDATE`, [contributionId, needId]);
      if (contribRes.rows.length === 0) throw Object.assign(new Error('Contribution record not found'), { statusCode: 404 });
      const contrib = contribRes.rows[0];

      const nextStatus = payload.status;
      if (!['VERIFIED', 'FULFILLED', 'REJECTED'].includes(nextStatus)) {
        throw Object.assign(new Error('Invalid verification status'), { statusCode: 400 });
      }

      const wasCounted = ['CONFIRMED', 'VERIFIED', 'FULFILLED'].includes(contrib.status);
      const willBeCounted = ['VERIFIED', 'FULFILLED'].includes(nextStatus);

      await client.query(
        `UPDATE need_contributions
         SET status = $1, verified_by = $2, verified_at = NOW(), org_notes = COALESCE($3, org_notes), updated_at = NOW()
         WHERE id = $4`,
        [nextStatus, UUID_REGEX.test(verifierUserId) ? verifierUserId : null, payload.orgNotes ?? null, contributionId]
      );

      if (wasCounted && !willBeCounted) {
        const updatedQty = Math.max(0, Number(need.quantity_fulfilled || 0) - Number(contrib.quantity_contributed || 0));
        const updatedAmt = Math.max(0, Number(need.amount_raised || 0) - Number(contrib.financial_amount || 0));
        const nextNeedStatus =
          updatedQty >= Number(need.quantity_needed)
            ? 'FULFILLED'
            : updatedQty > 0 || updatedAmt > 0
              ? 'PARTIALLY_FULFILLED'
              : need.is_published
                ? 'PUBLISHED'
                : need.status;

        await client.query(
          `UPDATE needs
           SET quantity_fulfilled = $1, amount_raised = $2, status = $3,
               fulfilled_at = CASE WHEN $5 THEN COALESCE(fulfilled_at, NOW()) ELSE NULL END,
               updated_at = NOW()
           WHERE id = $4`,
          [updatedQty, updatedAmt, nextNeedStatus, needId, nextNeedStatus === 'FULFILLED']
        );
      }

      await client.query('COMMIT');

      NotificationService.createNotification(
        contrib.contributor_user_id,
        UUID_REGEX.test(verifierUserId) ? verifierUserId : null,
        'need_contribution_update',
        `Need Support ${nextStatus === 'REJECTED' ? 'Declined' : 'Verified'}`,
        `Your response for "${need.title}" was marked as ${nextStatus}.`,
        { needId, contributionId, status: nextStatus }
      ).catch(() => {});

      const updated = await query(
        `SELECT nc.*, u.full_name AS user_full_name, u.email AS user_email
         FROM need_contributions nc JOIN users u ON u.id = nc.contributor_user_id
         WHERE nc.id = $1`,
        [contributionId]
      );
      return normalizeContributionRow(updated.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // ─── USER RESPONSE / SUPPORT (FLUTTER APP) ───────────────────────────────────
  static async supportNeed(
    needId: string,
    userId: string,
    payload: {
      supportMethod: string;
      quantityContributed?: number;
      financialAmount?: number;
      itemDetails?: Record<string, any>;
      notes?: string;
      availabilityDate?: string;
      contributorName?: string;
      contributorEmail?: string;
      contributorPhone?: string;
    }
  ) {
    if (!UUID_REGEX.test(needId)) {
      throw Object.assign(new Error('Invalid need ID'), { statusCode: 400 });
    }

    const supportMethod = (payload.supportMethod || 'INTEREST').toUpperCase().trim();
    if (!SUPPORT_METHODS.includes(supportMethod as any)) {
      throw Object.assign(new Error('Unsupported response method'), { statusCode: 400 });
    }

    const quantityContributed = Math.max(0, Math.floor(Number(payload.quantityContributed || 0)));
    const financialAmount = Math.max(0, Number(payload.financialAmount || 0));

    if (['PRODUCT', 'QUANTITY'].includes(supportMethod) && quantityContributed < 1) {
      throw Object.assign(new Error('Please specify a valid quantity (>= 1)'), { statusCode: 400 });
    }
    if (supportMethod === 'FINANCIAL' && financialAmount <= 0) {
      throw Object.assign(new Error('Financial contribution amount must be greater than zero'), { statusCode: 400 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      const needRes = await client.query(
        `SELECT n.*, o.owner_id AS org_owner_id, o.name AS org_name
         FROM needs n
         JOIN organizations o ON o.id = n.org_id
         WHERE n.id = $1 FOR UPDATE`,
        [needId]
      );
      if (needRes.rows.length === 0) {
        throw Object.assign(new Error('Need not found'), { statusCode: 404 });
      }
      const need = needRes.rows[0];

      if (!need.is_published || !['PUBLISHED', 'PARTIALLY_FULFILLED'].includes(need.status)) {
        throw Object.assign(new Error('This need is no longer accepting responses'), { statusCode: 409 });
      }

      if (need.deadline && new Date(need.deadline).getTime() < Date.now()) {
        throw Object.assign(new Error('This need deadline has passed'), { statusCode: 409 });
      }

      const dupRes = await client.query(
        `SELECT id FROM need_contributions
         WHERE need_id = $1 AND contributor_user_id = $2 AND support_method = $3
           AND quantity_contributed = $4 AND financial_amount = $5
           AND status IN ('CONFIRMED', 'VERIFIED')
           AND created_at > NOW() - INTERVAL '5 minutes'
         LIMIT 1`,
        [needId, userId, supportMethod, quantityContributed, financialAmount]
      );
      if (dupRes.rows.length > 0) {
        throw Object.assign(
          new Error('Duplicate response detected. Your earlier commitment is already recorded.'),
          { statusCode: 409 }
        );
      }

      const qtyNeeded = Number(need.quantity_needed || 0);
      const qtyFulfilled = Number(need.quantity_fulfilled || 0);
      const remainingQty = Math.max(0, qtyNeeded - qtyFulfilled);

      if (quantityContributed > 0 && quantityContributed > remainingQty) {
        throw Object.assign(
          new Error(`Only ${remainingQty} ${need.unit || 'units'} remaining to fulfill this need`),
          { statusCode: 409 }
        );
      }

      const estAmount = need.estimated_amount !== null ? Number(need.estimated_amount) : null;
      const amtRaised = Number(need.amount_raised || 0);
      if (financialAmount > 0 && estAmount !== null && estAmount > 0 && amtRaised + financialAmount > estAmount * 1.0001) {
        const remainingAmount = Math.max(0, estAmount - amtRaised);
        throw Object.assign(
          new Error(`Contribution exceeds remaining target amount (${remainingAmount.toFixed(2)} ${need.currency})`),
          { statusCode: 409 }
        );
      }

      const userInfoRes = await client.query(`SELECT full_name, email, phone FROM users WHERE id = $1 LIMIT 1`, [userId]);
      const u = userInfoRes.rows[0] || {};

      const contribInsert = await client.query(
        `INSERT INTO need_contributions (
          need_id, contributor_user_id, contributor_name, contributor_email, contributor_phone,
          support_method, quantity_contributed, financial_amount, item_details,
          notes, availability_date, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, 'CONFIRMED')
        RETURNING *`,
        [
          needId,
          userId,
          payload.contributorName || u.full_name || 'KnotNex Member',
          payload.contributorEmail || u.email || null,
          payload.contributorPhone || u.phone || null,
          supportMethod,
          quantityContributed,
          financialAmount,
          JSON.stringify(payload.itemDetails || {}),
          payload.notes || '',
          payload.availabilityDate ? new Date(payload.availabilityDate) : null,
        ]
      );

      const newQtyFulfilled = qtyFulfilled + quantityContributed;
      const newAmtRaised = amtRaised + financialAmount;

      const isQtyComplete = qtyNeeded > 0 && newQtyFulfilled >= qtyNeeded;
      const isFinComplete = estAmount !== null && estAmount > 0 && newAmtRaised >= estAmount && qtyNeeded <= 1 && newQtyFulfilled === 0;
      const nextNeedStatus = isQtyComplete || isFinComplete
        ? 'FULFILLED'
        : newQtyFulfilled > 0 || newAmtRaised > 0
          ? 'PARTIALLY_FULFILLED'
          : 'PUBLISHED';

      const updatedNeedRes = await client.query(
        `UPDATE needs
         SET quantity_fulfilled = $1,
             amount_raised = $2,
             status = $3,
             fulfilled_at = CASE WHEN $5 THEN NOW() ELSE fulfilled_at END,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [newQtyFulfilled, newAmtRaised, nextNeedStatus, needId, nextNeedStatus === 'FULFILLED']
      );

      await client.query('COMMIT');

      const contribution = normalizeContributionRow(contribInsert.rows[0]);
      const updatedNeed = normalizeNeedRow({ ...updatedNeedRes.rows[0], org_name: need.org_name });

      if (need.org_owner_id) {
        NotificationService.createNotification(
          need.org_owner_id,
          userId,
          'need_supported',
          'New Support Response Received!',
          `${payload.contributorName || u.full_name || 'A supporter'} responded (${supportMethod.toLowerCase()}) to "${need.title}".`,
          { needId, contributionId: contribution?.id }
        ).catch(() => {});
      }

      NotificationService.createNotification(
        userId,
        null,
        'need_support_confirmed',
        'Response Confirmed',
        `Your response for "${need.title}" (${need.org_name}) has been shared with the organization.`,
        { needId, contributionId: contribution?.id }
      ).catch(() => {});

      return { contribution, need: updatedNeed };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async listUserSupportedNeeds(userId: string) {
    const res = await query(
      `SELECT nc.*,
              n.title AS need_title,
              n.need_type AS need_type,
              n.status AS need_status,
              n.org_id,
              o.name AS org_name
       FROM need_contributions nc
       JOIN needs n ON n.id = nc.need_id
       JOIN organizations o ON o.id = n.org_id
       WHERE nc.contributor_user_id = $1
       ORDER BY nc.created_at DESC`,
      [userId]
    );
    return res.rows.map(normalizeContributionRow);
  }

  // ─── ADMIN WORKFLOWS ─────────────────────────────────────────────────────────
  static async listAdminNeeds(filters?: {
    status?: string;
    categoryId?: string;
    priority?: string;
    search?: string;
    sortBy?: string;
    sortDir?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(filters?.page || 1));
    const limit = Math.min(100, Math.max(1, Number(filters?.limit || 25)));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: any[] = [];

    if (filters?.status && filters.status !== 'ALL') {
      params.push(filters.status.toUpperCase());
      conditions.push(`n.status = $${params.length}`);
    }
    if (filters?.categoryId && UUID_REGEX.test(filters.categoryId)) {
      params.push(filters.categoryId);
      conditions.push(`n.category_id = $${params.length}`);
    }
    if (filters?.priority && filters.priority !== 'ALL') {
      params.push(filters.priority);
      conditions.push(`LOWER(n.urgency_level) = LOWER($${params.length})`);
    }
    if (filters?.search) {
      params.push(`%${filters.search.trim()}%`);
      conditions.push(`(n.title ILIKE $${params.length} OR o.name ILIKE $${params.length} OR n.need_type ILIKE $${params.length})`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sortDir = filters?.sortDir?.toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const orderSql =
      filters?.sortBy === 'priority'
        ? `CASE n.urgency_level WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ${sortDir}, n.created_at DESC`
        : filters?.sortBy === 'submittedAt'
          ? `n.submitted_at ${sortDir} NULLS LAST`
          : `CASE WHEN n.status = 'PENDING_APPROVAL' THEN 0 ELSE 1 END ASC, n.created_at ${sortDir}`;

    const totalRes = await query(
      `SELECT COUNT(*)::int AS total FROM needs n JOIN organizations o ON o.id = n.org_id ${whereSql}`,
      params
    );
    const total = Number(totalRes.rows[0]?.total || 0);

    const dataParams = [...params, limit, offset];
    const res = await query(
      `SELECT n.*,
              nc.name AS category_name,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              o.user_subcategory_code AS org_subcategory_code,
              rev.full_name AS reviewer_name,
              (SELECT COUNT(*)::int FROM need_contributions c WHERE c.need_id = n.id AND c.status NOT IN ('CANCELLED', 'REJECTED')) AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       LEFT JOIN need_categories nc ON nc.id = n.category_id
       LEFT JOIN users rev ON rev.id = COALESCE(n.assigned_reviewer_id, n.reviewed_by)
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    const statusCountsRes = await query(`SELECT status, COUNT(*)::int AS count FROM needs GROUP BY status`);
    const counts: Record<string, number> = {};
    let totalAll = 0;
    for (const r of statusCountsRes.rows) {
      counts[r.status] = Number(r.count || 0);
      totalAll += Number(r.count || 0);
    }
    counts.TOTAL = totalAll;

    return {
      needs: res.rows.map(normalizeNeedRow),
      counts,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  static async adminGetNeedDetails(id: string) {
    const details = await this.getNeedDetails(id, { isAdmin: true });
    const contribRes = await query(
      `SELECT nc.*, u.full_name AS user_full_name, u.email AS user_email
       FROM need_contributions nc
       JOIN users u ON u.id = nc.contributor_user_id
       WHERE nc.need_id = $1
       ORDER BY nc.created_at DESC`,
      [id]
    );
    return {
      ...details,
      contributions: contribRes.rows.map(normalizeContributionRow),
    };
  }

  static async adminApproveNeed(id: string, adminId?: string | null, feedback?: string) {
    const res = await query(
      `SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`,
      [id]
    );
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    assertTransitionAllowed(need.status, 'APPROVED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = 'APPROVED',
           approval_status = 'APPROVED',
           is_published = FALSE,
           admin_feedback = COALESCE($1, admin_feedback),
           rejection_reason = NULL,
           reviewed_at = NOW(),
           reviewed_by = $2,
           approved_at = NOW(),
           approved_by = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [feedback || null, actorUuid, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'APPROVED',
      action: 'approve',
      actorId: adminId,
      actorRole: 'admin',
      comment: feedback || 'Need approved by Admin (awaiting explicit Publish)',
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_approved',
        'Need Approved by Admin',
        `Your need "${need.title}" has been approved and is queued for publishing.`,
        { needId: id, status: 'APPROVED' }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminRejectNeed(id: string, adminId?: string | null, reason?: string) {
    if (!reason || !reason.trim()) {
      throw Object.assign(new Error('Rejection reason is required'), { statusCode: 400 });
    }
    const res = await query(
      `SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`,
      [id]
    );
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    assertTransitionAllowed(need.status, 'REJECTED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = 'REJECTED',
           approval_status = 'REJECTED',
           is_published = FALSE,
           rejection_reason = $1,
           admin_feedback = $1,
           reviewed_at = NOW(),
           reviewed_by = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [reason.trim(), actorUuid, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'REJECTED',
      action: 'reject',
      actorId: adminId,
      actorRole: 'admin',
      comment: reason.trim(),
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_rejected',
        'Need Rejected',
        `Your need "${need.title}" was rejected: ${reason.trim()}. You can edit and resubmit.`,
        { needId: id, status: 'REJECTED', reason: reason.trim() }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminRequestChangesNeed(id: string, adminId?: string | null, feedback?: string) {
    if (!feedback || !feedback.trim()) {
      throw Object.assign(new Error('Feedback details are required when requesting changes'), { statusCode: 400 });
    }
    const res = await query(
      `SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`,
      [id]
    );
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    assertTransitionAllowed(need.status, 'CHANGES_REQUESTED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = 'CHANGES_REQUESTED',
           approval_status = 'CHANGES_REQUESTED',
           is_published = FALSE,
           admin_feedback = $1,
           reviewed_at = NOW(),
           reviewed_by = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [feedback.trim(), actorUuid, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'CHANGES_REQUESTED',
      action: 'request_changes',
      actorId: adminId,
      actorRole: 'admin',
      comment: feedback.trim(),
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_changes_requested',
        'Changes Requested on Need',
        `Admin requested changes on "${need.title}": ${feedback.trim()}`,
        { needId: id, status: 'CHANGES_REQUESTED', feedback: feedback.trim() }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminPublishNeed(id: string, adminId?: string | null, remarks?: string) {
    const res = await query(
      `SELECT n.*, o.owner_id AS org_owner_id, o.name AS org_name FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`,
      [id]
    );
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    if (need.approval_status !== 'APPROVED') {
      throw Object.assign(new Error('Need must be Approved before it can be Published'), { statusCode: 400 });
    }
    assertTransitionAllowed(need.status, 'PUBLISHED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = CASE
             WHEN quantity_fulfilled >= quantity_needed THEN 'FULFILLED'
             WHEN quantity_fulfilled > 0 OR amount_raised > 0 THEN 'PARTIALLY_FULFILLED'
             ELSE 'PUBLISHED'
           END,
           is_published = TRUE,
           published_at = COALESCE(published_at, NOW()),
           published_by = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [actorUuid, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'PUBLISHED',
      action: 'publish',
      actorId: adminId,
      actorRole: 'admin',
      comment: remarks || 'Need published to Flutter User App',
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_published',
        'Need Is Now Live!',
        `Your need "${need.title}" is now published and visible in the KnotNex User App.`,
        { needId: id, status: 'PUBLISHED' }
      ).catch(() => {});
    }

    // Notify followers of this organization
    query(`SELECT follower_id FROM organization_followers WHERE org_id = $1 LIMIT 200`, [need.org_id])
      .then((folRes) => {
        for (const row of folRes.rows) {
          NotificationService.createNotification(
            row.follower_id,
            actorUuid,
            'need_published_community',
            `New Need from ${need.org_name}`,
            `${need.org_name} published a support need: "${need.title}".`,
            { needId: id, orgId: need.org_id }
          ).catch(() => {});
        }
      })
      .catch(() => {});

    return await this.adminGetNeedDetails(id);
  }

  static async adminUnpublishNeed(id: string, adminId?: string | null, reason?: string) {
    const res = await query(
      `SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`,
      [id]
    );
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    assertTransitionAllowed(need.status, 'UNPUBLISHED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET is_published = FALSE,
           status = 'UNPUBLISHED',
           admin_feedback = COALESCE($1, admin_feedback),
           updated_at = NOW()
       WHERE id = $2`,
      [reason || null, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'UNPUBLISHED',
      action: 'unpublish',
      actorId: adminId,
      actorRole: 'admin',
      comment: reason || 'Need unpublished by Admin',
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_unpublished',
        'Need Unpublished',
        `Your need "${need.title}" was unpublished by Admin${reason ? `: ${reason}` : '.'}`,
        { needId: id, status: 'UNPUBLISHED' }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminArchiveNeed(id: string, adminId?: string | null, remarks?: string) {
    const res = await query(`SELECT * FROM needs WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    assertTransitionAllowed(need.status, 'ARCHIVED');

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = 'ARCHIVED',
           is_published = FALSE,
           archived_at = NOW(),
           archived_by = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [actorUuid, id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'ARCHIVED',
      action: 'archive',
      actorId: adminId,
      actorRole: 'admin',
      comment: remarks || 'Need archived by Admin',
    });

    return await this.adminGetNeedDetails(id);
  }

  static async closeNeed(id: string, actorId: string | null, options: { isAdmin?: boolean; orgId?: string | null; remarks?: string }) {
    const res = await query(`SELECT * FROM needs WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    if (!options.isAdmin && need.org_id !== options.orgId) {
      throw Object.assign(new Error('Permission denied to close this need'), { statusCode: 403 });
    }

    await query(
      `UPDATE needs SET status = 'COMPLETED', is_published = FALSE, completed_at = NOW(), closed_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [id]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: 'COMPLETED',
      action: 'complete',
      actorId,
      actorRole: options.isAdmin ? 'admin' : 'organization',
      comment: options.remarks || 'Need marked completed / closed',
    });

    return await this.adminGetNeedDetails(id);
  }

  static async adminEditNeed(id: string, data: any, adminId?: string | null) {
    if (!UUID_REGEX.test(id)) {
      throw Object.assign(new Error('Invalid need ID'), { statusCode: 400 });
    }
    const res = await query(`SELECT * FROM needs WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    let categoryId = need.category_id;
    let needType = need.need_type;
    if (data.categoryId !== undefined && data.categoryId !== null) {
      if (UUID_REGEX.test(String(data.categoryId))) {
        const catRes = await query(`SELECT id, name FROM need_categories WHERE id = $1 LIMIT 1`, [data.categoryId]);
        if (catRes.rows.length > 0) {
          categoryId = catRes.rows[0].id;
          needType = data.needType || catRes.rows[0].name;
        }
      }
    } else if (data.needType !== undefined) {
      needType = data.needType;
    }

    const title = data.title !== undefined ? String(data.title).trim() : need.title;
    if (!title) {
      throw Object.assign(new Error('Need title cannot be empty'), { statusCode: 400 });
    }

    await query(
      `UPDATE needs
       SET title = $2,
           short_description = $3,
           description = $4,
           category_id = $5,
           need_type = $6,
           urgency_level = $7,
           priority = $7,
           target_amount = $8,
           target_quantity = $9,
           unit_label = $10,
           beneficiaries_count = $11,
           city = $12,
           state = $13,
           location = $14,
           deadline = $15,
           contact_person = $16,
           contact_email = $17,
           contact_phone = $18,
           admin_notes = COALESCE($19, admin_notes),
           updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        title,
        data.shortDescription !== undefined ? data.shortDescription : need.short_description,
        data.description !== undefined ? data.description : need.description,
        categoryId,
        needType,
        data.urgencyLevel || data.priority || need.urgency_level || 'MEDIUM',
        data.targetAmount !== undefined ? (data.targetAmount === '' || data.targetAmount === null ? null : Number(data.targetAmount)) : need.target_amount,
        data.targetQuantity !== undefined ? (data.targetQuantity === '' || data.targetQuantity === null ? null : Number(data.targetQuantity)) : need.target_quantity,
        data.unitLabel !== undefined ? data.unitLabel : need.unit_label,
        data.beneficiariesCount !== undefined ? (data.beneficiariesCount === '' || data.beneficiariesCount === null ? null : Number(data.beneficiariesCount)) : need.beneficiaries_count,
        data.city !== undefined ? data.city : need.city,
        data.state !== undefined ? data.state : need.state,
        data.location !== undefined ? data.location : need.location,
        data.deadline !== undefined ? (data.deadline || null) : need.deadline,
        data.contactPerson !== undefined ? data.contactPerson : need.contact_person,
        data.contactEmail !== undefined ? data.contactEmail : need.contact_email,
        data.contactPhone !== undefined ? data.contactPhone : need.contact_phone,
        data.adminNotes !== undefined ? data.adminNotes : null,
      ]
    );

    await recordStatusHistory({
      needId: id,
      previousStatus: need.status,
      newStatus: need.status,
      action: 'admin_edit',
      actorId: adminId,
      actorRole: 'admin',
      comment: data.adminNotes || 'Need edited by Admin',
    });

    return await this.adminGetNeedDetails(id);
  }

  static async adminDeleteNeed(id: string, adminId?: string | null) {
    if (!UUID_REGEX.test(id)) {
      throw Object.assign(new Error('Invalid need ID'), { statusCode: 400 });
    }
    const res = await query(`SELECT id, title, status FROM needs WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });

    await query(`DELETE FROM need_contributions WHERE need_id = $1`, [id]).catch(() => {});
    await query(`DELETE FROM need_attachments WHERE need_id = $1`, [id]).catch(() => {});
    await query(`DELETE FROM need_status_history WHERE need_id = $1`, [id]).catch(() => {});
    await query(`DELETE FROM needs WHERE id = $1`, [id]);

    return {
      deleted: true,
      id,
      title: res.rows[0].title,
      deletedBy: adminId || null,
    };
  }
}
