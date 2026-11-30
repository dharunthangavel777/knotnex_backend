import { query, getClient } from '../config/database';
import { logger } from '../config/logger';
import { ContentApprovalStatus, UserRole } from '../types/enums';
import { NotificationService } from './notification.service';
import { EmailService } from '../integrations/email';
import { getPagination, buildPaginatedResult } from '../utils/pagination.util';

export interface UnifiedModerationItem {
  id: string;
  entityType: 'event' | 'job' | 'scheme' | 'campaign';
  title: string;
  description: string;
  category: string;
  coverUrl: string | null;
  orgId: string;
  orgName: string;
  orgLogo: string | null;
  orgIsVerified: boolean;
  approvalStatus: ContentApprovalStatus;
  isVerified: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  adminFeedback: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  details: Record<string, any>;
}

export class ContentModerationService {
  /**
   * Resolves table name and query mapping for a given entity type
   */
  private static getTableConfig(entityType: string) {
    const type = entityType.toLowerCase().trim();
    switch (type) {
      case 'event':
      case 'events':
        return {
          tableName: 'events',
          entityType: 'event' as const,
          titleCol: 'title',
          descCol: 'detailed_description',
          categoryCol: 'category',
          coverCol: 'cover_url',
          statusCol: 'status',
          liveStatusValue: 'published',
          rejectedStatusValue: 'rejected',
          draftStatusValue: 'draft',
          cancelledStatusValue: 'cancelled',
        };
      case 'job':
      case 'jobs':
      case 'career':
      case 'careers':
        return {
          tableName: 'jobs',
          entityType: 'job' as const,
          titleCol: 'title',
          descCol: 'description',
          categoryCol: 'department',
          coverCol: 'NULL as cover_url',
          statusCol: 'status',
          liveStatusValue: 'open',
          rejectedStatusValue: 'rejected',
          draftStatusValue: 'draft',
          cancelledStatusValue: 'closed',
        };
      case 'scheme':
      case 'schemes':
        return {
          tableName: 'schemes',
          entityType: 'scheme' as const,
          titleCol: 'title',
          descCol: 'description',
          categoryCol: 'category',
          coverCol: 'cover_url',
          statusCol: 'status',
          liveStatusValue: 'active',
          rejectedStatusValue: 'rejected',
          draftStatusValue: 'draft',
          cancelledStatusValue: 'expired',
        };
      case 'campaign':
      case 'campaigns':
      case 'donation':
      case 'donations':
        return {
          tableName: 'org_campaigns',
          entityType: 'campaign' as const,
          titleCol: 'title',
          descCol: 'description',
          categoryCol: 'category',
          coverCol: 'image_url',
          statusCol: 'status',
          liveStatusValue: 'active',
          rejectedStatusValue: 'rejected',
          draftStatusValue: 'draft',
          cancelledStatusValue: 'inactive',
        };
      default:
        throw new Error(`Unsupported content entity type: ${entityType}`);
    }
  }

