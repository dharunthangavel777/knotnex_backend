import { Request, Response } from 'express';
import { CategoryService, MODULE_KEYS } from '../services/category.service';
import { UserSectorService } from '../services/user_sector.service';
import { attachAccessContext } from '../middleware/permission.middleware';
import { ApiResponse } from '../utils/response.util';

export class CategoryController {
  // GET /user-categories (Public / Flutter registration)
  static async listPublishedCategories(req: Request, res: Response) {
    try {
      const accountType = typeof req.query.accountType === 'string' ? req.query.accountType : undefined;
      const categories = await CategoryService.listPublishedCategories(accountType);
      return ApiResponse.success(res, categories);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'CATEGORY_FETCH_FAILED');
    }
  }

  // GET /user-categories/:id/permissions
  static async getCategoryPermissions(req: Request, res: Response) {
    try {
      const cat = await CategoryService.getCategoryByIdOrCode(String(req.params.id));
      if (!cat) {
        return ApiResponse.error(res, 'User category not found', 404, 'NOT_FOUND');
      }
      return ApiResponse.success(res, {
        category: {
          id: cat.id,
          code: cat.code,
          name: cat.name,
          accountType: cat.accountType,
          status: cat.status,
          canAccessOrgDashboard: cat.canAccessOrgDashboard,
        },
        permissions: cat.permissions,
        allowedModules: cat.allowedModules,
        blockedModules: cat.blockedModules,
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'PERMISSION_FETCH_FAILED');
    }
  }

  // GET /auth/my-permissions
  static async getMyPermissions(req: Request, res: Response) {
    try {
      const access = await attachAccessContext(req);
      if (!access) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      return ApiResponse.success(res, access);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'PERMISSION_RESOLVE_FAILED');
    }
  }

  // GET /organizations/access
  static async getOrganizationAccess(req: Request, res: Response) {
    try {
      const access = await attachAccessContext(req);
      if (!access) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      return ApiResponse.success(res, {
        canAccessOrgDashboard: access.canAccessOrgDashboard,
        isVerified: access.isOrgVerified,
        group: (access as any).group || null,
        subcategory: (access as any).subcategory || null,
        category: access.category,
        organization: access.organization,
        permissions: access.permissions,
        allowedModules: access.allowedModules,
        blockedModules: access.blockedModules,
        needsAccess: Boolean(access.permissions?.needs?.canView && access.canAccessOrgDashboard),
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_ACCESS_FAILED');
    }
  }

  // GET /admin/user-categories
  static async adminListCategories(_req: Request, res: Response) {
    try {
      const categories = await CategoryService.listAllCategoriesAdmin();
      return ApiResponse.success(res, {
        categories,
        moduleKeys: MODULE_KEYS,
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_LIST_FAILED');
    }
  }

  // POST /admin/user-categories
  static async adminCreateCategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      if (!req.body?.name) {
        return ApiResponse.error(res, 'Category name is required', 400, 'VALIDATION_ERROR');
      }
      const created = await CategoryService.createCategory(req.body, actorId);
      return ApiResponse.created(res, created, 'User category created successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_CREATE_FAILED');
    }
  }

  // PUT /admin/user-categories/:id
  static async adminUpdateCategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await CategoryService.updateCategory(String(req.params.id), req.body, actorId);
      return ApiResponse.success(res, updated, 'User category updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_UPDATE_FAILED');
    }
  }

  // PATCH /admin/user-categories/:id/publish
  static async adminPublishCategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const published = await CategoryService.publishCategory(String(req.params.id), actorId);
      return ApiResponse.success(res, published, 'User category published successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_PUBLISH_FAILED');
    }
  }

  // PATCH /admin/user-categories/:id/disable
  static async adminDisableCategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const reason = req.body?.reason;
      const disabled = await CategoryService.disableCategory(String(req.params.id), actorId, reason);
      return ApiResponse.success(res, disabled, 'User category disabled successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_DISABLE_FAILED');
    }
  }

  // DELETE /admin/user-categories/:id
  static async adminDeleteCategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const result = await CategoryService.deleteCategory(String(req.params.id), actorId);
      return ApiResponse.success(res, result, 'User category deleted successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_CATEGORY_DELETE_FAILED');
    }
  }

  // ─── DYNAMIC SECTORS (UNDER 3 PRIMARY CATEGORIES) ─────────────────────────
  // GET /user-sectors (Public: active sectors only)
  static async listActiveSectors(req: Request, res: Response) {
    try {
      const categoryRef =
        (typeof req.query.categoryId === 'string' && req.query.categoryId) ||
        (typeof req.query.categoryCode === 'string' && req.query.categoryCode) ||
        undefined;
      const sectors = await UserSectorService.listActiveSectors(categoryRef);
      return ApiResponse.success(res, sectors);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'SECTOR_FETCH_FAILED');
    }
  }

  // GET /admin/user-categories/three
  static async adminListThreeCategoriesWithSectors(_req: Request, res: Response) {
    try {
      const categories = await UserSectorService.listThreeCategoriesWithSectorsAdmin();
      return ApiResponse.success(res, {
        categories,
        moduleKeys: MODULE_KEYS,
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_THREE_CATEGORIES_FAILED');
    }
  }

  // GET /admin/user-categories/:id/sectors
  static async adminListSectors(req: Request, res: Response) {
    try {
      const sectors = await UserSectorService.listSectorsForCategoryAdmin(String(req.params.id));
      return ApiResponse.success(res, sectors);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SECTORS_LIST_FAILED');
    }
  }

  // POST /admin/user-categories/:id/sectors
  static async adminCreateSector(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const sector = await UserSectorService.createSector(String(req.params.id), req.body, actorId);
      return ApiResponse.created(res, sector, 'Sector created successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SECTOR_CREATE_FAILED');
    }
  }

  // PUT /admin/user-sectors/:id
  static async adminUpdateSector(req: Request, res: Response) {
    try {
      const sector = await UserSectorService.updateSector(String(req.params.id), req.body);
      return ApiResponse.success(res, sector, 'Sector updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SECTOR_UPDATE_FAILED');
    }
  }

  // PATCH /admin/user-sectors/:id/toggle
  static async adminToggleSector(req: Request, res: Response) {
    try {
      const sector = await UserSectorService.toggleSectorActive(String(req.params.id), Boolean(req.body?.isActive));
      return ApiResponse.success(res, sector, 'Sector status updated');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SECTOR_TOGGLE_FAILED');
    }
  }

  // DELETE /admin/user-sectors/:id
  static async adminDeleteSector(req: Request, res: Response) {
    try {
      const result = await UserSectorService.deleteSector(String(req.params.id));
      return ApiResponse.success(res, result, 'Sector deleted successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SECTOR_DELETE_FAILED');
    }
  }
}
