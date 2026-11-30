import { query } from '../config/database';
import { getPagination, buildPaginatedResult } from '../utils/pagination.util';
import { SchemeStatus } from '../types/enums';
import { config } from '../config';
import { logger } from '../config/logger';
import { ContentRevisionService } from './content_revision.service';
import { EmailService } from '../integrations/email';

// In-memory fallback for local dev when PostgreSQL is offline
export const inMemorySchemes: any[] = [];
export const inMemorySchemeApps: any[] = [];

export function formatSchemeResponse(row: any) {
  if (!row) return null;
  const parseJson = (val: any, fallback: any = null) => {
    if (!val) return fallback;
    if (typeof val === 'object') return val;
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  };

  const processSteps = parseJson(row.process_steps, []);
  const faqs = parseJson(row.faqs, []);
  const metadata = parseJson(row.metadata, {});

  const eligList = Array.isArray(row.eligibility_criteria) ? row.eligibility_criteria : [];
  const bnfList = Array.isArray(row.benefits) ? row.benefits : [];
  const docList = Array.isArray(row.documents_required) ? row.documents_required : [];

  const grantAmount = row.grant_amount || (row.funding_amount ? `₹${Number(row.funding_amount).toLocaleString('en-IN')}` : null);
  const benefitDisplay = grantAmount || (bnfList.length > 0 ? bnfList[0] : 'Direct Benefit');

  return {
    ...row,
    process_steps: processSteps,
    faqs,
    metadata,

    // Flutter SchemeModel & Admin SchemeModel Direct Parity Fields
    coverUrl: row.cover_url || '',
    bannerUrl: row.cover_url || '',
    providerName: row.provider_name || row.org_name || 'Govt. of India',
    organization: row.provider_name || row.org_name || 'Govt. of India',
    ministry: row.provider_name || row.org_name || 'Govt. of India',
    organizationAvatar: row.org_logo || '',
    location: row.region || 'Pan India',
    grantAmount: grantAmount || '',
    benefit: benefitDisplay,
    eligibilityCriteria: eligList,
    eligibility: eligList,
    documentsRequired: docList,
    requirements: docList,
    howToApply: processSteps,
    steps: processSteps,
    applicationSteps: processSteps,
    officialPortalUrl: row.official_portal_url || '',
    applyUrl: row.official_portal_url || '',
    organizationWebsite: row.official_portal_url || '',
    supportEmail: row.support_email || 'support@schemes.gov.in',
    supportPhone: row.support_phone || '1800-111-555',
    isVerified: Boolean(row.is_verified),
    has_pending_revision: Boolean(row.has_pending_revision),
    current_version: row.current_version || 1,
    rejection_reason: row.rejection_reason || null,
    badge: (row.status || 'ACTIVE').toUpperCase(),
  };
}