  /**
   * Unified query returning submissions across Events, Jobs, Schemes, and Campaigns.
   */
  static async listModerationSubmissions(params: {
    status?: string;
    entityType?: string;
    search?: string;
    page?: any;
    limit?: any;
  }) {
    const { page, limit, offset } = getPagination(params);
    const filterStatus = params.status ? params.status.toUpperCase().trim() : 'ALL';
    const filterType = params.entityType ? params.entityType.toLowerCase().trim() : 'all';
    const searchTerm = params.search ? params.search.trim().toLowerCase() : '';

    const tablesToQuery: Array<'event' | 'job' | 'scheme' | 'campaign'> = [];
    if (filterType === 'all' || filterType === '') {
      tablesToQuery.push('event', 'job', 'scheme', 'campaign');
    } else if (['event', 'events'].includes(filterType)) {
      tablesToQuery.push('event');
    } else if (['job', 'jobs', 'career', 'careers'].includes(filterType)) {
      tablesToQuery.push('job');
    } else if (['scheme', 'schemes'].includes(filterType)) {
      tablesToQuery.push('scheme');
    } else if (['campaign', 'campaigns', 'donation', 'donations'].includes(filterType)) {
      tablesToQuery.push('campaign');
    }

    const unionSubQueries: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    for (const t of tablesToQuery) {
      if (t === 'event') {
        unionSubQueries.push(`
          SELECT 
            e.id::text as id,
            'event' as entity_type,
            COALESCE(e.title, 'Untitled Event') as title,
            COALESCE(e.short_description, e.detailed_description, '') as description,
            COALESCE(e.category, 'General') as category,
            e.cover_url as cover_url,
            e.org_id::text as org_id,
            COALESCE(o.name, 'KnotNex Organization') as org_name,
            o.logo_url as org_logo,
            COALESCE(o.is_verified, false) as org_is_verified,
            COALESCE(e.approval_status, CASE WHEN e.is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            COALESCE(e.is_verified, false) as is_verified,
            COALESCE(e.submitted_at, e.created_at) as submitted_at,
            e.reviewed_at,
            e.reviewed_by::text as reviewed_by,
            e.admin_feedback,
            e.rejection_reason,
            e.created_at,
            e.updated_at,
            json_build_object(
              'eventDate', e.event_date,
              'startTime', e.start_time,
              'endTime', e.end_time,
              'venueName', e.venue_name,
              'type', e.type,
              'ticketPrice', e.ticket_price,
              'isFree', e.is_free,
              'capacity', e.capacity,
              'wheelchairAccessible', e.wheelchair_accessible,
              'signLanguage', e.sign_language,
              'brailleMaterial', e.braille_material
            ) as details
          FROM events e
          LEFT JOIN organizations o ON e.org_id = o.id
        `);
      } else if (t === 'job') {
        unionSubQueries.push(`
          SELECT 
            j.id::text as id,
            'job' as entity_type,
            COALESCE(j.title, 'Untitled Opportunity') as title,
            COALESCE(j.description, '') as description,
            COALESCE(j.department, 'Career') as category,
            NULL as cover_url,
            j.org_id::text as org_id,
            COALESCE(o.name, 'KnotNex Organization') as org_name,
            o.logo_url as org_logo,
            COALESCE(o.is_verified, false) as org_is_verified,
            COALESCE(j.approval_status, CASE WHEN j.is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            COALESCE(j.is_verified, false) as is_verified,
            COALESCE(j.submitted_at, j.created_at) as submitted_at,
            j.reviewed_at,
            j.reviewed_by::text as reviewed_by,
            j.admin_feedback,
            j.rejection_reason,
            j.created_at,
            j.updated_at,
            json_build_object(
              'type', j.type,
              'locationType', j.location_type,
              'location', j.location,
              'minSalary', j.min_salary,
              'maxSalary', j.max_salary,
              'experienceLevel', j.experience_level,
              'requirements', j.requirements,
              'benefits', j.benefits
            ) as details
          FROM jobs j
          LEFT JOIN organizations o ON j.org_id = o.id
        `);
      } else if (t === 'scheme') {
        unionSubQueries.push(`
          SELECT 
            s.id::text as id,
            'scheme' as entity_type,
            COALESCE(s.title, 'Untitled Scheme') as title,
            COALESCE(s.description, '') as description,
            COALESCE(s.category, 'Welfare') as category,
            s.cover_url as cover_url,
            s.org_id::text as org_id,
            COALESCE(o.name, s.provider_name, 'Govt / NGO Partner') as org_name,
            o.logo_url as org_logo,
            COALESCE(o.is_verified, false) as org_is_verified,
            COALESCE(s.approval_status, CASE WHEN s.is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            COALESCE(s.is_verified, false) as is_verified,
            COALESCE(s.submitted_at, s.created_at) as submitted_at,
            s.reviewed_at,
            s.reviewed_by::text as reviewed_by,
            s.admin_feedback,
            s.rejection_reason,
            s.created_at,
            s.updated_at,
            json_build_object(
              'grantAmount', s.grant_amount,
              'fundingAmount', s.funding_amount,
              'region', s.region,
              'eligibility', s.eligibility_criteria,
              'benefits', s.benefits,
              'documentsRequired', s.documents_required,
              'officialPortalUrl', s.official_portal_url
            ) as details
          FROM schemes s
          LEFT JOIN organizations o ON s.org_id = o.id
        `);
      } else if (t === 'campaign') {
        unionSubQueries.push(`
          SELECT 
            c.id::text as id,
            'campaign' as entity_type,
            COALESCE(c.title, 'Untitled Campaign') as title,
            COALESCE(c.description, '') as description,
            COALESCE(c.category, 'Campaign') as category,
            c.image_url as cover_url,
            c.org_id::text as org_id,
            COALESCE(o.name, 'KnotNex Organization') as org_name,
            o.logo_url as org_logo,
            COALESCE(o.is_verified, false) as org_is_verified,
            COALESCE(c.approval_status, CASE WHEN c.is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            COALESCE(c.is_verified, false) as is_verified,
            COALESCE(c.submitted_at, c.created_at) as submitted_at,
            c.reviewed_at,
            c.reviewed_by::text as reviewed_by,
            c.admin_feedback,
            c.rejection_reason,
            c.created_at,
            c.updated_at,
            json_build_object(
              'goal', c.goal,
              'raisedAmount', c.raised_amount,
              'donorCount', c.donor_count,
              'audience', c.audience,
              'spend', c.spend,
              'reach', c.reach
            ) as details
          FROM org_campaigns c
          LEFT JOIN organizations o ON c.org_id = o.id
        `);
      }
    }

    const fullUnion = unionSubQueries.join(' UNION ALL ');

    const conditions: string[] = [];
    if (filterStatus !== 'ALL') {
      if (filterStatus === 'PENDING') {
        conditions.push(`u.approval_status = $${paramIndex++}`);
        values.push('PENDING_APPROVAL');
      } else {
        conditions.push(`u.approval_status = $${paramIndex++}`);
        values.push(filterStatus);
      }
    }

    if (searchTerm) {
      conditions.push(`(u.title ILIKE $${paramIndex} OR u.org_name ILIKE $${paramIndex} OR u.description ILIKE $${paramIndex})`);
      values.push(`%${searchTerm}%`);
      paramIndex++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `
      SELECT COUNT(*) as total_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'PENDING_APPROVAL') as pending_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'APPROVED') as approved_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'REJECTED') as rejected_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'CHANGES_REQUESTED') as changes_requested_count
      FROM (${fullUnion}) u
      ${whereClause}
    `;

    const dataSql = `
      SELECT u.*
      FROM (${fullUnion}) u
      ${whereClause}
      ORDER BY 
        CASE WHEN u.approval_status = 'PENDING_APPROVAL' THEN 0 
             WHEN u.approval_status = 'CHANGES_REQUESTED' THEN 1 
             ELSE 2 END,
        u.submitted_at DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}
    `;

    try {
      const [countRes, dataRes] = await Promise.all([
        query(countSql, values),
        query(dataSql, [...values, limit, offset]),
      ]);

      const counts = countRes.rows[0] || {};
      const total = parseInt(counts.total_count || '0', 10);
      const pendingCount = parseInt(counts.pending_count || '0', 10);
      const approvedCount = parseInt(counts.approved_count || '0', 10);
      const rejectedCount = parseInt(counts.rejected_count || '0', 10);
      const changesRequestedCount = parseInt(counts.changes_requested_count || '0', 10);

      const items: UnifiedModerationItem[] = dataRes.rows.map((row: any) => ({
        id: row.id,
        entityType: row.entity_type,
        title: row.title,
        description: row.description,
        category: row.category,
        coverUrl: row.cover_url,
        orgId: row.org_id,
        orgName: row.org_name,
        orgLogo: row.org_logo,
        orgIsVerified: Boolean(row.org_is_verified),
        approvalStatus: row.approval_status as ContentApprovalStatus,
        isVerified: Boolean(row.is_verified),
        submittedAt: row.submitted_at,
        reviewedAt: row.reviewed_at,
        reviewedBy: row.reviewed_by,
        adminFeedback: row.admin_feedback,
        rejectionReason: row.rejection_reason,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        details: typeof row.details === 'object' ? row.details : JSON.parse(row.details || '{}'),
      }));

      const paginated = buildPaginatedResult(items, total, page, limit);
      return {
        ...paginated,
        counts: {
          pendingCount,
          approvedCount,
          rejectedCount,
          changesRequestedCount,
          totalCount: total,
        },
      };
    } catch (err: any) {
      logger.error('[ContentModerationService] listModerationSubmissions error', { error: err.message });
      throw err;
    }
  }

  /**
   * Retrieves single item details including complete moderation audit timeline
   */
  static async getSubmissionDetails(entityType: string, id: string) {
    const config = this.getTableConfig(entityType);
    const itemRes = await query(
      `SELECT t.*, o.name as org_name, o.logo_url as org_logo, o.is_verified as org_is_verified, 
              o.email as org_email, o.phone as org_phone, o.type as org_type, o.address as org_address
       FROM ${config.tableName} t
       LEFT JOIN organizations o ON t.org_id = o.id
       WHERE t.id = $1`,
      [id]
    );

    if (!itemRes.rows.length) {
      throw new Error(`${entityType} with ID ${id} not found`);
    }

    const row = itemRes.rows[0];

    const historyRes = await query(
      `SELECT h.*, u.full_name as admin_name, u.email as admin_email
       FROM content_moderation_history h
       LEFT JOIN users u ON h.admin_id = u.id
       WHERE h.content_type = $1 AND h.content_id = $2
       ORDER BY h.created_at DESC`,
      [config.entityType, id]
    );

    return {
      item: row,
      entityType: config.entityType,
      history: historyRes.rows,
    };
  }

  /**
   * Executes moderation action within an ACID PostgreSQL transaction.
   * Actions: 'approve', 'reject', 'request_changes', 'unpublish', 'suspend', 'archive'
   */
  static async moderateContent(params: {
    entityType: string;
    id: string;
    action: 'approve' | 'reject' | 'request_changes' | 'unpublish' | 'suspend' | 'archive';
    adminId: string;
    feedback?: string;
    rejectionReason?: string;
  }) {
    const { entityType, id, action, adminId, feedback, rejectionReason } = params;
    const config = this.getTableConfig(entityType);
    const client = await getClient();

    try {
      await client.query('BEGIN');

      // 1. Fetch current status with row lock
      const curRes = await client.query(
        `SELECT id, org_id, created_by, ${config.titleCol} as title, 
                COALESCE(approval_status, 'PENDING_APPROVAL') as current_status,
                status as operational_status, is_verified
         FROM ${config.tableName}
         WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (!curRes.rows.length) {
        throw new Error(`${entityType} with ID ${id} not found`);
      }

      const current = curRes.rows[0];
      const prevApprovalStatus = current.current_status;
      let newApprovalStatus: ContentApprovalStatus;
      let newOperationalStatus: string = current.operational_status;
      let newIsVerified: boolean = false;
      let finalFeedback: string | null = feedback || rejectionReason || null;
      let finalRejectionReason: string | null = null;
      let archivedAt: Date | null = null;

      switch (action) {
        case 'approve':
          newApprovalStatus = ContentApprovalStatus.APPROVED;
          newOperationalStatus = config.liveStatusValue;
          newIsVerified = true;
          finalFeedback = feedback || 'Submission approved and published to User App';
          break;

        case 'reject':
          newApprovalStatus = ContentApprovalStatus.REJECTED;
          newOperationalStatus = config.rejectedStatusValue;
          newIsVerified = false;
          finalRejectionReason = rejectionReason || feedback || 'Does not meet KnotNex publication standards';
          finalFeedback = finalRejectionReason;
          break;

        case 'request_changes':
          newApprovalStatus = ContentApprovalStatus.CHANGES_REQUESTED;
          newOperationalStatus = config.draftStatusValue;
          newIsVerified = false;
          finalFeedback = feedback || rejectionReason || 'Revisions requested before approval';
          break;

        case 'unpublish':
          newApprovalStatus = ContentApprovalStatus.UNPUBLISHED;
          newOperationalStatus = config.cancelledStatusValue;
          newIsVerified = false;
          finalFeedback = feedback || 'Unpublished from public catalog by administration';
          break;

        case 'suspend':
          newApprovalStatus = ContentApprovalStatus.SUSPENDED;
          newOperationalStatus = config.cancelledStatusValue;
          newIsVerified = false;
          finalFeedback = feedback || 'Content suspended pending verification review';
          break;

        case 'archive':
          newApprovalStatus = ContentApprovalStatus.ARCHIVED;
          newOperationalStatus = config.cancelledStatusValue;
          newIsVerified = false;
          archivedAt = new Date();
          finalFeedback = feedback || 'Archived from active catalog';
          break;

        default:
          throw new Error(`Unknown moderation action: ${action}`);
      }

      // 2. Update content row
      await client.query(
        `UPDATE ${config.tableName}
         SET approval_status = $1,
             status = $2,
             is_verified = $3,
             reviewed_at = NOW(),
             reviewed_by = $4,
             admin_feedback = $5,
             rejection_reason = $6,
             archived_at = COALESCE($7, archived_at),
             updated_at = NOW()
         WHERE id = $8`,
        [
          newApprovalStatus,
          newOperationalStatus,
          newIsVerified,
          adminId,
          finalFeedback,
          finalRejectionReason,
          archivedAt,
          id,
        ]
      );

      // 3. Insert audit entry into content_moderation_history
      await client.query(
        `INSERT INTO content_moderation_history (
          content_id, content_type, org_id, admin_id, previous_status, new_status, action, admin_feedback
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          config.entityType,
          current.org_id,
          adminId,
          prevApprovalStatus,
          newApprovalStatus,
          action,
          finalFeedback,
        ]
      );

      // 4. Log to centralized audit_logs
      await client.query(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          adminId,
          `CONTENT_MODERATION_${action.toUpperCase()}`,
          config.entityType,
          id,
          JSON.stringify({
            previousStatus: prevApprovalStatus,
            newStatus: newApprovalStatus,
            feedback: finalFeedback,
          }),
        ]
      );

      await client.query('COMMIT');

      // 5. Notify organization async (outside transaction)
      const recipientUserId = current.created_by;
      if (recipientUserId) {
        let notifTitle = '';
        let notifBody = '';
        let emailAction: 'approved' | 'rejected' = 'approved';

        if (action === 'approve') {
          notifTitle = `${config.entityType.toUpperCase()} Approved & Live!`;
          notifBody = `Your ${config.entityType} "${current.title}" has been approved by admin and is now visible in the User App.`;
          emailAction = 'approved';
        } else if (action === 'reject') {
          notifTitle = `${config.entityType.toUpperCase()} Review Notice`;
          notifBody = `Your ${config.entityType} "${current.title}" was rejected: ${finalRejectionReason}`;
          emailAction = 'rejected';
        } else if (action === 'request_changes') {
          notifTitle = `Revisions Requested for ${config.entityType.toUpperCase()}`;
          notifBody = `Admin requested changes for "${current.title}": ${finalFeedback}. Please edit and resubmit.`;
          emailAction = 'rejected';
        } else if (action === 'unpublish') {
          notifTitle = `${config.entityType.toUpperCase()} Unpublished`;
          notifBody = `Your ${config.entityType} "${current.title}" was unpublished from the User App.`;
          emailAction = 'rejected';
        }

        if (notifTitle) {
          NotificationService.createNotification(
            recipientUserId,
            adminId,
            `content_${action}`,
            notifTitle,
            notifBody,
            { contentId: id, contentType: config.entityType, action, status: newApprovalStatus }
          ).catch((e) => logger.warn('[ContentModerationService] In-app notification failed', { error: e.message }));

          query('SELECT email, full_name FROM users WHERE id = $1 LIMIT 1', [recipientUserId])
            .then((uRes) => {
              const u = uRes.rows[0];
              if (u?.email) {
                EmailService.sendContentApprovalNotification(
                  u.email,
                  u.full_name || 'Organization Partner',
                  config.entityType,
                  current.title,
                  emailAction,
                  finalFeedback || undefined
                ).catch((e) => logger.warn('[ContentModerationService] Email notification failed', { error: e.message }));
              }
            })
            .catch(() => {});
        }
      }

      logger.info(`[ContentModerationService] Moderated ${config.entityType}:${id} -> ${newApprovalStatus} by admin:${adminId}`);

      return {
        success: true,
        id,
        entityType: config.entityType,
        approvalStatus: newApprovalStatus,
        operationalStatus: newOperationalStatus,
        feedback: finalFeedback,
      };
    } catch (err: any) {
      await client.query('ROLLBACK');
      logger.error('[ContentModerationService] Moderate content failed, rolled back transaction', {
        error: err.message,
        id,
        entityType,
        action,
      });
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Organization self-serve submissions management
   */
  static async listOrgSubmissions(orgId: string, params: {
    tab?: string;
    type?: string;
    search?: string;
    page?: any;
    limit?: any;
  }) {
    const { page, limit, offset } = getPagination(params);
    const tab = (params.tab || 'all').toLowerCase().trim();
    const typeFilter = (params.type || 'all').toLowerCase().trim();
    const search = (params.search || '').trim().toLowerCase();

    const tablesToQuery: Array<'event' | 'job' | 'scheme' | 'campaign'> = [];
    if (typeFilter === 'all' || typeFilter === '') {
      tablesToQuery.push('event', 'job', 'scheme', 'campaign');
    } else if (['event', 'events'].includes(typeFilter)) {
      tablesToQuery.push('event');
    } else if (['job', 'jobs', 'career', 'careers'].includes(typeFilter)) {
      tablesToQuery.push('job');
    } else if (['scheme', 'schemes'].includes(typeFilter)) {
      tablesToQuery.push('scheme');
    } else if (['campaign', 'campaigns'].includes(typeFilter)) {
      tablesToQuery.push('campaign');
    }

    const unionQueries: string[] = [];
    const values: any[] = [orgId];
    let pIdx = 2;

    for (const t of tablesToQuery) {
      if (t === 'event') {
        unionQueries.push(`
          SELECT 
            id::text, 'event' as entity_type, title, short_description as description, category,
            cover_url, COALESCE(approval_status, CASE WHEN is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            is_verified, COALESCE(submitted_at, created_at) as submitted_at, reviewed_at, admin_feedback,
            rejection_reason, created_at, updated_at,
            json_build_object('eventDate', event_date, 'venueName', venue_name, 'ticketPrice', ticket_price) as details
          FROM events WHERE org_id = $1
        `);
      } else if (t === 'job') {
        unionQueries.push(`
          SELECT 
            id::text, 'job' as entity_type, title, description, department as category,
            NULL as cover_url, COALESCE(approval_status, CASE WHEN is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            is_verified, COALESCE(submitted_at, created_at) as submitted_at, reviewed_at, admin_feedback,
            rejection_reason, created_at, updated_at,
            json_build_object('type', type, 'location', location, 'salary', min_salary) as details
          FROM jobs WHERE org_id = $1
        `);
      } else if (t === 'scheme') {
        unionQueries.push(`
          SELECT 
            id::text, 'scheme' as entity_type, title, description, category,
            cover_url, COALESCE(approval_status, CASE WHEN is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            is_verified, COALESCE(submitted_at, created_at) as submitted_at, reviewed_at, admin_feedback,
            rejection_reason, created_at, updated_at,
            json_build_object('grantAmount', grant_amount, 'region', region) as details
          FROM schemes WHERE org_id = $1
        `);
      } else if (t === 'campaign') {
        unionQueries.push(`
          SELECT 
            id::text, 'campaign' as entity_type, title, description, category,
            image_url as cover_url, COALESCE(approval_status, CASE WHEN is_verified THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END) as approval_status,
            is_verified, COALESCE(submitted_at, created_at) as submitted_at, reviewed_at, admin_feedback,
            rejection_reason, created_at, updated_at,
            json_build_object('goal', goal, 'raised', raised_amount) as details
          FROM org_campaigns WHERE org_id = $1
        `);
      }
    }

    const fullUnion = unionQueries.join(' UNION ALL ');
    const conditions: string[] = [];

    switch (tab) {
      case 'drafts':
        conditions.push(`u.approval_status = 'DRAFT'`);
        break;
      case 'pending':
        conditions.push(`u.approval_status = 'PENDING_APPROVAL'`);
        break;
      case 'approved':
      case 'published':
        conditions.push(`u.approval_status = 'APPROVED'`);
        break;
      case 'rejected':
        conditions.push(`u.approval_status = 'REJECTED'`);
        break;
      case 'changes_requested':
        conditions.push(`u.approval_status = 'CHANGES_REQUESTED'`);
        break;
      case 'archived':
        conditions.push(`u.approval_status IN ('ARCHIVED', 'UNPUBLISHED')`);
        break;
    }

    if (search) {
      conditions.push(`(u.title ILIKE $${pIdx} OR u.description ILIKE $${pIdx})`);
      values.push(`%${search}%`);
      pIdx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `
      SELECT COUNT(*) as total_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'DRAFT') as drafts_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'PENDING_APPROVAL') as pending_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'APPROVED') as approved_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'REJECTED') as rejected_count,
             COUNT(*) FILTER (WHERE u.approval_status = 'CHANGES_REQUESTED') as changes_requested_count,
             COUNT(*) FILTER (WHERE u.approval_status IN ('ARCHIVED', 'UNPUBLISHED')) as archived_count
      FROM (${fullUnion}) u
      ${whereClause}
    `;

    const dataSql = `
      SELECT u.*
      FROM (${fullUnion}) u
      ${whereClause}
      ORDER BY u.submitted_at DESC
      LIMIT $${pIdx++} OFFSET $${pIdx++}
    `;

    const [countRes, dataRes] = await Promise.all([
      query(countSql, values),
      query(dataSql, [...values, limit, offset]),
    ]);

    const counts = countRes.rows[0] || {};
    const total = parseInt(counts.total_count || '0', 10);

    return {
      ...buildPaginatedResult(dataRes.rows, total, page, limit),
      tabsCounts: {
        drafts: parseInt(counts.drafts_count || '0', 10),
        pending: parseInt(counts.pending_count || '0', 10),
        approved: parseInt(counts.approved_count || '0', 10),
        rejected: parseInt(counts.rejected_count || '0', 10),
        changesRequested: parseInt(counts.changes_requested_count || '0', 10),
        archived: parseInt(counts.archived_count || '0', 10),
        all: total,
      },
    };
  }

  /**
   * Organization submits a Draft or Changes_Requested item for Admin Review
   */
  static async submitForApproval(entityType: string, id: string, orgId: string, userId: string) {
    const config = this.getTableConfig(entityType);

    const res = await query(
      `UPDATE ${config.tableName}
       SET approval_status = 'PENDING_APPROVAL',
           submitted_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND org_id = $2
       RETURNING id, ${config.titleCol} as title, approval_status`,
      [id, orgId]
    );

    if (!res.rows.length) {
      throw new Error(`${entityType} not found or you do not have permission to submit it`);
    }

    const updated = res.rows[0];

    await query(
      `INSERT INTO content_moderation_history (
        content_id, content_type, org_id, admin_id, previous_status, new_status, action, admin_feedback
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, config.entityType, orgId, userId, 'DRAFT', 'PENDING_APPROVAL', 'submit', 'Submitted for admin approval']
    );

    logger.info(`[ContentModerationService] Org ${orgId} submitted ${config.entityType}:${id} for approval`);
    return updated;
  }
}
