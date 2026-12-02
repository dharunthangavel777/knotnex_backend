import { Request, Response, NextFunction } from 'express';
import { ApiResponse } from '../utils/response.util';
import { CategoryService, ModuleKey } from '../services/category.service';
import { UserRole } from '../types/enums';

export type PermissionFlag =
  | 'canView'
  | 'canCreate'
  | 'canEdit'
  | 'canDelete'
  | 'canSubmit'
  | 'canPublish'
  | 'canManageApplications'
  | 'canViewAnalytics';

declare global {
  namespace Express {
    interface Request {
      accessContext?: Awaited<ReturnType<typeof CategoryService.resolveEffectiveAccess>>;
    }
  }
}

/**
 * Resolves and caches the authenticated user's category and effective permissions on req.accessContext.
 */
export async function attachAccessContext(req: Request): Promise<any> {
  if (!req.user) return null;
  if (req.accessContext) return req.accessContext;
  const ctx = await CategoryService.resolveEffectiveAccess({
    id: req.user.id,
    role: req.user.role,
    orgId: req.user.orgId,
    isVerified: req.user.isVerified,
  });
  req.accessContext = ctx;
  return ctx;
}

/**
 * Ensures the authenticated user is allowed to access the Organization Web Dashboard.
 * Strictly blocks GENERAL_USER or unverified/pending organizations.
 */
export const requireOrgDashboardAccess = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<any> => {
  if (!req.user) {
    return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  if (req.user.role === UserRole.ADMIN) {
    await attachAccessContext(req);
    return next();
  }

  try {
    const ctx = await attachAccessContext(req);
    if (!ctx?.canAccessOrgDashboard) {
      return ApiResponse.error(
        res,
        'Organization Dashboard access is restricted to Admin-approved Organization accounts.',
        403,
        'ORG_DASHBOARD_FORBIDDEN'
      );
    }
    return next();
  } catch (err: any) {
    return ApiResponse.error(res, err.message || 'Authorization failed', 500, 'AUTHZ_ERROR');
  }
};

/**
 * Dynamic server-side RBAC check against database category_permissions.
 */
export const requirePermission = (
  moduleKey: ModuleKey | string,
  action: PermissionFlag = 'canView'
) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<any> => {
    if (!req.user) {
      return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }

    if (req.user.role === UserRole.ADMIN) {
      await attachAccessContext(req);
      return next();
    }

    try {
      const ctx = await attachAccessContext(req);

      const isOrgScopedModule = ![
        'user_app',
        'tickets',
      ].includes(moduleKey);

      if (isOrgScopedModule && !ctx?.canAccessOrgDashboard) {
        return ApiResponse.error(
          res,
          'Access denied. Your account category does not permit Organization Dashboard operations.',
          403,
          'CATEGORY_ACCESS_FORBIDDEN'
        );
      }

      const modPerm = ctx?.permissions?.[moduleKey];
      const granted = Boolean(modPerm && modPerm[action]);

      if (!granted) {
        return ApiResponse.error(
          res,
          `Access denied: your category (${ctx?.category?.name || 'Current User'}) does not have "${action}" permission on "${moduleKey}".`,
          403,
          'MODULE_PERMISSION_DENIED'
        );
      }

      return next();
    } catch (err: any) {
      return ApiResponse.error(res, err.message || 'Permission verification failed', 500, 'AUTHZ_ERROR');
    }
  };
};
