import { Request, Response } from 'express';
import { UserGroupService } from '../services/user_group.service';
import { attachAccessContext } from '../middleware/permission.middleware';
import { ApiResponse } from '../utils/response.util';

export class UserGroupController {
  // ─── PUBLIC / FLUTTER ────────────────────────────────────────────────────────
  static async listPublishedGroups(_req: Request, res: Response) {
    try {
      const groups = await UserGroupService.listPublishedGroups();
      return ApiResponse.success(res, groups);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'GROUP_FETCH_FAILED');
    }
  }

  static async listSubcategoriesByGroup(req: Request, res: Response) {
    try {
      const data = await UserGroupService.listPublishedSubcategoriesByGroup(String(req.params.id));
      return ApiResponse.success(res, data);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'SUBCATEGORY_FETCH_FAILED');
    }
  }

  static async listAllPublishedSubcategories(_req: Request, res: Response) {
    try {
      const subcategories = await UserGroupService.listAllPublishedSubcategories();
      return ApiResponse.success(res, subcategories);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'SUBCATEGORY_FETCH_FAILED');
    }
  }

  static async getSubcategoryDetails(req: Request, res: Response) {
    try {
      const sub = await UserGroupService.getSubcategoryByIdOrCode(String(req.params.id));
      if (!sub || sub.status !== 'PUBLISHED') {
        return ApiResponse.error(res, 'Subcategory not found', 404, 'NOT_FOUND');
      }
      return ApiResponse.success(res, sub);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'SUBCATEGORY_DETAIL_FAILED');
    }
  }

  // ─── AUTHENTICATED USER CATEGORY ─────────────────────────────────────────────
  static async getMyCategory(req: Request, res: Response) {
    try {
      const access = await attachAccessContext(req);
      if (!access) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      return ApiResponse.success(res, {
        group: (access as any).group || null,
        subcategory: (access as any).subcategory || access.category || null,
        canAccessOrgDashboard: access.canAccessOrgDashboard,
        isOrgVerified: access.isOrgVerified,
        organization: access.organization,
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'MY_CATEGORY_FAILED');
    }
  }

  // ─── ADMIN ───────────────────────────────────────────────────────────────────
  static async adminListGroupsAndSubcategories(_req: Request, res: Response) {
    try {
      const data = await UserGroupService.adminListGroupsWithSubcategories();
      return ApiResponse.success(res, data);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_GROUPS_LIST_FAILED');
    }
  }

  static async adminCreateGroup(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const created = await UserGroupService.createGroup(req.body, actorId);
      return ApiResponse.created(res, created, 'User group created successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_GROUP_CREATE_FAILED');
    }
  }

  static async adminUpdateGroup(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await UserGroupService.updateGroup(String(req.params.id), req.body, actorId);
      return ApiResponse.success(res, updated, 'User group updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_GROUP_UPDATE_FAILED');
    }
  }

  static async adminCreateSubcategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const created = await UserGroupService.createSubcategory(String(req.params.id), req.body, actorId);
      return ApiResponse.created(res, created, 'Subcategory created successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUBCATEGORY_CREATE_FAILED');
    }
  }

  static async adminUpdateSubcategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await UserGroupService.updateSubcategory(String(req.params.id), req.body, actorId);
      return ApiResponse.success(res, updated, 'Subcategory updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUBCATEGORY_UPDATE_FAILED');
    }
  }

  static async adminPublishSubcategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await UserGroupService.publishSubcategory(String(req.params.id), actorId);
      return ApiResponse.success(res, updated, 'Subcategory published successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUBCATEGORY_PUBLISH_FAILED');
    }
  }

  static async adminDisableSubcategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await UserGroupService.disableSubcategory(String(req.params.id), actorId, req.body?.reason);
      return ApiResponse.success(res, updated, 'Subcategory disabled successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUBCATEGORY_DISABLE_FAILED');
    }
  }

  static async adminDeleteSubcategory(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const result = await UserGroupService.deleteSubcategory(String(req.params.id), actorId);
      return ApiResponse.success(res, result, 'Subcategory deleted successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUBCATEGORY_DELETE_FAILED');
    }
  }

  static async adminGetSubcategoryPermissions(req: Request, res: Response) {
    try {
      const sub = await UserGroupService.getSubcategoryByIdOrCode(String(req.params.id));
      if (!sub) return ApiResponse.error(res, 'Subcategory not found', 404, 'NOT_FOUND');
      return ApiResponse.success(res, {
        subcategoryId: sub.id,
        canAccessOrgDashboard: sub.canAccessOrgDashboard,
        permissions: sub.permissions,
      });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUB_PERMS_FETCH_FAILED');
    }
  }

  static async adminUpdateSubcategoryPermissions(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const updated = await UserGroupService.updateSubcategoryPermissions(
        String(req.params.id),
        req.body?.permissions || req.body,
        req.body?.canAccessOrgDashboard,
        actorId
      );
      return ApiResponse.success(res, updated, 'Subcategory permissions updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_SUB_PERMS_UPDATE_FAILED');
    }
  }

  static async adminListMigrationReview(_req: Request, res: Response) {
    try {
      const organizations = await UserGroupService.listOrganizationsForMigrationReview();
      return ApiResponse.success(res, organizations);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'MIGRATION_REVIEW_LIST_FAILED');
    }
  }

  static async adminAssignMigrationOrganization(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const { orgId, subcategoryId } = req.body || {};
      if (!orgId || !subcategoryId) {
        return ApiResponse.error(res, 'orgId and subcategoryId are required', 400, 'VALIDATION_ERROR');
      }
      const result = await UserGroupService.reviewAndAssignOrganization(orgId, subcategoryId, actorId);
      return ApiResponse.success(res, result, 'Organization classification reviewed and updated');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'MIGRATION_REVIEW_ASSIGN_FAILED');
    }
  }
}
