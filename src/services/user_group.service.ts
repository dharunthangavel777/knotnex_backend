import { query, getClient } from '../config/database';
import { CategoryService, MODULE_KEYS, ModulePermissionDTO } from './category.service';
import { logger } from '../config/logger';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 75);
}

function formatSubPermRow(row: any): ModulePermissionDTO {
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

export class UserGroupService {
  // ─── PUBLIC / FLUTTER REGISTRATION ───────────────────────────────────────────
  static async listPublishedGroups() {
    const res = await query(
      `SELECT ug.*,
              (SELECT COUNT(*)::int FROM user_subcategories sc
               WHERE sc.group_id = ug.id AND sc.status = 'PUBLISHED' AND sc.is_registration_enabled = TRUE) AS subcategory_count
       FROM user_groups ug
       WHERE ug.status = 'PUBLISHED'
       ORDER BY ug.display_order ASC, ug.created_at ASC`
    );
    return res.rows.map((r: any) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'groups',
      imageUrl: r.image_url || null,
      accountType: r.account_type,
      status: r.status,
      displayOrder: Number(r.display_order || 0),
      subcategoryCount: Number(r.subcategory_count || 0),
    }));
  }

  static async listPublishedSubcategoriesByGroup(groupIdOrCode: string) {
    const isUuid = UUID_REGEX.test(groupIdOrCode);
    const groupRes = await query(
      isUuid
        ? `SELECT * FROM user_groups WHERE id = $1 AND status = 'PUBLISHED' LIMIT 1`
        : `SELECT * FROM user_groups WHERE UPPER(code) = UPPER($1) AND status = 'PUBLISHED' LIMIT 1`,
      [groupIdOrCode]
    );
    if (groupRes.rows.length === 0) {
      throw Object.assign(new Error('User group not found or not published'), { statusCode: 404 });
    }
    const group = groupRes.rows[0];

    const subRes = await query(
      `SELECT sc.*
       FROM user_subcategories sc
       WHERE sc.group_id = $1
         AND sc.status = 'PUBLISHED'
         AND sc.is_registration_enabled = TRUE
       ORDER BY sc.display_order ASC, sc.created_at ASC`,
      [group.id]
    );

    return {
      group: {
        id: group.id,
        code: group.code,
        name: group.name,
        description: group.description || '',
        icon: group.icon || 'groups',
        accountType: group.account_type,
      },
      subcategories: subRes.rows.map((s: any) => ({
        id: s.id,
        groupId: s.group_id,
        groupCode: group.code,
        groupName: group.name,
        accountType: group.account_type,
        code: s.code,
        name: s.name,
        description: s.description || '',
        icon: s.icon || 'category',
        imageUrl: s.image_url || null,
        eligibilityDescription: s.eligibility_description || '',
        registrationSchema: Array.isArray(s.registration_schema) ? s.registration_schema : [],
        requiresVerification: Boolean(s.requires_verification),
        requiresAdminApproval: Boolean(s.requires_admin_approval),
        canAccessOrgDashboard: Boolean(s.can_access_org_dashboard),
        displayOrder: Number(s.display_order || 0),
      })),
    };
  }

  static async listAllPublishedSubcategories() {
    const res = await query(
      `SELECT sc.*,
              ug.code AS group_code,
              ug.name AS group_name,
              ug.account_type AS group_account_type
       FROM user_subcategories sc
       JOIN user_groups ug ON ug.id = sc.group_id
       WHERE ug.status = 'PUBLISHED'
         AND sc.status = 'PUBLISHED'
         AND sc.is_registration_enabled = TRUE
       ORDER BY ug.display_order ASC, sc.display_order ASC, sc.created_at ASC`
    );

    return res.rows.map((s: any) => ({
      id: s.id,
      groupId: s.group_id,
      groupCode: s.group_code,
      groupName: s.group_name,
      accountType: s.group_account_type,
      code: s.code,
      name: s.name,
      description: s.description || '',
      icon: s.icon || 'category',
      imageUrl: s.image_url || null,
      eligibilityDescription: s.eligibility_description || '',
      registrationSchema: Array.isArray(s.registration_schema) ? s.registration_schema : [],
      requiresVerification: Boolean(s.requires_verification),
      requiresAdminApproval: Boolean(s.requires_admin_approval),
      canAccessOrgDashboard: Boolean(s.can_access_org_dashboard),
      displayOrder: Number(s.display_order || 0),
    }));
  }

  static async getSubcategoryByIdOrCode(idOrCode: string) {
    const isUuid = UUID_REGEX.test(idOrCode);
    const res = await query(
      isUuid
        ? `SELECT sc.*, ug.code AS group_code, ug.name AS group_name, ug.account_type AS group_account_type,
                  (SELECT COUNT(*)::int FROM users u WHERE u.user_subcategory_id = sc.id) AS user_count,
                  (SELECT COUNT(*)::int FROM organizations o WHERE o.user_subcategory_id = sc.id) AS org_count
           FROM user_subcategories sc
           JOIN user_groups ug ON ug.id = sc.group_id
           WHERE sc.id = $1 LIMIT 1`
        : `SELECT sc.*, ug.code AS group_code, ug.name AS group_name, ug.account_type AS group_account_type,
                  (SELECT COUNT(*)::int FROM users u WHERE u.user_subcategory_id = sc.id) AS user_count,
                  (SELECT COUNT(*)::int FROM organizations o WHERE o.user_subcategory_id = sc.id) AS org_count
           FROM user_subcategories sc
           JOIN user_groups ug ON ug.id = sc.group_id
           WHERE UPPER(sc.code) = UPPER($1) LIMIT 1`,
      [idOrCode]
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const perms = await this.getSubcategoryPermissionsMap(row.id);

    return {
      id: row.id,
      groupId: row.group_id,
      groupCode: row.group_code,
      groupName: row.group_name,
      accountType: row.group_account_type,
      code: row.code,
      name: row.name,
      description: row.description || '',
      icon: row.icon || 'category',
      imageUrl: row.image_url || null,
      eligibilityDescription: row.eligibility_description || '',
      registrationSchema: Array.isArray(row.registration_schema) ? row.registration_schema : [],
      requiresVerification: Boolean(row.requires_verification),
      requiresAdminApproval: Boolean(row.requires_admin_approval),
      canAccessOrgDashboard: Boolean(row.can_access_org_dashboard),
      isRegistrationEnabled: Boolean(row.is_registration_enabled),
      isSystem: Boolean(row.is_system),
      status: row.status,
      displayOrder: Number(row.display_order || 0),
      userCount: Number(row.user_count || 0),
      orgCount: Number(row.org_count || 0),
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      permissions: perms,
      allowedModules: Object.values(perms).filter((p) => p.canView).map((p) => p.moduleKey),
      blockedModules: MODULE_KEYS.filter((k) => !perms[k]?.canView),
    };
  }

  static async getSubcategoryPermissionsMap(subcategoryId: string): Promise<Record<string, ModulePermissionDTO>> {
    const res = await query(
      `SELECT * FROM subcategory_permissions WHERE subcategory_id = $1 ORDER BY module_key ASC`,
      [subcategoryId]
    );
    const map: Record<string, ModulePermissionDTO> = {};
    for (const r of res.rows) {
      map[r.module_key] = formatSubPermRow(r);
    }
    return map;
  }

  // ─── ADMIN GROUP & SUBCATEGORY MANAGEMENT ────────────────────────────────────
  static async adminListGroupsWithSubcategories() {
    const groupsRes = await query(
      `SELECT ug.*,
              (SELECT COUNT(*)::int FROM users u WHERE u.user_group_id = ug.id) AS user_count
       FROM user_groups ug
       ORDER BY ug.display_order ASC, ug.created_at ASC`
    );

    const subsRes = await query(
      `SELECT sc.*,
              ug.code AS group_code,
              ug.name AS group_name,
              ug.account_type AS group_account_type,
              (SELECT COUNT(*)::int FROM users u WHERE u.user_subcategory_id = sc.id) AS user_count,
              (SELECT COUNT(*)::int FROM organizations o WHERE o.user_subcategory_id = sc.id) AS org_count
       FROM user_subcategories sc
       JOIN user_groups ug ON ug.id = sc.group_id
       ORDER BY sc.display_order ASC, sc.created_at ASC`
    );

    const subIds = subsRes.rows.map((s: any) => s.id);
    const permRes = subIds.length > 0
      ? await query(
          `SELECT * FROM subcategory_permissions WHERE subcategory_id = ANY($1::uuid[])`,
          [subIds]
        )
      : { rows: [] };

    const permsBySub: Record<string, Record<string, ModulePermissionDTO>> = {};
    for (const p of permRes.rows) {
      if (!permsBySub[p.subcategory_id]) permsBySub[p.subcategory_id] = {};
      permsBySub[p.subcategory_id][p.module_key] = formatSubPermRow(p);
    }

    const subsByGroup: Record<string, any[]> = {};
    for (const s of subsRes.rows) {
      const perms = permsBySub[s.id] || {};
      const hydrated = {
        id: s.id,
        groupId: s.group_id,
        groupCode: s.group_code,
        groupName: s.group_name,
        accountType: s.group_account_type,
        code: s.code,
        name: s.name,
        description: s.description || '',
        icon: s.icon || 'category',
        imageUrl: s.image_url || null,
        eligibilityDescription: s.eligibility_description || '',
        registrationSchema: Array.isArray(s.registration_schema) ? s.registration_schema : [],
        requiresVerification: Boolean(s.requires_verification),
        requiresAdminApproval: Boolean(s.requires_admin_approval),
        canAccessOrgDashboard: Boolean(s.can_access_org_dashboard),
        isRegistrationEnabled: Boolean(s.is_registration_enabled),
        isSystem: Boolean(s.is_system),
        status: s.status,
        displayOrder: Number(s.display_order || 0),
        userCount: Number(s.user_count || 0),
        orgCount: Number(s.org_count || 0),
        publishedAt: s.published_at,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
        permissions: perms,
      };
      if (!subsByGroup[s.group_id]) subsByGroup[s.group_id] = [];
      subsByGroup[s.group_id].push(hydrated);
    }

    return {
      groups: groupsRes.rows.map((g: any) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        description: g.description || '',
        icon: g.icon || 'groups',
        imageUrl: g.image_url || null,
        accountType: g.account_type,
        status: g.status,
        isSystem: Boolean(g.is_system),
        displayOrder: Number(g.display_order || 0),
        userCount: Number(g.user_count || 0),
        subcategories: subsByGroup[g.id] || [],
      })),
      moduleKeys: MODULE_KEYS,
    };
  }

  static async createGroup(input: any, actorId?: string | null) {
    if (!input?.name?.trim()) {
      throw Object.assign(new Error('Group name is required'), { statusCode: 400 });
    }
    const code = normalizeCode(input.code || input.name);
    const res = await query(
      `INSERT INTO user_groups (code, name, description, icon, image_url, account_type, status, display_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        code,
        input.name.trim(),
        input.description || '',
        input.icon || 'groups',
        input.imageUrl || null,
        input.accountType || 'USER',
        input.status || 'PUBLISHED',
        Number(input.displayOrder || 10),
      ]
    );
    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: res.rows[0].id,
      action: 'create_group',
      newStatus: res.rows[0].status,
      actorId,
      remarks: `Created user group ${res.rows[0].name}`,
    });
    return res.rows[0];
  }

  static async updateGroup(id: string, input: any, actorId?: string | null) {
    const existing = await query(`SELECT * FROM user_groups WHERE id = $1 LIMIT 1`, [id]);
    if (existing.rows.length === 0) {
      throw Object.assign(new Error('User group not found'), { statusCode: 404 });
    }
    const res = await query(
      `UPDATE user_groups
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           icon = COALESCE($3, icon),
           image_url = COALESCE($4, image_url),
           status = COALESCE($5, status),
           display_order = COALESCE($6, display_order),
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        input.name?.trim() ?? null,
        input.description ?? null,
        input.icon ?? null,
        input.imageUrl ?? null,
        input.status ?? null,
        input.displayOrder ?? null,
        id,
      ]
    );
    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: id,
      action: 'update_group',
      newStatus: res.rows[0].status,
      actorId,
      remarks: `Updated user group ${res.rows[0].name}`,
    });
    return res.rows[0];
  }

  static async createSubcategory(groupId: string, input: any, actorId?: string | null) {
    const grpRes = await query(`SELECT * FROM user_groups WHERE id = $1 LIMIT 1`, [groupId]);
    if (grpRes.rows.length === 0) {
      throw Object.assign(new Error('Parent user group not found'), { statusCode: 404 });
    }
    if (!input?.name?.trim()) {
      throw Object.assign(new Error('Subcategory name is required'), { statusCode: 400 });
    }

    const code = normalizeCode(input.code || `${grpRes.rows[0].code}_${input.name}`);
    const dup = await query(`SELECT id FROM user_subcategories WHERE UPPER(code) = $1 LIMIT 1`, [code]);
    if (dup.rows.length > 0) {
      throw Object.assign(new Error(`Subcategory code "${code}" already exists`), { statusCode: 409 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');
      const status = input.status || 'DRAFT';
      const publishedAt = status === 'PUBLISHED' ? new Date() : null;

      const ins = await client.query(
        `INSERT INTO user_subcategories (
          group_id, code, name, description, icon, image_url, eligibility_description,
          registration_schema, requires_verification, requires_admin_approval,
          can_access_org_dashboard, is_registration_enabled, is_system, status, display_order, published_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, FALSE, $13, $14, $15)
        RETURNING *`,
        [
          groupId,
          code,
          input.name.trim(),
          input.description || '',
          input.icon || 'category',
          input.imageUrl || null,
          input.eligibilityDescription || '',
          JSON.stringify(Array.isArray(input.registrationSchema) ? input.registrationSchema : []),
          Boolean(input.requiresVerification),
          Boolean(input.requiresAdminApproval),
          Boolean(input.canAccessOrgDashboard),
          input.isRegistrationEnabled !== undefined ? Boolean(input.isRegistrationEnabled) : true,
          status,
          Number(input.displayOrder || 10),
          publishedAt,
        ]
      );

      const sub = ins.rows[0];
      if (input.permissions) {
        await this.upsertSubcategoryPermissionsTx(client, sub.id, input.permissions);
      }

      await client.query('COMMIT');
      await CategoryService.recordApprovalLog({
        entityType: 'user_category',
        entityId: sub.id,
        action: 'create_subcategory',
        newStatus: sub.status,
        actorId,
        remarks: `Created subcategory ${sub.name} under ${grpRes.rows[0].name}`,
      });

      return await this.getSubcategoryByIdOrCode(sub.id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async updateSubcategory(id: string, input: any, actorId?: string | null) {
    const existing = await this.getSubcategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('Subcategory not found'), { statusCode: 404 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE user_subcategories
         SET name = COALESCE($1, name),
             description = COALESCE($2, description),
             icon = COALESCE($3, icon),
             image_url = COALESCE($4, image_url),
             eligibility_description = COALESCE($5, eligibility_description),
             registration_schema = COALESCE($6::jsonb, registration_schema),
             requires_verification = COALESCE($7, requires_verification),
             requires_admin_approval = COALESCE($8, requires_admin_approval),
             can_access_org_dashboard = COALESCE($9, can_access_org_dashboard),
             is_registration_enabled = COALESCE($10, is_registration_enabled),
             display_order = COALESCE($11, display_order),
             updated_at = NOW()
         WHERE id = $12`,
        [
          input.name?.trim() ?? null,
          input.description ?? null,
          input.icon ?? null,
          input.imageUrl ?? null,
          input.eligibilityDescription ?? null,
          input.registrationSchema ? JSON.stringify(input.registrationSchema) : null,
          input.requiresVerification ?? null,
          input.requiresAdminApproval ?? null,
          input.canAccessOrgDashboard ?? null,
          input.isRegistrationEnabled ?? null,
          input.displayOrder ?? null,
          id,
        ]
      );

      if (input.permissions) {
        await this.upsertSubcategoryPermissionsTx(client, id, input.permissions);
      }

      await client.query('COMMIT');
      await CategoryService.recordApprovalLog({
        entityType: 'user_category',
        entityId: id,
        action: 'update_subcategory',
        previousStatus: existing.status,
        newStatus: existing.status,
        actorId,
        remarks: `Updated subcategory ${existing.name}`,
      });

      return await this.getSubcategoryByIdOrCode(id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async updateSubcategoryPermissions(
    id: string,
    permissions: any,
    canAccessOrgDashboard?: boolean,
    actorId?: string | null
  ) {
    const existing = await this.getSubcategoryByIdOrCode(id);
    if (!existing) {
      throw Object.assign(new Error('Subcategory not found'), { statusCode: 404 });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');
      if (canAccessOrgDashboard !== undefined) {
        await client.query(
          `UPDATE user_subcategories SET can_access_org_dashboard = $1, updated_at = NOW() WHERE id = $2`,
          [Boolean(canAccessOrgDashboard), id]
        );
      }
      await this.upsertSubcategoryPermissionsTx(client, id, permissions);
      await client.query('COMMIT');

      await CategoryService.recordApprovalLog({
        entityType: 'user_category',
        entityId: id,
        action: 'update_permissions',
        actorId,
        remarks: `Updated permission matrix for subcategory ${existing.name}`,
      });

      return await this.getSubcategoryByIdOrCode(id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private static async upsertSubcategoryPermissionsTx(client: any, subcategoryId: string, permissions: any) {
    if (!permissions) return;
    const entries = Array.isArray(permissions)
      ? permissions
      : Object.entries(permissions).map(([moduleKey, val]: [string, any]) => ({
          moduleKey,
          ...(val || {}),
        }));

    for (const p of entries) {
      if (!p.moduleKey) continue;
      await client.query(
        `INSERT INTO subcategory_permissions (
          subcategory_id, module_key, can_view, can_create, can_edit, can_delete,
          can_submit, can_publish, can_manage_applications, can_view_analytics, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
        ON CONFLICT (subcategory_id, module_key) DO UPDATE SET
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
          subcategoryId,
          p.moduleKey,
          Boolean(p.canView ?? p.can_view),
          Boolean(p.canCreate ?? p.can_create),
          Boolean(p.canEdit ?? p.can_edit),
          Boolean(p.canDelete ?? p.can_delete),
          Boolean(p.canSubmit ?? p.can_submit),
          Boolean(p.canPublish ?? p.can_publish),
          Boolean(p.canManageApplications ?? p.can_manage_applications),
          Boolean(p.canViewAnalytics ?? p.can_view_analytics),
        ]
      );
    }
  }

  static async publishSubcategory(id: string, actorId?: string | null) {
    const existing = await this.getSubcategoryByIdOrCode(id);
    if (!existing) throw Object.assign(new Error('Subcategory not found'), { statusCode: 404 });

    await query(
      `UPDATE user_subcategories
       SET status = 'PUBLISHED', is_registration_enabled = TRUE, published_at = COALESCE(published_at, NOW()), updated_at = NOW()
       WHERE id = $1`,
      [id]
    );
    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: id,
      action: 'publish_subcategory',
      previousStatus: existing.status,
      newStatus: 'PUBLISHED',
      actorId,
      remarks: `Published subcategory ${existing.name}`,
    });
    return await this.getSubcategoryByIdOrCode(id);
  }

  static async disableSubcategory(id: string, actorId?: string | null, reason?: string) {
    const existing = await this.getSubcategoryByIdOrCode(id);
    if (!existing) throw Object.assign(new Error('Subcategory not found'), { statusCode: 404 });

    await query(
      `UPDATE user_subcategories
       SET status = 'DISABLED', is_registration_enabled = FALSE, updated_at = NOW()
       WHERE id = $1`,
      [id]
    );
    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: id,
      action: 'disable_subcategory',
      previousStatus: existing.status,
      newStatus: 'DISABLED',
      actorId,
      remarks: reason || `Disabled subcategory ${existing.name}`,
    });
    return await this.getSubcategoryByIdOrCode(id);
  }

  static async deleteSubcategory(id: string, actorId?: string | null) {
    const existing = await this.getSubcategoryByIdOrCode(id);
    if (!existing) throw Object.assign(new Error('Subcategory not found'), { statusCode: 404 });

    if (existing.userCount > 0 || existing.orgCount > 0) {
      throw Object.assign(
        new Error('Cannot delete subcategory with assigned users or organizations. Disable it instead.'),
        { statusCode: 409 }
      );
    }

    await query(`DELETE FROM user_subcategories WHERE id = $1`, [id]);
    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: id,
      action: 'delete_subcategory',
      previousStatus: existing.status,
      newStatus: 'DELETED',
      actorId,
      remarks: `Deleted unused subcategory ${existing.name}`,
    });
    return { deleted: true, id };
  }

  // ─── ASSIGNMENTS & MIGRATION REVIEW ──────────────────────────────────────────
  static async assignSubcategory(params: {
    userId: string;
    groupId?: string | null;
    subcategoryIdOrCode: string;
    orgId?: string | null;
    verificationRequestId?: string | null;
    verificationStatus?: string;
    assignedBy?: string | null;
    remarks?: string | null;
    markReviewed?: boolean;
  }) {
    const sub = await this.getSubcategoryByIdOrCode(params.subcategoryIdOrCode);
    if (!sub) {
      throw Object.assign(new Error('Selected subcategory not found'), { statusCode: 404 });
    }
    if (params.groupId && sub.groupId !== params.groupId) {
      throw Object.assign(new Error('Subcategory does not belong to the selected main group'), { statusCode: 400 });
    }

    const verStatus = params.verificationStatus || 'ACTIVE';
    if (verStatus === 'ACTIVE') {
      await query(
        `UPDATE users
         SET user_group_id = $1, user_subcategory_id = $2, user_subcategory_code = $3, updated_at = NOW()
         WHERE id = $4`,
        [sub.groupId, sub.id, sub.code, params.userId]
      );
      if (params.orgId) {
        await query(
          `UPDATE organizations
           SET user_group_id = $1, user_subcategory_id = $2, user_subcategory_code = $3,
               category_classification_reviewed = COALESCE($4, category_classification_reviewed),
               updated_at = NOW()
           WHERE id = $5`,
          [sub.groupId, sub.id, sub.code, params.markReviewed ?? null, params.orgId]
        );
      }
    }

    await query(
      `INSERT INTO user_category_assignments (
        user_id, category_id, group_id, subcategory_id, org_id, verification_request_id,
        assignment_status, verification_status, assigned_by, metadata
      ) VALUES (
        $1,
        (SELECT id FROM user_categories WHERE code = CASE
          WHEN $2 = 'GENERAL_USERS' THEN 'GENERAL_USER'
          WHEN $2 = 'OTHER_ORGANIZATIONS' THEN 'OTHER_ORG'
          ELSE 'KNOTNEX_ORG'
        END LIMIT 1),
        $3, $4, $5, $6, $7, $7, $8, $9::jsonb
      )`,
      [
        params.userId,
        sub.groupCode,
        sub.groupId,
        sub.id,
        params.orgId || null,
        params.verificationRequestId || null,
        verStatus,
        params.assignedBy && UUID_REGEX.test(params.assignedBy) ? params.assignedBy : null,
        JSON.stringify({ subcategoryCode: sub.code, groupCode: sub.groupCode, remarks: params.remarks || null }),
      ]
    ).catch((err) => logger.warn('[UserGroupService.assignSubcategory] Ledger warning', { error: err.message }));

    await CategoryService.recordApprovalLog({
      entityType: 'user_category',
      entityId: sub.id,
      action: 'assign_subcategory',
      newStatus: verStatus,
      actorId: params.assignedBy,
      remarks: params.remarks || `Assigned ${sub.groupName} / ${sub.name} to user ${params.userId}`,
      metadata: { userId: params.userId, orgId: params.orgId || null, groupId: sub.groupId, subcategoryId: sub.id },
    });

    return sub;
  }

  static async listOrganizationsForMigrationReview() {
    const res = await query(
      `SELECT o.id, o.name, o.type, o.contact_email, o.is_verified,
              o.user_group_id, o.user_subcategory_id, o.user_subcategory_code,
              o.category_classification_reviewed,
              ug.name AS group_name, ug.code AS group_code,
              sc.name AS subcategory_name,
              u.id AS owner_user_id, u.full_name AS owner_name, u.email AS owner_email
       FROM organizations o
       LEFT JOIN user_groups ug ON ug.id = o.user_group_id
       LEFT JOIN user_subcategories sc ON sc.id = o.user_subcategory_id
       LEFT JOIN users u ON u.id = o.owner_id
       ORDER BY o.category_classification_reviewed ASC, o.created_at DESC`
    );
    return res.rows;
  }

  static async reviewAndAssignOrganization(orgId: string, subcategoryId: string, adminId?: string | null) {
    const orgRes = await query(`SELECT id, owner_id, name FROM organizations WHERE id = $1 LIMIT 1`, [orgId]);
    if (orgRes.rows.length === 0) {
      throw Object.assign(new Error('Organization not found'), { statusCode: 404 });
    }
    const org = orgRes.rows[0];
    return await this.assignSubcategory({
      userId: org.owner_id,
      subcategoryIdOrCode: subcategoryId,
      orgId: org.id,
      verificationStatus: 'ACTIVE',
      assignedBy: adminId,
      remarks: `Admin migration classification review for ${org.name}`,
      markReviewed: true,
    });
  }
}
