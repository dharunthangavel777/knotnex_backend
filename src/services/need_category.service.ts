import { query } from '../config/database';

function normalizeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 75);
}

export class NeedCategoryService {
  static async listActiveCategories() {
    const res = await query(
      `SELECT id, code, name, description, icon, is_active, display_order
       FROM need_categories
       WHERE is_active = TRUE
       ORDER BY display_order ASC, name ASC`
    );
    return res.rows.map((r: any) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'volunteer_activism',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
    }));
  }

  static async listAllAdminCategories() {
    const res = await query(
      `SELECT nc.*,
              (SELECT COUNT(*)::int FROM needs n WHERE n.category_id = nc.id) AS needs_count
       FROM need_categories nc
       ORDER BY nc.display_order ASC, nc.name ASC`
    );
    return res.rows.map((r: any) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      icon: r.icon || 'volunteer_activism',
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order || 0),
      needsCount: Number(r.needs_count || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  static async createCategory(input: any, actorId?: string | null) {
    if (!input?.name?.trim()) {
      throw Object.assign(new Error('Category name is required'), { statusCode: 400 });
    }
    const code = normalizeCode(input.code || input.name);
    const dup = await query(`SELECT id FROM need_categories WHERE UPPER(code) = $1 LIMIT 1`, [code]);
    if (dup.rows.length > 0) {
      throw Object.assign(new Error(`Need category "${code}" already exists`), { statusCode: 409 });
    }
    const actorUuid = actorId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId) ? actorId : null;
    const res = await query(
      `INSERT INTO need_categories (code, name, description, icon, is_active, display_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        code,
        input.name.trim(),
        input.description || '',
        input.icon || 'volunteer_activism',
        input.isActive !== undefined ? Boolean(input.isActive) : true,
        Number(input.displayOrder || 10),
        actorUuid,
      ]
    );
    return res.rows[0];
  }

  static async updateCategory(id: string, input: any) {
    const existing = await query(`SELECT id FROM need_categories WHERE id = $1 LIMIT 1`, [id]);
    if (existing.rows.length === 0) {
      throw Object.assign(new Error('Need category not found'), { statusCode: 404 });
    }
    const res = await query(
      `UPDATE need_categories
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           icon = COALESCE($3, icon),
           display_order = COALESCE($4, display_order),
           is_active = COALESCE($5, is_active),
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        input.name?.trim() ?? null,
        input.description ?? null,
        input.icon ?? null,
        input.displayOrder ?? null,
        input.isActive ?? null,
        id,
      ]
    );
    return res.rows[0];
  }

  static async toggleCategoryStatus(id: string, isActive: boolean) {
    const res = await query(
      `UPDATE need_categories SET is_active = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [Boolean(isActive), id]
    );
    if (res.rows.length === 0) {
      throw Object.assign(new Error('Need category not found'), { statusCode: 404 });
    }
    return res.rows[0];
  }
}
