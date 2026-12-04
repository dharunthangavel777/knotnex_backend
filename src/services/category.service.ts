import { query, getClient } from '../config/database';
import { logger } from '../config/logger';

export const MODULE_KEYS = [
  'user_app',
  'org_dashboard',
  'events',
  'careers',
  'schemes',
  'needs',
  'volunteers',
  'applications',
  'analytics',
  'org_profile',
  'campaigns',
  'achievements',
  'tickets',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export type PermissionAction =
  | 'can_view'
  | 'can_create'
  | 'can_edit'
  | 'can_delete'
  | 'can_submit'
  | 'can_publish'
  | 'can_manage_applications'
  | 'can_view_analytics';

export interface ModulePermissionInput {
  moduleKey: string;
  canView?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canSubmit?: boolean;
  canPublish?: boolean;
  canManageApplications?: boolean;
  canViewAnalytics?: boolean;
}

export interface ModulePermissionDTO {
  moduleKey: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canSubmit: boolean;
  canPublish: boolean;
  canManageApplications: boolean;
  canViewAnalytics: boolean;
  allowed: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuidOrNull(value?: string | null): string | null {
  if (!value) return null;
  return UUID_REGEX.test(value) ? value : null;
}

function normalizeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function formatPermissionRow(row: any): ModulePermissionDTO {
  const canView = Boolean(row.can_view);
  const canCreate = Boolean(row.can_create);
  const canEdit = Boolean(row.can_edit);
  const canDelete = Boolean(row.can_delete);
  const canSubmit = Boolean(row.can_submit);
  const canPublish = Boolean(row.can_publish);
  const canManageApplications = Boolean(row.can_manage_applications);
  const canViewAnalytics = Boolean(row.can_view_analytics);

  return {
    moduleKey: row.module_key,
    canView,
    canCreate,
    canEdit,
    canDelete,
    canSubmit,
    canPublish,
    canManageApplications,
    canViewAnalytics,
    allowed: canView || canCreate || canEdit || canSubmit || canManageApplications || canViewAnalytics,
  };
}

export class CategoryService {
  static async recordApprovalLog(params: {
    entityType: 'user_category' | 'need' | 'org_verification';
    entityId: string;
    action: string;
    previousStatus?: string | null;
    newStatus?: string | null;
    actorId?: string | null;
    remarks?: string | null;
    metadata?: Record<string, any>;
  }) {
    const actorUuid = normalizeUuidOrNull(params.actorId);
    const entityUuid = normalizeUuidOrNull(params.entityId);
    if (!entityUuid) return;

    try {
      await query(
        `INSERT INTO admin_approval_logs (
          entity_type, entity_id, action, previous_status, new_status, actor_id, remarks, metadata
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          params.entityType,
          entityUuid,
          params.action,
          params.previousStatus || null,
          params.newStatus || null,
          actorUuid,
          params.remarks || null,
          JSON.stringify(params.metadata || {}),
        ]
      );

      await query(
        `INSERT INTO audit_logs (actor_id, action, target_entity, target_id, details)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          actorUuid,
          `${params.entityType}.${params.action}`,
          params.entityType,
          entityUuid,
          JSON.stringify({
            previousStatus: params.previousStatus || null,
            newStatus: params.newStatus || null,
            remarks: params.remarks || null,
            ...(params.metadata || {}),
          }),
        ]
      ).catch(() => {});
    } catch (err: any) {
      logger.warn('[CategoryService.recordApprovalLog] Audit log warning', { error: err.message });
    }
  }

  static async getPermissionsForCategory(categoryId: string): Promise<Record<string, ModulePermissionDTO>> {
    const res = await query(
      `SELECT * FROM category_permissions WHERE category_id = $1 ORDER BY module_key ASC`,
      [categoryId]
    );
    const map: Record<string, ModulePermissionDTO> = {};
    for (const row of res.rows) {
      map[row.module_key] = formatPermissionRow(row);
    }
    return map;
  }

  private static hydrateCategory(row: any, permissionsMap: Record<string, ModulePermissionDTO>) {
    const permissionsList = Object.values(permissionsMap);
    const allowedModules = permissionsList.filter((p) => p.canView).map((p) => p.moduleKey);
    const blockedModules = MODULE_KEYS.filter((k) => !permissionsMap[k]?.canView);

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      shortLabel: row.short_label || row.name,
      description: row.description || '',
      examples: Array.isArray(row.examples) ? row.examples : [],
      icon: row.icon || 'category',
      accountType: row.account_type,
      status: row.status,
      requiresVerification: Boolean(row.requires_verification),
      requiresAdminApproval: Boolean(row.requires_admin_approval),
      canAccessOrgDashboard: Boolean(row.can_access_org_dashboard),
      isSystem: Boolean(row.is_system),
      displayOrder: Number(row.display_order || 0),
      userCount: Number(row.user_count || 0),
      orgCount: Number(row.org_count || 0),
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      permissions: permissionsMap,
      permissionsList,
      allowedModules,
      blockedModules,
    };
  }

  static async listPublishedCategories(accountType?: string) {
    const params: any[] = [];
    let filterSql = `WHERE uc.status = 'PUBLISHED'`;
    if (accountType) {
      params.push(accountType.toUpperCase().trim());
      filterSql += ` AND uc.account_type = $${params.length}`;
    }

    const res = await query(
      `SELECT uc.* FROM user_categories uc ${filterSql} ORDER BY uc.display_order ASC, uc.created_at ASC`,
      params
    );

    if (res.rows.length === 0) return [];

    const catIds = res.rows.map((r: any) => r.id);
    const permRes = await query(
      `SELECT * FROM category_permissions WHERE category_id = ANY($1::uuid[])`,
      [catIds]
    );

    const byCat: Record<string, Record<string, ModulePermissionDTO>> = {};
    for (const p of permRes.rows) {
      if (!byCat[p.category_id]) byCat[p.category_id] = {};
      byCat[p.category_id][p.module_key] = formatPermissionRow(p);
    }

    return res.rows.map((row: any) => this.hydrateCategory(row, byCat[row.id] || {}));
  }

  static async listAllCategoriesAdmin() {
    const res = await query(
      `SELECT uc.*,
              (SELECT COUNT(*)::int FROM users u WHERE u.user_category_id = uc.id) AS user_count,
              (SELECT COUNT(*)::int FROM organizations o WHERE o.user_category_id = uc.id) AS org_count
       FROM user_categories uc
       ORDER BY uc.display_order ASC, uc.created_at ASC`
    );

    if (res.rows.length === 0) return [];

    const catIds = res.rows.map((r: any) => r.id);
    const permRes = await query(
      `SELECT * FROM category_permissions WHERE category_id = ANY($1::uuid[])`,
      [catIds]
    );

    const byCat: Record<string, Record<string, ModulePermissionDTO>> = {};
    for (const p of permRes.rows) {
      if (!byCat[p.category_id]) byCat[p.category_id] = {};
      byCat[p.category_id][p.module_key] = formatPermissionRow(p);
    }

    return res.rows.map((row: any) => this.hydrateCategory(row, byCat[row.id] || {}));
  }

  static async getCategoryByIdOrCode(idOrCode: string) {
    const isUuid = UUID_REGEX.test(idOrCode);
    const res = await query(
      isUuid
        ? `SELECT uc.*,
                  (SELECT COUNT(*)::int FROM users u WHERE u.user_category_id = uc.id) AS user_count,
                  (SELECT COUNT(*)::int FROM organizations o WHERE o.user_category_id = uc.id) AS org_count
           FROM user_categories uc WHERE uc.id = $1 LIMIT 1`
        : `SELECT uc.*,
                  (SELECT COUNT(*)::int FROM users u WHERE u.user_category_id = uc.id) AS user_count,
                  (SELECT COUNT(*)::int FROM organizations o WHERE o.user_category_id = uc.id) AS org_count
           FROM user_categories uc WHERE UPPER(uc.code) = UPPER($1) LIMIT 1`,
      [idOrCode]
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const perms = await this.getPermissionsForCategory(row.id);
    return this.hydrateCategory(row, perms);
  }

  static async createCategory(
    input: {
      code?: string;
      name: string;
      shortLabel?: string;
      description?: string;
      examples?: string[];
      icon?: string;
      accountType: 'USER' | 'ORGANIZATION';
      status?: 'DRAFT' | 'PUBLISHED' | 'DISABLED';
      requiresVerification?: boolean;
      requiresAdminApproval?: boolean;
      canAccessOrgDashboard?: boolean;
      displayOrder?: number;
      permissions?: ModulePermissionInput[] | Record<string, any>;
    },
    actorId?: string | null
  ) {
    const code = normalizeCode(input.code || input.name);
    if (!code) {
      throw Object.assign(new Error('Valid category code or name is required'), { statusCode: 400 });
    }

    const existing = await query(`SELECT id FROM user_categories WHERE UPPER(code) = $1 LIMIT 1`, [code]);
    if (existing.rows.length > 0) {
      throw Object.assign(new Error(`Category code "${code}" already exists`), { statusCode: 409 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      const actorUuid = normalizeUuidOrNull(actorId);
      const status = input.status || 'DRAFT';
      const publishedAt = status === 'PUBLISHED' ? new Date() : null;

      const insertRes = await client.query(
        `INSERT INTO user_categories (
          code, name, short_label, description, examples, icon, account_type,
          status, requires_verification, requires_admin_approval, can_access_org_dashboard,
          is_system, display_order, created_by, updated_by, published_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, FALSE, $12, $13, $13, $14)
        RETURNING *`,
        [
          code,
          input.name.trim(),
          (input.shortLabel || input.name).trim(),
          input.description || '',
          JSON.stringify(Array.isArray(input.examples) ? input.examples : []),
          input.icon || (input.accountType === 'ORGANIZATION' ? 'corporate_fare' : 'person'),
          input.accountType || 'USER',
          status,
          Boolean(input.requiresVerification),
          Boolean(input.requiresAdminApproval),
          Boolean(input.canAccessOrgDashboard),
          Number(input.displayOrder ?? 10),
          actorUuid,
          publishedAt,
        ]
      );

      const category = insertRes.rows[0];
      await this.upsertPermissionsTx(client, category.id, input.permissions);

      await client.query('COMMIT');

      await this.recordApprovalLog({
        entityType: 'user_category',
        entityId: category.id,
        action: 'create',
        previousStatus: null,
        newStatus: category.status,
        actorId,
        remarks: `Created category ${category.name} (${category.code})`,
      });

      return await this.getCategoryByIdOrCode(category.id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async updateCategory(
    id: string,
    input: {
      name?: string;
      shortLabel?: string;
      description?: string;
      examples?: string[];
      icon?: string;
      accountType?: 'USER' | 'ORGANIZATION';
      requiresVerification?: boolean;
      requiresAdminApproval?: boolean;
      canAccessOrgDashboard?: boolean;
      displayOrder?: number;
      permissions?: ModulePermissionInput[] | Record<string, any>;
    },
    actorId?: string | null
  ) {
    const existing = await this.getCategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');
      const actorUuid = normalizeUuidOrNull(actorId);

      await client.query(
        `UPDATE user_categories
         SET name = COALESCE($1, name),
             short_label = COALESCE($2, short_label),
             description = COALESCE($3, description),
             examples = COALESCE($4::jsonb, examples),
             icon = COALESCE($5, icon),
             account_type = COALESCE($6, account_type),
             requires_verification = COALESCE($7, requires_verification),
             requires_admin_approval = COALESCE($8, requires_admin_approval),
             can_access_org_dashboard = COALESCE($9, can_access_org_dashboard),
             display_order = COALESCE($10, display_order),
             updated_by = $11,
             updated_at = NOW()
         WHERE id = $12`,
        [
          input.name?.trim() ?? null,
          input.shortLabel?.trim() ?? null,
          input.description ?? null,
          input.examples ? JSON.stringify(input.examples) : null,
          input.icon ?? null,
          input.accountType ?? null,
          input.requiresVerification ?? null,
          input.requiresAdminApproval ?? null,
          input.canAccessOrgDashboard ?? null,
          input.displayOrder ?? null,
          actorUuid,
          existing.id,
        ]
      );

      if (input.permissions) {
        await this.upsertPermissionsTx(client, existing.id, input.permissions);
      }

      await client.query('COMMIT');

      await this.recordApprovalLog({
        entityType: 'user_category',
        entityId: existing.id,
        action: 'update',
        previousStatus: existing.status,
        newStatus: existing.status,
        actorId,
        remarks: `Updated category configuration & permissions for ${existing.code}`,
      });

      return await this.getCategoryByIdOrCode(existing.id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private static async upsertPermissionsTx(
    client: any,
    categoryId: string,
    permissions?: ModulePermissionInput[] | Record<string, any>
  ) {
    if (!permissions) return;

    const entries: ModulePermissionInput[] = Array.isArray(permissions)
      ? permissions
      : Object.entries(permissions).map(([moduleKey, val]: [string, any]) => ({
          moduleKey,
          canView: val?.canView ?? val?.can_view ?? false,
          canCreate: val?.canCreate ?? val?.can_create ?? false,
          canEdit: val?.canEdit ?? val?.can_edit ?? false,
          canDelete: val?.canDelete ?? val?.can_delete ?? false,
          canSubmit: val?.canSubmit ?? val?.can_submit ?? false,
          canPublish: val?.canPublish ?? val?.can_publish ?? false,
          canManageApplications: val?.canManageApplications ?? val?.can_manage_applications ?? false,
          canViewAnalytics: val?.canViewAnalytics ?? val?.can_view_analytics ?? false,
        }));

    for (const p of entries) {
      if (!p.moduleKey) continue;
      await client.query(
        `INSERT INTO category_permissions (
          category_id, module_key, can_view, can_create, can_edit, can_delete,
          can_submit, can_publish, can_manage_applications, can_view_analytics, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
        ON CONFLICT (category_id, module_key) DO UPDATE SET
          can_view = EXCLUDED.can_view,
          can_create = EXCLUDED.can_create,
          can_edit = EXCLUDED.can_edit,
          can_delete = EXCLUDED.can_delete,
          can_submit = EXCLUDED.can_submit,
          can_publish = EXCLUDED.can_publish,
          can_manage_applications = EXCLUDED.can_manage_applications,
          can_view_analytics = EXCLUDED.can_view_analytics,
          updated_at = NOW()`,
        [
          categoryId,
          p.moduleKey,
          Boolean(p.canView),
          Boolean(p.canCreate),
          Boolean(p.canEdit),
          Boolean(p.canDelete),
          Boolean(p.canSubmit),
          Boolean(p.canPublish),
          Boolean(p.canManageApplications),
          Boolean(p.canViewAnalytics),
        ]
      );
    }
  }

  static async publishCategory(id: string, actorId?: string | null) {
    const existing = await this.getCategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }

    await query(
      `UPDATE user_categories
       SET status = 'PUBLISHED', published_at = NOW(), updated_by = $1, updated_at = NOW()
       WHERE id = $2`,
      [normalizeUuidOrNull(actorId), existing.id]
    );

    await this.recordApprovalLog({
      entityType: 'user_category',
      entityId: existing.id,
      action: 'publish',
      previousStatus: existing.status,
      newStatus: 'PUBLISHED',
      actorId,
      remarks: `Published category ${existing.name}`,
    });

    return await this.getCategoryByIdOrCode(existing.id);
  }

  static async disableCategory(id: string, actorId?: string | null, reason?: string) {
    const existing = await this.getCategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }

    if (existing.code === 'GENERAL_USER' || existing.code === 'KNOTNEX_ORG') {
      throw Object.assign(
        new Error('Core default system categories cannot be disabled'),
        { statusCode: 400 }
      );
    }

    await query(
      `UPDATE user_categories
       SET status = 'DISABLED', updated_by = $1, updated_at = NOW()
       WHERE id = $2`,
      [normalizeUuidOrNull(actorId), existing.id]
    );

    await this.recordApprovalLog({
      entityType: 'user_category',
      entityId: existing.id,
      action: 'disable',
      previousStatus: existing.status,
      newStatus: 'DISABLED',
      actorId,
      remarks: reason || `Disabled category ${existing.name}`,
    });

    return await this.getCategoryByIdOrCode(existing.id);
  }

  static async deleteCategory(id: string, actorId?: string | null) {
    const existing = await this.getCategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }

    if (existing.isSystem) {
      throw Object.assign(new Error('System categories cannot be deleted'), { statusCode: 400 });
    }

    if (existing.userCount > 0 || existing.orgCount > 0) {
      throw Object.assign(
        new Error('Cannot delete category while active users or organizations are assigned to it'),
        { statusCode: 409 }
      );
    }

    await query(`DELETE FROM user_categories WHERE id = $1`, [existing.id]);

    await this.recordApprovalLog({
      entityType: 'user_category',
      entityId: existing.id,
      action: 'delete',
      previousStatus: existing.status,
      newStatus: 'DELETED',
      actorId,
      remarks: `Deleted custom category ${existing.name} (${existing.code})`,
    });

    return { deleted: true, id: existing.id };
  }

  /**
   * Assigns a category to a user and optionally their organization cleanly with audit ledger.
   */
  static async assignCategory(params: {
    userId: string;
    categoryIdOrCode: string;
    orgId?: string | null;
    verificationRequestId?: string | null;
    assignmentStatus?: 'ACTIVE' | 'PENDING_VERIFICATION';
    assignedBy?: string | null;
    remarks?: string | null;
  }) {
    const cat = await this.getCategoryByIdOrCode(params.categoryIdOrCode);
    if (!cat) {
      throw Object.assign(new Error(`User category "${params.categoryIdOrCode}" not found`), { statusCode: 404 });
    }

    const status = params.assignmentStatus || 'ACTIVE';
    const assignedByUuid = normalizeUuidOrNull(params.assignedBy);

    if (status === 'ACTIVE') {
      await query(
        `UPDATE users SET user_category_id = $1, user_category_code = $2, updated_at = NOW() WHERE id = $3`,
        [cat.id, cat.code, params.userId]
      );
      if (params.orgId) {
        await query(
          `UPDATE organizations SET user_category_id = $1, user_category_code = $2, updated_at = NOW() WHERE id = $3`,
          [cat.id, cat.code, params.orgId]
        );
      }
      await query(
        `UPDATE user_category_assignments
         SET assignment_status = 'REVOKED'
         WHERE user_id = $1 AND assignment_status = 'ACTIVE'`,
        [params.userId]
      ).catch(() => {});
    }

    await query(
      `INSERT INTO user_category_assignments (
        user_id, category_id, org_id, verification_request_id, assignment_status, assigned_by, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        params.userId,
        cat.id,
        params.orgId || null,
        params.verificationRequestId || null,
        status,
        assignedByUuid,
        JSON.stringify({ categoryCode: cat.code, remarks: params.remarks || null }),
      ]
    ).catch((err) => logger.warn('[CategoryService.assignCategory] Ledger insert notice', { error: err.message }));

    await this.recordApprovalLog({
      entityType: 'user_category',
      entityId: cat.id,
      action: 'assign_category',
      previousStatus: null,
      newStatus: status,
      actorId: params.assignedBy,
      remarks: params.remarks || `Assigned ${cat.code} to user ${params.userId}`,
      metadata: { userId: params.userId, orgId: params.orgId || null, categoryCode: cat.code },
    });

    return cat;
  }

  /**
   * Resolves the authoritative category & permission matrix for an authenticated user/org.
   * Never trusts client-supplied permissions or roles.
   */
  static async resolveEffectiveAccess(user: {
    id: string;
    role?: string;
    orgId?: string | null;
    isVerified?: boolean;
  }) {
    const roleLower = (user.role || 'user').toLowerCase();
    if (roleLower === 'admin') {
      const fullPerms: Record<string, ModulePermissionDTO> = {};
      for (const m of MODULE_KEYS) {
        fullPerms[m] = {
          moduleKey: m,
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: true,
          canSubmit: true,
          canPublish: true,
          canManageApplications: true,
          canViewAnalytics: true,
          allowed: true,
        };
      }
      return {
        isAdmin: true,
        role: 'admin',
        canAccessOrgDashboard: true,
        isOrgVerified: true,
        category: {
          id: null,
          code: 'PLATFORM_ADMIN',
          name: 'Platform Administrator',
          accountType: 'ADMIN',
          status: 'PUBLISHED',
          canAccessOrgDashboard: true,
        },
        organization: null,
        permissions: fullPerms,
        allowedModules: [...MODULE_KEYS],
        blockedModules: [],
      };
    }

    // Look up authoritative DB user + owned/member organization + assigned subcategory/category
    let userRes: any = await query(
      `SELECT u.id, u.email, u.full_name, u.role, u.is_verified, u.is_banned,
              u.user_category_id, u.user_category_code,
              u.user_group_id, u.user_subcategory_id, u.user_subcategory_code
       FROM users u
       WHERE u.id = $1 LIMIT 1`,
      [user.id]
    ).catch(() => null);

    if (!userRes) {
      userRes = await query(
        `SELECT u.id, u.email, u.full_name, u.role, u.is_verified, u.is_banned,
                u.user_category_id, u.user_category_code
         FROM users u
         WHERE u.id = $1 LIMIT 1`,
        [user.id]
      ).catch(() => ({ rows: [] }));
    }

    const dbUser = userRes.rows[0];

    let org: any = null;
    let orgQueryRes: any = await query(
      `SELECT o.id, o.name, o.slug, o.type, o.is_verified, o.verification_status,
              o.user_category_id, o.user_category_code,
              o.user_group_id, o.user_subcategory_id, o.user_subcategory_code
       FROM organizations o
       WHERE o.owner_id = $1
          OR EXISTS (SELECT 1 FROM org_team_members m WHERE m.org_id = o.id AND m.user_id = $1)
       ORDER BY (o.owner_id = $1) DESC, o.created_at DESC
       LIMIT 1`,
      [user.id]
    ).catch(() => null);

    if (!orgQueryRes) {
      orgQueryRes = await query(
        `SELECT o.id, o.name, o.slug, o.type, o.is_verified, o.verification_status,
                o.user_category_id, o.user_category_code
         FROM organizations o
         WHERE o.owner_id = $1
         ORDER BY o.created_at DESC
         LIMIT 1`,
        [user.id]
      ).catch(() => ({ rows: [] }));
    }

    if (orgQueryRes.rows.length > 0) {
      org = orgQueryRes.rows[0];
    }

    const effectiveRole = (dbUser?.role || user.role || 'user').toLowerCase();
    const isOrgRole = effectiveRole === 'organization' && Boolean(org) && Boolean(org.is_verified) && !dbUser?.is_banned;

    // ─── TWO-LEVEL SUBCATEGORY RESOLUTION (Primary) ────────────────────────────
    const targetSubId = isOrgRole
      ? (org?.user_subcategory_id || dbUser?.user_subcategory_id)
      : dbUser?.user_subcategory_id;

    if (targetSubId) {
      const subRes = await query(
        `SELECT sc.*, ug.id AS g_id, ug.code AS g_code, ug.name AS g_name, ug.account_type AS g_account_type
         FROM user_subcategories sc
         JOIN user_groups ug ON ug.id = sc.group_id
         WHERE sc.id = $1 LIMIT 1`,
        [targetSubId]
      ).catch(() => ({ rows: [] }));

      const sub = subRes.rows[0];
      if (sub) {
        const permRes = await query(
          `SELECT * FROM subcategory_permissions WHERE subcategory_id = $1`,
          [sub.id]
        ).catch(() => ({ rows: [] }));
        const subPerms: Record<string, ModulePermissionDTO> = {};
        for (const p of permRes.rows) {
          subPerms[p.module_key] = formatPermissionRow(p);
        }

        const requiresVerif = Boolean(sub.requires_verification);
        const canAccessOrgDashboard = Boolean(
          !dbUser?.is_banned &&
          sub.status === 'PUBLISHED' &&
          sub.can_access_org_dashboard &&
          subPerms?.org_dashboard?.canView &&
          (!requiresVerif || isOrgRole)
        );

        const allowedModules = Object.values(subPerms)
          .filter((p) => p.canView)
          .map((p) => p.moduleKey);
        const blockedModules = MODULE_KEYS.filter((k) => !subPerms[k]?.canView);

        return {
          isAdmin: false,
          role: effectiveRole,
          canAccessOrgDashboard,
          isOrgVerified: Boolean(org?.is_verified),
          verificationStatus: org?.verification_status || null,
          group: {
            id: sub.g_id,
            code: sub.g_code,
            name: sub.g_name,
            accountType: sub.g_account_type,
          },
          subcategory: {
            id: sub.id,
            code: sub.code,
            name: sub.name,
            groupId: sub.g_id,
            groupCode: sub.g_code,
            groupName: sub.g_name,
            status: sub.status,
            canAccessOrgDashboard,
          },
          category: {
            id: sub.id,
            code: sub.code,
            name: sub.name,
            shortLabel: sub.name,
            accountType: sub.g_account_type,
            status: sub.status,
            canAccessOrgDashboard,
          },
          organization: org
            ? {
                id: org.id,
                name: org.name,
                slug: org.slug,
                type: org.type,
                isVerified: Boolean(org.is_verified),
                categoryCode: org.user_subcategory_code || sub.code,
              }
            : null,
          permissions: subPerms,
          allowedModules,
          blockedModules,
        };
      }
    }

    // ─── LEGACY / FALLBACK CATEGORY RESOLUTION ─────────────────────────────────

    let categoryCode = 'GENERAL_USER';
    let categoryId: string | null = null;

    if (isOrgRole) {
      categoryId = org?.user_category_id || dbUser?.user_category_id || null;
      categoryCode = org?.user_category_code || dbUser?.user_category_code || 'KNOTNEX_ORG';
    } else {
      categoryId = dbUser?.user_category_id || null;
      categoryCode = dbUser?.user_category_code || 'GENERAL_USER';
    }

    let category = categoryId
      ? await this.getCategoryByIdOrCode(categoryId)
      : await this.getCategoryByIdOrCode(categoryCode);

    if (!category) {
      category = await this.getCategoryByIdOrCode(isOrgRole ? 'KNOTNEX_ORG' : 'GENERAL_USER');
    }

    // Enforce server-side safeguard: non-approved / non-organization accounts never get org dashboard access
    const canAccessOrgDashboard = Boolean(
      isOrgRole &&
      category &&
      category.status === 'PUBLISHED' &&
      category.canAccessOrgDashboard &&
      category.permissions?.org_dashboard?.canView
    );

    const permissions = category?.permissions || {};
    const allowedModules = Object.values(permissions)
      .filter((p) => p.canView)
      .map((p) => p.moduleKey);
    const blockedModules = MODULE_KEYS.filter((k) => !permissions[k]?.canView);

    return {
      isAdmin: false,
      role: effectiveRole,
      canAccessOrgDashboard,
      isOrgVerified: Boolean(org?.is_verified),
      verificationStatus: org?.verification_status || null,
      category: category
        ? {
            id: category.id,
            code: category.code,
            name: category.name,
            shortLabel: category.shortLabel,
            accountType: category.accountType,
            status: category.status,
            canAccessOrgDashboard,
          }
        : null,
      organization: org
        ? {
            id: org.id,
            name: org.name,
            slug: org.slug,
            type: org.type,
            isVerified: Boolean(org.is_verified),
            categoryCode: org.user_category_code || category?.code || 'KNOTNEX_ORG',
          }
        : null,
      permissions,
      allowedModules,
      blockedModules,
    };
  }
}
