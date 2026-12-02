import { query, getClient } from '../config/database';
import { CategoryService } from './category.service';
import { NotificationService } from './notification.service';
import { logger } from '../config/logger';

export const NEED_TYPES = [
  'Medical Support',
  'Assistive Devices',
  'Educational Supplies',
  'Food & Nutrition',
  'Mobility Equipment',
  'Financial Aid',
  'Volunteer Support',
  'Infrastructure & Accessibility Support',
] as const;

export const URGENCY_LEVELS = ['Low', 'Medium', 'High', 'Critical'] as const;

export const SUPPORT_METHODS = [
  'PRODUCT',
  'QUANTITY',
  'FINANCIAL',
  'VOLUNTEER',
  'SERVICE',
] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeNeedRow(row: any) {
  if (!row) return null;
  const qtyNeeded = Number(row.quantity_needed || 0);
  const qtyFulfilled = Number(row.quantity_fulfilled || 0);
  const qtyRemaining = Math.max(0, qtyNeeded - qtyFulfilled);
  const estimatedAmount = row.estimated_amount !== null && row.estimated_amount !== undefined
    ? Number(row.estimated_amount)
    : null;
  const amountRaised = Number(row.amount_raised || 0);
  const progressPercent = qtyNeeded > 0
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
    orgCategoryCode: row.org_category_code || null,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    needType: row.need_type,
    requiredItems: Array.isArray(row.required_items) ? row.required_items : [],
    quantityNeeded: qtyNeeded,
    quantityFulfilled: qtyFulfilled,
    quantityRemaining: qtyRemaining,
    unit: row.unit || 'units',
    estimatedAmount,
    amountRaised,
    currency: row.currency || 'INR',
    urgencyLevel: row.urgency_level || 'Medium',
    targetBeneficiaries: row.target_beneficiaries || '',
    city: row.city || '',
    state: row.state || '',
    location: row.location || '',
    supportMethods: Array.isArray(row.support_methods) ? row.support_methods : ['PRODUCT', 'QUANTITY'],
    deadline: row.deadline,
    supportingDocuments: Array.isArray(row.supporting_documents) ? row.supporting_documents : [],
    coverUrl: row.cover_url || null,
    status: row.status,
    approvalStatus: row.approval_status,
    isPublished: Boolean(row.is_published),
    adminFeedback: row.admin_feedback || null,
    rejectionReason: row.rejection_reason || null,
    progressPercent,
    contributorsCount: Number(row.contributors_count || 0),
    submittedAt: row.submitted_at,
    approvedAt: row.approved_at,
    publishedAt: row.published_at,
    fulfilledAt: row.fulfilled_at,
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

  // ─── PUBLIC / FLUTTER QUERIES ────────────────────────────────────────────────
  static async listPublicNeeds(filters: {
    search?: string;
    needType?: string;
    urgencyLevel?: string;
    city?: string;
    orgId?: string;
    supportMethod?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(50, Math.max(1, Number(filters.limit || 20)));
    const offset = (page - 1) * limit;

    const conditions: string[] = [
      `n.is_published = TRUE`,
      `n.status IN ('PUBLISHED', 'PARTIALLY_FULFILLED')`,
    ];
    const params: any[] = [];

    if (filters.search) {
      params.push(`%${filters.search.trim()}%`);
      conditions.push(`(n.title ILIKE $${params.length} OR n.description ILIKE $${params.length} OR o.name ILIKE $${params.length})`);
    }
    if (filters.needType) {
      params.push(filters.needType.trim());
      conditions.push(`LOWER(n.need_type) = LOWER($${params.length})`);
    }
    if (filters.urgencyLevel) {
      params.push(filters.urgencyLevel.trim());
      conditions.push(`LOWER(n.urgency_level) = LOWER($${params.length})`);
    }
    if (filters.city) {
      params.push(`%${filters.city.trim()}%`);
      conditions.push(`(n.city ILIKE $${params.length} OR n.location ILIKE $${params.length})`);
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
       ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.total || 0);

    const dataParams = [...params, limit, offset];
    const res = await query(
      `SELECT n.*,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              (SELECT COUNT(*)::int FROM need_contributions nc WHERE nc.need_id = n.id AND nc.status <> 'CANCELLED' AND nc.status <> 'REJECTED') AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       ${whereSql}
       ORDER BY
         CASE n.urgency_level WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC,
         n.published_at DESC NULLS LAST,
         n.created_at DESC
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
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              o.contact_email AS org_email,
              o.contact_phone AS org_phone,
              o.city AS org_city,
              o.state AS org_state,
              (SELECT COUNT(*)::int FROM need_contributions nc WHERE nc.need_id = n.id AND nc.status <> 'CANCELLED' AND nc.status <> 'REJECTED') AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       WHERE n.id = $1 LIMIT 1`,
      [id]
    );

    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    }

    const row = res.rows[0];
    const isOwner = requester?.orgId && row.org_id === requester.orgId;
    const isAdmin = Boolean(requester?.isAdmin);

    if (!isAdmin && !isOwner && !row.is_published) {
      throw Object.assign(new Error('This need is not currently published'), { statusCode: 403 });
    }

    const need = normalizeNeedRow(row);
    const logsRes = isAdmin || isOwner
      ? await query(
          `SELECT l.*, u.full_name AS actor_name
           FROM admin_approval_logs l
           LEFT JOIN users u ON u.id = l.actor_id
           WHERE l.entity_type = 'need' AND l.entity_id = $1
           ORDER BY l.created_at DESC`,
          [id]
        )
      : { rows: [] };

    return {
      ...need,
      organization: {
        id: row.org_id,
        name: row.org_name,
        logoUrl: row.org_logo,
        isVerified: Boolean(row.org_verified),
        categoryCode: row.org_category_code,
        email: row.org_email,
        phone: row.org_phone,
        city: row.org_city,
        state: row.org_state,
      },
      history: logsRes.rows,
    };
  }

  // ─── ORGANIZATION OPERATIONS (ENFORCED WITH RBAC) ────────────────────────────
  static async listOrgNeeds(orgId: string, filters?: { status?: string }) {
    const params: any[] = [orgId];
    let statusFilter = '';
    if (filters?.status && filters.status !== 'ALL') {
      params.push(filters.status.toUpperCase());
      statusFilter = `AND n.status = $${params.length}`;
    }

    const res = await query(
      `SELECT n.*,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              (SELECT COUNT(*)::int FROM need_contributions nc WHERE nc.need_id = n.id AND nc.status <> 'CANCELLED' AND nc.status <> 'REJECTED') AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       WHERE n.org_id = $1 ${statusFilter}
       ORDER BY n.created_at DESC`,
      params
    );

    return res.rows.map(normalizeNeedRow);
  }

  static async createOrgNeed(orgId: string, userId: string, data: any) {
    if (!data.title || !data.description || !data.needType) {
      throw Object.assign(new Error('Title, description, and need type are required'), { statusCode: 400 });
    }

    const quantityNeeded = Math.max(1, Number(data.quantityNeeded ?? 1));
    const submitImmediately = Boolean(data.submitForApproval);
    const initialStatus = submitImmediately ? 'PENDING_APPROVAL' : 'DRAFT';

    const res = await query(
      `INSERT INTO needs (
        org_id, created_by, title, description, need_type, required_items,
        quantity_needed, unit, estimated_amount, currency, urgency_level,
        target_beneficiaries, city, state, location, support_methods,
        deadline, supporting_documents, cover_url, status, approval_status,
        is_published, submitted_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6::jsonb,
        $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16::jsonb,
        $17, $18::jsonb, $19, $20, $20,
        FALSE, $21
      ) RETURNING *`,
      [
        orgId,
        userId,
        data.title.trim(),
        data.description.trim(),
        data.needType,
        JSON.stringify(Array.isArray(data.requiredItems) ? data.requiredItems : []),
        quantityNeeded,
        data.unit || 'units',
        data.estimatedAmount !== undefined && data.estimatedAmount !== '' ? Number(data.estimatedAmount) : null,
        data.currency || 'INR',
        data.urgencyLevel || 'Medium',
        data.targetBeneficiaries || '',
        data.city || '',
        data.state || '',
        data.location || [data.city, data.state].filter(Boolean).join(', '),
        JSON.stringify(
          Array.isArray(data.supportMethods) && data.supportMethods.length > 0
            ? data.supportMethods
            : ['PRODUCT', 'QUANTITY', 'VOLUNTEER']
        ),
        data.deadline ? new Date(data.deadline) : null,
        JSON.stringify(Array.isArray(data.supportingDocuments) ? data.supportingDocuments : []),
        data.coverUrl || null,
        initialStatus,
        submitImmediately ? new Date() : null,
      ]
    );

    const created = res.rows[0];

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: created.id,
      action: submitImmediately ? 'create_and_submit' : 'create_draft',
      previousStatus: null,
      newStatus: initialStatus,
      actorId: userId,
      remarks: `Organization created need "${created.title}"`,
    });

    return await this.getNeedDetails(created.id, { orgId });
  }

  static async updateOrgNeed(orgId: string, needId: string, userId: string, data: any) {
    const existingRes = await query(`SELECT * FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (existingRes.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    const existing = existingRes.rows[0];

    if (existing.status === 'FULFILLED' || existing.status === 'CLOSED') {
      throw Object.assign(new Error('Closed or fulfilled needs cannot be edited'), { statusCode: 400 });
    }

    const nextQty = data.quantityNeeded !== undefined ? Math.max(Number(existing.quantity_fulfilled || 0), Math.max(1, Number(data.quantityNeeded))) : existing.quantity_needed;

    await query(
      `UPDATE needs
       SET title = COALESCE($1, title),
           description = COALESCE($2, description),
           need_type = COALESCE($3, need_type),
           required_items = COALESCE($4::jsonb, required_items),
           quantity_needed = $5,
           unit = COALESCE($6, unit),
           estimated_amount = $7,
           currency = COALESCE($8, currency),
           urgency_level = COALESCE($9, urgency_level),
           target_beneficiaries = COALESCE($10, target_beneficiaries),
           city = COALESCE($11, city),
           state = COALESCE($12, state),
           location = COALESCE($13, location),
           support_methods = COALESCE($14::jsonb, support_methods),
           deadline = $15,
           supporting_documents = COALESCE($16::jsonb, supporting_documents),
           cover_url = COALESCE($17, cover_url),
           updated_at = NOW()
       WHERE id = $18`,
      [
        data.title?.trim() ?? null,
        data.description?.trim() ?? null,
        data.needType ?? null,
        data.requiredItems ? JSON.stringify(data.requiredItems) : null,
        nextQty,
        data.unit ?? null,
        data.estimatedAmount !== undefined ? (data.estimatedAmount === '' || data.estimatedAmount === null ? null : Number(data.estimatedAmount)) : existing.estimated_amount,
        data.currency ?? null,
        data.urgencyLevel ?? null,
        data.targetBeneficiaries ?? null,
        data.city ?? null,
        data.state ?? null,
        data.location ?? null,
        data.supportMethods ? JSON.stringify(data.supportMethods) : null,
        data.deadline !== undefined ? (data.deadline ? new Date(data.deadline) : null) : existing.deadline,
        data.supportingDocuments ? JSON.stringify(data.supportingDocuments) : null,
        data.coverUrl ?? null,
        needId,
      ]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: needId,
      action: 'update',
      previousStatus: existing.status,
      newStatus: existing.status,
      actorId: userId,
      remarks: 'Organization updated need details',
    });

    return await this.getNeedDetails(needId, { orgId });
  }

  static async submitNeedForApproval(orgId: string, needId: string, userId: string) {
    const res = await query(`SELECT * FROM needs WHERE id = $1 AND org_id = $2 LIMIT 1`, [needId, orgId]);
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
    }
    const existing = res.rows[0];

    if (!['DRAFT', 'REJECTED', 'CHANGES_REQUESTED'].includes(existing.status)) {
      throw Object.assign(
        new Error(`Cannot submit need in "${existing.status}" status`),
        { statusCode: 400 }
      );
    }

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

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: needId,
      action: 'submit',
      previousStatus: existing.status,
      newStatus: 'PENDING_APPROVAL',
      actorId: userId,
      remarks: 'Organization submitted need for Admin approval',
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

      const needRes = await client.query(
        `SELECT * FROM needs WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [needId, orgId]
      );
      if (needRes.rows.length === 0) {
        throw Object.assign(new Error('Need not found for your organization'), { statusCode: 404 });
      }
      const need = needRes.rows[0];

      const contribRes = await client.query(
        `SELECT * FROM need_contributions WHERE id = $1 AND need_id = $2 FOR UPDATE`,
        [contributionId, needId]
      );
      if (contribRes.rows.length === 0) {
        throw Object.assign(new Error('Contribution record not found'), { statusCode: 404 });
      }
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

      // Adjust fulfilment counts safely if contribution is rejected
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
               fulfilled_at = CASE WHEN $3 = 'FULFILLED' THEN COALESCE(fulfilled_at, NOW()) ELSE NULL END,
               updated_at = NOW()
           WHERE id = $4`,
          [updatedQty, updatedAmt, nextNeedStatus, needId]
        );
      }

      await client.query('COMMIT');

      NotificationService.createNotification(
        contrib.contributor_user_id,
        UUID_REGEX.test(verifierUserId) ? verifierUserId : null,
        'need_contribution_update',
        `Need Support ${nextStatus === 'REJECTED' ? 'Declined' : 'Verified'}`,
        `Your support for "${need.title}" was marked as ${nextStatus}.`,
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

  // ─── SUPPORT / CONTRIBUTION (FLUTTER & USER) ─────────────────────────────────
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

    const supportMethod = (payload.supportMethod || '').toUpperCase().trim();
    if (!SUPPORT_METHODS.includes(supportMethod as any)) {
      throw Object.assign(new Error('Unsupported contribution method'), { statusCode: 400 });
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
        throw Object.assign(
          new Error('This need is no longer accepting support contributions'),
          { statusCode: 409 }
        );
      }

      if (need.deadline && new Date(need.deadline).getTime() < Date.now()) {
        throw Object.assign(new Error('This need deadline has passed'), { statusCode: 409 });
      }

      const allowedMethods: string[] = Array.isArray(need.support_methods) ? need.support_methods : [];
      if (allowedMethods.length > 0 && !allowedMethods.map((m) => String(m).toUpperCase()).includes(supportMethod)) {
        throw Object.assign(
          new Error(`Support method "${supportMethod}" is not enabled for this need`),
          { statusCode: 400 }
        );
      }

      // Duplicate submission protection within 5 minutes for exact same pledge parameters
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
          new Error('Duplicate support commitment detected. Your earlier pledge is already recorded.'),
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

      const userInfoRes = await client.query(
        `SELECT full_name, email, phone FROM users WHERE id = $1 LIMIT 1`,
        [userId]
      );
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

      // Update aggregate progress on need
      const newQtyFulfilled = qtyFulfilled + (quantityContributed > 0 ? quantityContributed : (supportMethod === 'VOLUNTEER' || supportMethod === 'SERVICE' ? 0 : 0));
      const newAmtRaised = amtRaised + financialAmount;

      const isQtyComplete = qtyNeeded > 0 && newQtyFulfilled >= qtyNeeded;
      const isFinComplete = estAmount !== null && estAmount > 0 && newAmtRaised >= estAmount && qtyNeeded <= 1 && newQtyFulfilled === 0;
      const nextNeedStatus = isQtyComplete || isFinComplete
        ? 'FULFILLED'
        : newQtyFulfilled > 0 || newAmtRaised > 0 || ['VOLUNTEER', 'SERVICE'].includes(supportMethod)
          ? 'PARTIALLY_FULFILLED'
          : 'PUBLISHED';

      const updatedNeedRes = await client.query(
        `UPDATE needs
         SET quantity_fulfilled = $1,
             amount_raised = $2,
             status = $3,
             fulfilled_at = CASE WHEN $3 = 'FULFILLED' THEN NOW() ELSE fulfilled_at END,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [newQtyFulfilled, newAmtRaised, nextNeedStatus, needId]
      );

      await client.query('COMMIT');

      const contribution = normalizeContributionRow(contribInsert.rows[0]);
      const updatedNeed = normalizeNeedRow({ ...updatedNeedRes.rows[0], org_name: need.org_name });

      // Notify Org Owner & Supporter asynchronously
      if (need.org_owner_id) {
        NotificationService.createNotification(
          need.org_owner_id,
          userId,
          'need_supported',
          'New Support Commitment Received!',
          `${payload.contributorName || u.full_name || 'A supporter'} pledged ${supportMethod.toLowerCase()} support for "${need.title}".`,
          { needId, contributionId: contribution?.id }
        ).catch(() => {});
      }

      NotificationService.createNotification(
        userId,
        null,
        'need_support_confirmed',
        'Thank You for Supporting a Need!',
        `Your support commitment for "${need.title}" (${need.org_name}) has been confirmed.`,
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

  // ─── ADMIN WORKFLOWS (SEPARATE APPROVE vs PUBLISH) ─────────────────────────────
  static async listAdminNeeds(filters?: { status?: string; search?: string }) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filters?.status && filters.status !== 'ALL') {
      params.push(filters.status.toUpperCase());
      conditions.push(`n.status = $${params.length}`);
    }
    if (filters?.search) {
      params.push(`%${filters.search.trim()}%`);
      conditions.push(`(n.title ILIKE $${params.length} OR o.name ILIKE $${params.length} OR n.need_type ILIKE $${params.length})`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await query(
      `SELECT n.*,
              o.name AS org_name,
              o.logo_url AS org_logo,
              o.is_verified AS org_verified,
              o.user_category_code AS org_category_code,
              (SELECT COUNT(*)::int FROM need_contributions nc WHERE nc.need_id = n.id AND nc.status <> 'CANCELLED' AND nc.status <> 'REJECTED') AS contributors_count
       FROM needs n
       JOIN organizations o ON o.id = n.org_id
       ${whereSql}
       ORDER BY
         CASE WHEN n.status = 'PENDING_APPROVAL' THEN 0 ELSE 1 END ASC,
         n.created_at DESC`,
      params
    );

    const statusCountsRes = await query(
      `SELECT status, COUNT(*)::int AS count FROM needs GROUP BY status`
    );
    const counts: Record<string, number> = {};
    for (const r of statusCountsRes.rows) {
      counts[r.status] = Number(r.count || 0);
    }

    return {
      needs: res.rows.map(normalizeNeedRow),
      counts,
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
    const res = await query(`SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;
    await query(
      `UPDATE needs
       SET status = 'APPROVED',
           approval_status = 'APPROVED',
           is_published = FALSE,
           admin_feedback = COALESCE($1, admin_feedback),
           rejection_reason = NULL,
           approved_at = NOW(),
           approved_by = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [feedback || null, actorUuid, id]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'approve',
      previousStatus: need.status,
      newStatus: 'APPROVED',
      actorId: adminId,
      remarks: feedback || 'Need approved by Admin (awaiting explicit Publish action)',
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_approved',
        'Need Approved by Admin',
        `Your need "${need.title}" has been approved and is ready to be published.`,
        { needId: id, status: 'APPROVED' }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminRejectNeed(id: string, adminId?: string | null, reason?: string) {
    if (!reason || !reason.trim()) {
      throw Object.assign(new Error('Rejection reason is required'), { statusCode: 400 });
    }
    const res = await query(`SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;

    await query(
      `UPDATE needs
       SET status = 'REJECTED',
           approval_status = 'REJECTED',
           is_published = FALSE,
           rejection_reason = $1,
           admin_feedback = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [reason.trim(), id]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'reject',
      previousStatus: need.status,
      newStatus: 'REJECTED',
      actorId: adminId,
      remarks: reason.trim(),
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_rejected',
        'Need Requires Attention',
        `Your need "${need.title}" was rejected: ${reason.trim()}`,
        { needId: id, status: 'REJECTED', reason: reason.trim() }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminRequestChangesNeed(id: string, adminId?: string | null, feedback?: string) {
    if (!feedback || !feedback.trim()) {
      throw Object.assign(new Error('Feedback details are required when requesting changes'), { statusCode: 400 });
    }
    const res = await query(`SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];
    const actorUuid = adminId && UUID_REGEX.test(adminId) ? adminId : null;

    await query(
      `UPDATE needs
       SET status = 'CHANGES_REQUESTED',
           approval_status = 'CHANGES_REQUESTED',
           is_published = FALSE,
           admin_feedback = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [feedback.trim(), id]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'request_changes',
      previousStatus: need.status,
      newStatus: 'CHANGES_REQUESTED',
      actorId: adminId,
      remarks: feedback.trim(),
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
    const res = await query(`SELECT n.*, o.owner_id AS org_owner_id FROM needs n JOIN organizations o ON o.id = n.org_id WHERE n.id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    if (need.approval_status !== 'APPROVED') {
      throw Object.assign(
        new Error('Need must be Approved before it can be Published'),
        { statusCode: 400 }
      );
    }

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

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'publish',
      previousStatus: need.status,
      newStatus: 'PUBLISHED',
      actorId: adminId,
      remarks: remarks || 'Need published to Flutter User App',
    });

    if (need.org_owner_id) {
      NotificationService.createNotification(
        need.org_owner_id,
        actorUuid,
        'need_published',
        'Need Is Now Live!',
        `Your need "${need.title}" is now published and visible in the KnotNex Hub.`,
        { needId: id, status: 'PUBLISHED' }
      ).catch(() => {});
    }

    return await this.adminGetNeedDetails(id);
  }

  static async adminUnpublishNeed(id: string, adminId?: string | null, remarks?: string) {
    const res = await query(`SELECT * FROM needs WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) throw Object.assign(new Error('Need not found'), { statusCode: 404 });
    const need = res.rows[0];

    await query(
      `UPDATE needs
       SET is_published = FALSE,
           status = CASE WHEN approval_status = 'APPROVED' THEN 'APPROVED' ELSE status END,
           updated_at = NOW()
       WHERE id = $1`,
      [id]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'unpublish',
      previousStatus: need.status,
      newStatus: 'APPROVED',
      actorId: adminId,
      remarks: remarks || 'Need unpublished by Admin',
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
      `UPDATE needs
       SET status = 'CLOSED', is_published = FALSE, closed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [id]
    );

    await CategoryService.recordApprovalLog({
      entityType: 'need',
      entityId: id,
      action: 'close',
      previousStatus: need.status,
      newStatus: 'CLOSED',
      actorId,
      remarks: options.remarks || 'Need closed',
    });

    return await this.adminGetNeedDetails(id);
  }
}