export class SchemeService {
  static async createScheme(orgId: string | null, userId: string, data: any) {
    let targetOrgId = orgId;
    if (!targetOrgId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetOrgId)) {
      targetOrgId = '20000000-0000-0000-0000-000000000001';
    }
    let targetUserId: string | null = userId;
    if (!targetUserId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId)) {
      targetUserId = null;
    }
    const title = data.title || data.name || 'Untitled Scheme';
    const providerName = data.providerName || data.provider || data.orgName || data.department || 'KnotNex Foundation';
    const type = data.type || 'NGO';
    const category = data.category || 'Welfare';
    const description = data.description || data.desc || 'Scheme details and welfare benefits for community members.';
    const grantAmount = data.grantAmount || data.value || (data.fundingAmount ? `₹${data.fundingAmount}` : null);
    const fundingAmount = data.fundingAmount ? Number(data.fundingAmount) : null;
    const processSteps = JSON.stringify(data.processSteps || data.applicationSteps || data.howToApply || []);
    const faqs = JSON.stringify(data.faqs || []);
    const supportEmail = data.supportEmail || data.emailSupport || null;
    const supportPhone = data.supportPhone || data.helpline || null;
    const coverUrl = data.coverUrl || data.bannerUrl || null;
    const region = data.region || 'Pan India';
    const metadata = JSON.stringify(data.metadata || {});
    const initialStatus = data.status || SchemeStatus.PENDING_VERIFICATION;

    try {
      const res = await query(
        `INSERT INTO schemes (
          org_id, created_by, title, provider_name, type, category,
          description, eligibility_criteria, benefits, documents_required,
          application_deadline, official_portal_url, status,
          grant_amount, funding_amount, process_steps, faqs, support_email, support_phone,
          cover_url, region, metadata, is_verified, approval_status, submitted_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
          $20, $21, $22, $23, $24, NOW()
        ) RETURNING *`,
        [
          targetOrgId,
          targetUserId,
          title,
          providerName,
          type,
          category,
          description,
          data.eligibilityCriteria || (data.eligibility ? [data.eligibility] : []),
          data.benefits || [],
          data.documentsRequired || data.requirements || data.documents || [],
          data.applicationDeadline || data.deadline || null,
          data.officialPortalUrl || data.portalUrl || null,
          'draft',
          grantAmount,
          fundingAmount,
          processSteps,
          faqs,
          supportEmail,
          supportPhone,
          coverUrl,
          region,
          metadata,
          false,
          'PENDING_APPROVAL',
        ]
      );

      const created = res.rows[0];
      await query(
        `INSERT INTO content_moderation_history (
          content_id, content_type, org_id, admin_id, previous_status, new_status, action, admin_feedback
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [created.id, 'scheme', targetOrgId, targetUserId, 'DRAFT', 'PENDING_APPROVAL', 'submit', 'Scheme created and submitted for admin review']
      ).catch(() => {});
      inMemorySchemes.unshift(created);
      return formatSchemeResponse(created);
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        logger.warn('[SchemeService] DB query failed, storing scheme in-memory', dbErr.message);
        const newScheme = {
          id: `sch-${Date.now()}`,
          org_id: orgId,
          created_by: userId,
          title,
          provider_name: providerName,
          type,
          category,
          description,
          eligibility_criteria: data.eligibilityCriteria || (data.eligibility ? [data.eligibility] : []),
          benefits: data.benefits || [],
          documents_required: data.documentsRequired || data.requirements || data.documents || [],
          application_deadline: data.applicationDeadline || data.deadline || null,
          official_portal_url: data.officialPortalUrl || data.portalUrl || null,
          grant_amount: grantAmount,
          funding_amount: fundingAmount,
          process_steps: data.processSteps || data.applicationSteps || [],
          faqs: data.faqs || [],
          support_email: supportEmail,
          support_phone: supportPhone,
          cover_url: coverUrl,
          region,
          metadata: data.metadata || {},
          status: initialStatus,
          is_verified: initialStatus === SchemeStatus.ACTIVE,
          applications_count: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        inMemorySchemes.unshift(newScheme);
        return formatSchemeResponse(newScheme);
      }
      throw dbErr;
    }
  }

  static async listSchemes(params: {
    page?: any;
    limit?: any;
    type?: string;
    category?: string;
    status?: string;
    orgId?: string;
    org_id?: string;
    search?: string;
  }) {
    const { page, limit, offset } = getPagination(params);

    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    const targetOrgId = params.orgId || params.org_id;
    if (targetOrgId) {
      conditions.push(`s.org_id = $${idx++}`);
      values.push(targetOrgId);
    }
    if (params.type) {
      conditions.push(`s.type = $${idx++}`);
      values.push(params.type);
    }
    if (params.category) {
      conditions.push(`s.category = $${idx++}`);
      values.push(params.category);
    }
    if (params.status) {
      conditions.push(`s.status = $${idx++}`);
      values.push(params.status);
    } else if (!targetOrgId) {
      // Public User App listing: STRICTLY enforce admin-approved schemes only
      conditions.push(`((s.approval_status = 'APPROVED' OR (s.approval_status IS NULL AND s.is_verified = true)) AND s.status = 'active')`);
    }
    if (params.search) {
      conditions.push(`(s.title ILIKE $${idx} OR s.description ILIKE $${idx} OR s.provider_name ILIKE $${idx})`);
      values.push(`%${params.search}%`);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    try {
      const countRes = await query(`SELECT COUNT(*) FROM schemes s ${whereClause}`, values);
      const total = parseInt(countRes.rows[0].count, 10);

      const schemesRes = await query(
        `SELECT s.*, o.name as org_name, o.logo_url as org_logo,
                COALESCE((SELECT COUNT(*) FROM scheme_applications sa WHERE sa.scheme_id = s.id), 0) AS applications_count
         FROM schemes s
         LEFT JOIN organizations o ON s.org_id = o.id
         ${whereClause}
         ORDER BY s.created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, limit, offset]
      );

      const formatted = schemesRes.rows.map(r => formatSchemeResponse(r));
      return buildPaginatedResult(formatted, total, page, limit);
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        logger.warn('[SchemeService] DB unreachable, returning in-memory schemes');
        let filtered = [...inMemorySchemes];
        if (targetOrgId) filtered = filtered.filter(s => s.org_id === targetOrgId);
        if (params.status) {
          filtered = filtered.filter(s => s.status === params.status);
        } else if (!targetOrgId) {
          filtered = filtered.filter(s => s.status === 'active');
        }
        const formatted = filtered.map(s => formatSchemeResponse(s));
        return buildPaginatedResult(formatted, filtered.length, page, limit);
      }
      throw dbErr;
    }
  }

  static async getSchemeById(id: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
    if (!isUuid) {
      const found = inMemorySchemes.find(s => String(s.id) === String(id));
      return found ? formatSchemeResponse(found) : null;
    }
    try {
      const res = await query(
        `SELECT s.*, o.name as org_name, o.logo_url as org_logo,
                COALESCE((SELECT COUNT(*) FROM scheme_applications sa WHERE sa.scheme_id = s.id), 0) AS applications_count
         FROM schemes s
         LEFT JOIN organizations o ON s.org_id = o.id
         WHERE s.id = $1`,
        [id]
      );
      return res.rows[0] ? formatSchemeResponse(res.rows[0]) : null;
    } catch (dbErr: any) {
      const found = inMemorySchemes.find(s => String(s.id) === String(id));
      return found ? formatSchemeResponse(found) : null;
    }
  }

  static async updateScheme(id: string, data: any, userId?: string) {
    const existing = await this.getSchemeById(id);
    if (!existing) throw new Error('Scheme not found');

    // If scheme is already approved/published, creating an edit creates a revision for admin review
    if (existing.is_verified && existing.status !== 'rejected') {
      const revision = await ContentRevisionService.createRevision('scheme', id, existing.org_id, data, userId);
      return {
        ...existing,
        has_pending_revision: true,
        pending_revision_id: revision.id,
        message: 'Scheme updates submitted for Admin re-verification. Existing version remains active.',
      };
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
    if (!isUuid) {
      const sIdx = inMemorySchemes.findIndex(s => String(s.id) === String(id));
      if (sIdx !== -1) {
        inMemorySchemes[sIdx] = { ...inMemorySchemes[sIdx], ...data, status: 'pending_verification', is_verified: false, updated_at: new Date().toISOString() };
        return formatSchemeResponse(inMemorySchemes[sIdx]);
      }
      return null;
    }
    const allowed = [
      'title', 'provider_name', 'type', 'category', 'description',
      'eligibility_criteria', 'benefits', 'documents_required',
      'application_deadline', 'official_portal_url', 'status',
      'grant_amount', 'funding_amount', 'support_email', 'support_phone',
      'cover_url', 'region', 'is_verified', 'process_steps', 'faqs'
    ];

    const jsonbFields = ['process_steps', 'faqs', 'metadata'];

    const fields: string[] = [];
    const values: any[] = [id];
    let idx = 2;

    for (const key of allowed) {
      const camel = key.replace(/_([a-z])/g, g => g[1].toUpperCase());
      const val = data[camel] !== undefined ? data[camel] : data[key];
      if (val !== undefined) {
        fields.push(`${key} = $${idx++}`);
        if (jsonbFields.includes(key)) {
          values.push(typeof val === 'string' ? val : JSON.stringify(val));
        } else {
          values.push(val);
        }
      }
    }

    fields.push(`status = 'pending_verification'`);
    fields.push(`is_verified = false`);
    fields.push(`rejection_reason = NULL`);
    fields.push('updated_at = NOW()');

    try {
      const res = await query(
        `UPDATE schemes SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
        values
      );
      return formatSchemeResponse(res.rows[0]);
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        const sIdx = inMemorySchemes.findIndex(s => s.id === id);
        if (sIdx !== -1) {
          inMemorySchemes[sIdx] = { ...inMemorySchemes[sIdx], ...data, status: 'pending_verification', is_verified: false, updated_at: new Date().toISOString() };
          return formatSchemeResponse(inMemorySchemes[sIdx]);
        }
      }
      throw dbErr;
    }
  }

  static async deleteScheme(id: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
    if (!isUuid) {
      const idx = inMemorySchemes.findIndex(s => String(s.id) === String(id));
      if (idx !== -1) inMemorySchemes.splice(idx, 1);
      return { success: true };
    }
    try {
      await query(`DELETE FROM schemes WHERE id = $1`, [id]);
      return { success: true };
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        const idx = inMemorySchemes.findIndex(s => s.id === id);
        if (idx !== -1) inMemorySchemes.splice(idx, 1);
        return { success: true };
      }
      throw dbErr;
    }
  }

  static async applyScheme(schemeId: string, applicantId: string, data: any) {
    const documentUrls = data.documentUrls || (data.documentUrl ? [data.documentUrl] : []);
    const notes = data.applicantNotes || data.notes || '';
    const requestedAmount = data.requestedAmount || null;
    const contactPerson = data.contactPerson || null;
    const orgType = data.orgType || null;
    const metadata = JSON.stringify(data.metadata || {});

    try {
      const res = await query(
        `INSERT INTO scheme_applications (
          scheme_id, applicant_id, document_urls, applicant_notes,
          stage, status, requested_amount, contact_person, org_type, metadata
        ) VALUES ($1, $2, $3, $4, 'Under Review', 'under_review', $5, $6, $7, $8)
        ON CONFLICT (scheme_id, applicant_id) DO UPDATE SET
          document_urls = EXCLUDED.document_urls,
          applicant_notes = EXCLUDED.applicant_notes,
          updated_at = NOW()
        RETURNING *`,
        [schemeId, applicantId, documentUrls, notes, requestedAmount, contactPerson, orgType, metadata]
      );

      // Async email confirmation
      Promise.all([
        query(`SELECT email, full_name FROM users WHERE id = $1 LIMIT 1`, [applicantId]),
        query(`SELECT s.title, o.name as org_name FROM schemes s LEFT JOIN organizations o ON s.org_id = o.id WHERE s.id = $1 LIMIT 1`, [schemeId]),
      ]).then(([uRes, sRes]) => {
        const u = uRes.rows[0];
        const s = sRes.rows[0];
        if (u?.email) {
          EmailService.sendSchemeApplicationConfirmation(
            u.email,
            u.full_name || '',
            s?.title || 'Welfare Scheme',
            s?.org_name || 'Knotnex Partner Organization'
          ).catch((err: any) => {
            logger.warn('[SchemeService] Scheme application email failed', { error: err.message });
          });
        }
      }).catch(() => {});

      return res.rows[0];
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        const app = {
          id: `sapp-${Date.now()}`,
          scheme_id: schemeId,
          applicant_id: applicantId,
          document_urls: documentUrls,
          applicant_notes: notes,
          stage: 'Under Review',
          status: 'under_review',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        inMemorySchemeApps.unshift(app);
        return app;
      }
      throw dbErr;
    }
  }

  static async listApplicationsForScheme(schemeId: string) {
    try {
      const res = await query(
        `SELECT sa.*, u.full_name as applicant_name, u.email as applicant_email, u.avatar_url as applicant_avatar
         FROM scheme_applications sa
         JOIN users u ON sa.applicant_id = u.id
         WHERE sa.scheme_id = $1
         ORDER BY sa.created_at DESC`,
        [schemeId]
      );
      return res.rows;
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        return inMemorySchemeApps.filter(a => a.scheme_id === schemeId);
      }
      throw dbErr;
    }
  }

  static async applyForScheme(schemeId: string, applicantId: string, data: any) {
    return this.applyScheme(schemeId, applicantId, data);
  }

  static async listApplications(schemeId: string) {
    return this.listApplicationsForScheme(schemeId);
  }

  static async getApplicationById(appId: string) {
    try {
      const res = await query(
        `SELECT sa.*, u.full_name as applicant_name, u.email as applicant_email, u.avatar_url as applicant_avatar
         FROM scheme_applications sa
         JOIN users u ON sa.applicant_id = u.id
         WHERE sa.id = $1`,
        [appId]
      );
      return res.rows[0] || null;
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        return inMemorySchemeApps.find(a => a.id === appId) || null;
      }
      throw dbErr;
    }
  }

  static async getOrgSchemeApplications(orgId: string) {
    try {
      const res = await query(
        `SELECT sa.*, s.title as scheme_title, u.full_name as applicant_name, u.email as applicant_email
         FROM scheme_applications sa
         JOIN schemes s ON sa.scheme_id = s.id
         JOIN users u ON sa.applicant_id = u.id
         WHERE s.org_id = $1
         ORDER BY sa.created_at DESC`,
        [orgId]
      );
      return res.rows;
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        return inMemorySchemeApps;
      }
      throw dbErr;
    }
  }

  static async updateApplicationStatus(arg1: string, arg2: string, arg3?: string, arg4?: string, arg5?: string) {
    let appId: string;
    let status: string;
    let stage: string | undefined;
    let reviewerNotes: string | undefined;

    if (arg5 !== undefined) {
      // (schemeId, appId, status, stage, reviewerNotes)
      appId = arg2;
      status = arg3!;
      stage = arg4;
      reviewerNotes = arg5;
    } else {
      // (appId, status, stage, reviewerNotes)
      appId = arg1;
      status = arg2;
      stage = arg3;
      reviewerNotes = arg4;
    }

    const fields = ['status = $1', 'updated_at = NOW()'];
    const values: any[] = [status, appId];
    let idx = 3;

    if (stage) {
      fields.push(`stage = $${idx++}`);
      values.push(stage);
    }
    if (reviewerNotes) {
      fields.push(`reviewer_notes = $${idx++}`);
      values.push(reviewerNotes);
    }

    try {
      const res = await query(
        `UPDATE scheme_applications SET ${fields.join(', ')} WHERE id = $2 RETURNING *`,
        values
      );

      // Async email notification of status change
      query(`
        SELECT u.email, u.full_name, s.title as scheme_title, o.name as org_name
        FROM scheme_applications sa
        JOIN users u ON sa.applicant_id = u.id
        JOIN schemes s ON sa.scheme_id = s.id
        LEFT JOIN organizations o ON s.org_id = o.id
        WHERE sa.id = $1
      `, [appId]).then((detailsRes) => {
        const d = detailsRes.rows[0];
        if (d?.email) {
          EmailService.sendSchemeApplicationStatusUpdate(
            d.email,
            d.full_name || '',
            d.scheme_title || 'Welfare Scheme',
            d.org_name || 'Organization',
            stage || status,
            reviewerNotes
          ).catch((err: any) => {
            logger.warn('[SchemeService] Scheme status update email failed', { error: err.message });
          });
        }
      }).catch(() => {});

      return res.rows[0];
    } catch (dbErr: any) {
      if (config.env === 'development' || !config.isProduction) {
        const app = inMemorySchemeApps.find(a => a.id === appId);
        if (app) {
          app.status = status;
          if (stage) app.stage = stage;
          if (reviewerNotes) app.reviewer_notes = reviewerNotes;
          return app;
        }
      }
      throw dbErr;
    }
  }

  static async saveScheme(userId: string, schemeId: string) {
    try {
      await query(
        `INSERT INTO saved_items (user_id, item_id, item_type)
         VALUES ($1, $2, 'scheme')
         ON CONFLICT (user_id, item_id, item_type) DO NOTHING`,
        [userId, schemeId]
      );
    } catch (_) {}
    return { saved: true };
  }

  static async unsaveScheme(userId: string, schemeId: string) {
    try {
      await query(
        `DELETE FROM saved_items WHERE user_id = $1 AND item_id = $2 AND item_type = 'scheme'`,
        [userId, schemeId]
      );
    } catch (_) {}
    return { saved: false };
  }
}
