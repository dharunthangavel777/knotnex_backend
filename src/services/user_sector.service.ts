import { query } from '../config/database';
import { CategoryService } from './category.service';

export const PRIMARY_CATEGORY_CODES = ['GENERAL_USER', 'KNOTNEX_ORG', 'OTHER_ORG'] as const;

function normalizeSectorCode(catCode: string, name: string): string {
  const prefix = catCode.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 20);
  const slug = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
  return `${prefix}_${slug || 'SECTOR'}`;
}

export class UserSectorService {
  /**
   * Public endpoint: returns ONLY active sectors belonging to published categories.
   * Deactivated sectors are excluded from new registration.
   */
  static async listActiveSectors(categoryIdOrCode?: string) {
    const params: any[] = [];
    let filterSql = '';
    if (categoryIdOrCode) {
      params.push(categoryIdOrCode);
      filterSql = ` AND (uc.id::text = $1 OR UPPER(uc.code) = UPPER($1))`;
    }

    const res = await query(
      `SELECT
         us.id,
         us.category_id,
         uc.code AS category_code,
         uc.name AS category_name,
         uc.account_type,
         uc.requires_verification,
         uc.can_access_org_dashboard,
         us.code,
         us.name,
         us.description,
         us.icon,
         us.is_active,
         us.display_order,
         us.created_at,
         us.updated_at
       FROM user_sectors us
       INNER JOIN user_categories uc ON uc.id = us.category_id
       WHERE us.is_active = TRUE
         AND uc.status = 'PUBLISHED'
         AND uc.is_registration_enabled = TRUE
         ${filterSql}
       ORDER BY uc.display_order ASC, us.display_order ASC, us.name ASC`,
      params
    );

    return res.rows.map((r: any) => ({
      id: r.id,
      categoryId: r.category_id,
      categoryCode: r.category_code,
      categoryName: r.category_name,
      accountType: r.account_type,
      requiresVerification: Boolean(r.requires_verification),
      canAccessOrgDashboard: Boolean(r.can_access_org_dashboard),
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'category',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  /**
   * Admin endpoint: returns ONLY the 3 primary user categories with RBAC permissions
   * and all sectors (active + inactive) with user/organization counts.
   */
  static async listThreeCategoriesWithSectorsAdmin() {
    const allCats = await CategoryService.listAllCategoriesAdmin();
    const primaryOrder: Record<string, number> = {
      GENERAL_USER: 1,
      KNOTNEX_ORG: 2,
      OTHER_ORG: 3,
    };

    const threeCats = allCats
      .filter((c: any) => PRIMARY_CATEGORY_CODES.includes(c.code))
      .sort((a: any, b: any) => (primaryOrder[a.code] || 99) - (primaryOrder[b.code] || 99));

    const sectorsRes = await query(
      `SELECT
         us.*,
         uc.code AS category_code,
         (SELECT COUNT(*)::int FROM users u WHERE u.user_sector_id = us.id) AS users_count,
         (SELECT COUNT(*)::int FROM organizations o WHERE o.user_sector_id = us.id) AS orgs_count
       FROM user_sectors us
       INNER JOIN user_categories uc ON uc.id = us.category_id
       WHERE uc.code = ANY($1::text[])
       ORDER BY us.display_order ASC, us.name ASC`,
      [PRIMARY_CATEGORY_CODES]
    );

    const sectorsByCategoryId = new Map<string, any[]>();
    for (const r of sectorsRes.rows) {
      const item = {
        id: r.id,
        categoryId: r.category_id,
        categoryCode: r.category_code,
        code: r.code,
        name: r.name,
        description: r.description || '',
        icon: r.icon || 'category',
        isActive: Boolean(r.is_active),
        displayOrder: Number(r.display_order || 0),
        usersCount: Number(r.users_count || 0),
        orgsCount: Number(r.orgs_count || 0),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
      const list = sectorsByCategoryId.get(r.category_id) || [];
      list.push(item);
      sectorsByCategoryId.set(r.category_id, list);
    }

    return threeCats.map((cat: any) => ({
      ...cat,
      sectors: sectorsByCategoryId.get(cat.id) || [],
    }));
  }

  static async listSectorsForCategoryAdmin(categoryIdOrCode: string) {
    const cat = await CategoryService.getCategoryByIdOrCode(categoryIdOrCode);
    if (!cat) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }
    const res = await query(
      `SELECT
         us.*,
         (SELECT COUNT(*)::int FROM users u WHERE u.user_sector_id = us.id) AS users_count,
         (SELECT COUNT(*)::int FROM organizations o WHERE o.user_sector_id = us.id) AS orgs_count
       FROM user_sectors us
       WHERE us.category_id = $1
       ORDER BY us.display_order ASC, us.name ASC`,
      [cat.id]
    );
    return res.rows.map((r: any) => ({
      id: r.id,
      categoryId: r.category_id,
      categoryCode: cat.code,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'category',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
      usersCount: Number(r.users_count || 0),
      orgsCount: Number(r.orgs_count || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  static async createSector(
    categoryIdOrCode: string,
    input: {
      name: string;
      description?: string;
      icon?: string;
      displayOrder?: number;
      isActive?: boolean;
    },
    actorId?: string | null
  ) {
    const name = input?.name?.trim();
    if (!name) {
      throw Object.assign(new Error('Sector name is required'), { statusCode: 400 });
    }

    const cat = await CategoryService.getCategoryByIdOrCode(categoryIdOrCode);
    if (!cat) {
      throw Object.assign(new Error('User category not found'), { statusCode: 404 });
    }

    const dupName = await query(
      `SELECT id FROM user_sectors WHERE category_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1`,
      [cat.id, name]
    );
    if (dupName.rows.length > 0) {
      throw Object.assign(
        new Error(`Sector "${name}" already exists under ${cat.name}`),
        { statusCode: 409 }
      );
    }

    let code = normalizeSectorCode(cat.code, name);
    const dupCode = await query(`SELECT id FROM user_sectors WHERE UPPER(code) = UPPER($1) LIMIT 1`, [code]);
    if (dupCode.rows.length > 0) {
      code = `${code.slice(0, 68)}_${Date.now().toString().slice(-5)}`;
    }

    const actorUuid = actorId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId) ? actorId : null;
    const res = await query(
      `INSERT INTO user_sectors (category_id, code, name, description, icon, is_active, display_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        cat.id,
        code,
        name,
        input.description?.trim() || '',
        input.icon?.trim() || 'category',
        input.isActive !== undefined ? Boolean(input.isActive) : true,
        Number.isFinite(Number(input.displayOrder)) ? Number(input.displayOrder) : 50,
        actorUuid,
      ]
    );

    const r = res.rows[0];
    return {
      id: r.id,
      categoryId: r.category_id,
      categoryCode: cat.code,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'category',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
      usersCount: 0,
      orgsCount: 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  static async updateSector(
    sectorId: string,
    input: {
      name?: string;
      description?: string;
      icon?: string;
      displayOrder?: number;
      isActive?: boolean;
    }
  ) {
    const existingRes = await query(
      `SELECT us.*, uc.code AS category_code, uc.name AS category_name
       FROM user_sectors us
       INNER JOIN user_categories uc ON uc.id = us.category_id
       WHERE us.id = $1 LIMIT 1`,
      [sectorId]
    );
    if (existingRes.rows.length === 0) {
      throw Object.assign(new Error('Sector not found'), { statusCode: 404 });
    }
    const existing = existingRes.rows[0];

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    if (!nextName) {
      throw Object.assign(new Error('Sector name cannot be empty'), { statusCode: 400 });
    }

    if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
      const dup = await query(
        `SELECT id FROM user_sectors
         WHERE category_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3
         LIMIT 1`,
        [existing.category_id, nextName, sectorId]
      );
      if (dup.rows.length > 0) {
        throw Object.assign(
          new Error(`Sector "${nextName}" already exists under ${existing.category_name}`),
          { statusCode: 409 }
        );
      }
    }

    const res = await query(
      `UPDATE user_sectors
       SET name = $2,
           description = $3,
           icon = $4,
           display_order = $5,
           is_active = $6,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        sectorId,
        nextName,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.icon !== undefined ? input.icon.trim() : existing.icon,
        input.displayOrder !== undefined ? Number(input.displayOrder) : Number(existing.display_order || 0),
        input.isActive !== undefined ? Boolean(input.isActive) : Boolean(existing.is_active),
      ]
    );

    const r = res.rows[0];
    return {
      id: r.id,
      categoryId: r.category_id,
      categoryCode: existing.category_code,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'category',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  static async toggleSectorActive(sectorId: string, isActive: boolean) {
    return this.updateSector(sectorId, { isActive });
  }

  static async deleteSector(sectorId: string) {
    const existingRes = await query(`SELECT id, name FROM user_sectors WHERE id = $1 LIMIT 1`, [sectorId]);
    if (existingRes.rows.length === 0) {
      throw Object.assign(new Error('Sector not found'), { statusCode: 404 });
    }

    const usageRes = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM users WHERE user_sector_id = $1) AS users_count,
         (SELECT COUNT(*)::int FROM organizations WHERE user_sector_id = $1) AS orgs_count,
         (SELECT COUNT(*)::int FROM organization_verification_requests WHERE user_sector_id = $1) AS req_count`,
      [sectorId]
    );
    const usage = usageRes.rows[0];
    const totalRefs = Number(usage.users_count || 0) + Number(usage.orgs_count || 0) + Number(usage.req_count || 0);
    if (totalRefs > 0) {
      throw Object.assign(
        new Error(
          `Cannot delete sector "${existingRes.rows[0].name}" because it is assigned to ${usage.users_count} users and ${usage.orgs_count} organizations. Deactivate it instead.`
        ),
        { statusCode: 409 }
      );
    }

    await query(`DELETE FROM user_sectors WHERE id = $1`, [sectorId]);
    return { deleted: true, id: sectorId };
  }

  static async resolveActiveSector(sectorIdOrCode: string, expectedCategoryIdOrCode?: string) {
    const res = await query(
      `SELECT us.*, uc.code AS category_code, uc.name AS category_name, uc.status AS category_status
       FROM user_sectors us
       INNER JOIN user_categories uc ON uc.id = us.category_id
       WHERE us.id::text = $1 OR UPPER(us.code) = UPPER($1)
       LIMIT 1`,
      [sectorIdOrCode]
    );
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Selected sector does not exist'), { statusCode: 400 });
    }
    const sector = res.rows[0];
    if (!sector.is_active) {
      throw Object.assign(new Error('Selected sector is deactivated and unavailable for registration'), { statusCode: 400 });
    }
    if (sector.category_status !== 'PUBLISHED') {
      throw Object.assign(new Error('Parent user category is not published'), { statusCode: 400 });
    }
    if (expectedCategoryIdOrCode) {
      const expected = expectedCategoryIdOrCode.trim().toUpperCase();
      if (sector.category_id.toUpperCase() !== expected && sector.category_code.toUpperCase() !== expected) {
        throw Object.assign(new Error('Selected sector does not belong to the chosen user category'), { statusCode: 400 });
      }
    }
    return {
      id: sector.id,
      code: sector.code,
      name: sector.name,
      categoryId: sector.category_id,
      categoryCode: sector.category_code,
      categoryName: sector.category_name,
    };
  }
}
