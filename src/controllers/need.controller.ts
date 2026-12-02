import { Request, Response } from 'express';
import { NeedService } from '../services/need.service';
import { ApiResponse } from '../utils/response.util';

export class NeedController {
  // ─── PUBLIC / USER APP ───────────────────────────────────────────────────────
  static async listPublicNeeds(req: Request, res: Response) {
    try {
      const result = await NeedService.listPublicNeeds({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        needType: typeof req.query.needType === 'string' ? req.query.needType : undefined,
        urgencyLevel: typeof req.query.urgencyLevel === 'string' ? req.query.urgencyLevel : undefined,
        city: typeof req.query.city === 'string' ? req.query.city : undefined,
        orgId: typeof req.query.orgId === 'string' ? req.query.orgId : undefined,
        supportMethod: typeof req.query.supportMethod === 'string' ? req.query.supportMethod : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return ApiResponse.success(res, result.items, undefined, 200, result.pagination);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'NEEDS_LIST_FAILED');
    }
  }

  static async getNeedDetails(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = user?.id ? await NeedService.resolveOrgIdForUser(user.id, user.orgId) : null;
      const need = await NeedService.getNeedDetails(String(req.params.id), {
        userId: user?.id,
        isAdmin: user?.role === 'admin',
        orgId,
      });
      return ApiResponse.success(res, need);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'NEED_DETAIL_FAILED');
    }
  }

  static async supportNeed(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id;
      if (!userId) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      const result = await NeedService.supportNeed(String(req.params.id), userId, req.body || {});
      return ApiResponse.created(res, result, 'Support commitment recorded successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'NEED_SUPPORT_FAILED');
    }
  }

  static async listMySupportedNeeds(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id;
      if (!userId) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      const items = await NeedService.listUserSupportedNeeds(userId);
      return ApiResponse.success(res, items);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'SUPPORTED_NEEDS_FAILED');
    }
  }

  // ─── ORGANIZATION ENDPOINTS (PERMISSION GUARDED) ─────────────────────────────
  static async listOrgNeeds(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const items = await NeedService.listOrgNeeds(orgId, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      return ApiResponse.success(res, items);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_NEEDS_LIST_FAILED');
    }
  }

  static async createOrgNeed(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const created = await NeedService.createOrgNeed(orgId, user.id, req.body || {});
      return ApiResponse.created(res, created, 'Need created successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_NEED_CREATE_FAILED');
    }
  }

  static async updateOrgNeed(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const updated = await NeedService.updateOrgNeed(orgId, String(req.params.id), user.id, req.body || {});
      return ApiResponse.success(res, updated, 'Need updated successfully');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_NEED_UPDATE_FAILED');
    }
  }

  static async submitOrgNeed(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const submitted = await NeedService.submitNeedForApproval(orgId, String(req.params.id), user.id);
      return ApiResponse.success(res, submitted, 'Need submitted for Admin approval');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_NEED_SUBMIT_FAILED');
    }
  }

  static async listOrgNeedContributions(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const items = await NeedService.listNeedContributions(orgId, String(req.params.id));
      return ApiResponse.success(res, items);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_CONTRIB_LIST_FAILED');
    }
  }

  static async verifyOrgContribution(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      if (!orgId) {
        return ApiResponse.error(res, 'Organization context not found', 403, 'ORG_NOT_FOUND');
      }
      const updated = await NeedService.verifyContribution(
        orgId,
        String(req.params.id),
        String(req.params.contributionId),
        user.id,
        req.body || {}
      );
      return ApiResponse.success(res, updated, 'Contribution status updated');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_CONTRIB_VERIFY_FAILED');
    }
  }

  static async closeOrgNeed(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const orgId = req.accessContext?.organization?.id || (await NeedService.resolveOrgIdForUser(user.id, user.orgId));
      const closed = await NeedService.closeNeed(String(req.params.id), user.id, {
        isAdmin: user?.role === 'admin',
        orgId,
        remarks: req.body?.remarks,
      });
      return ApiResponse.success(res, closed, 'Need closed');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ORG_NEED_CLOSE_FAILED');
    }
  }

  // ─── ADMIN WORKFLOWS ─────────────────────────────────────────────────────────
  static async adminListNeeds(req: Request, res: Response) {
    try {
      const data = await NeedService.listAdminNeeds({
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return ApiResponse.success(res, data);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEEDS_LIST_FAILED');
    }
  }

  static async adminGetNeedDetails(req: Request, res: Response) {
    try {
      const item = await NeedService.adminGetNeedDetails(String(req.params.id));
      return ApiResponse.success(res, item);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_DETAIL_FAILED');
    }
  }

  static async adminApproveNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const item = await NeedService.adminApproveNeed(String(req.params.id), actorId, req.body?.feedback);
      return ApiResponse.success(res, item, 'Need approved (ready for publishing)');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_APPROVE_FAILED');
    }
  }

  static async adminRejectNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const reason = req.body?.reason || req.body?.feedback;
      const item = await NeedService.adminRejectNeed(String(req.params.id), actorId, reason);
      return ApiResponse.success(res, item, 'Need rejected');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_REJECT_FAILED');
    }
  }

  static async adminRequestChangesNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const feedback = req.body?.feedback || req.body?.reason;
      const item = await NeedService.adminRequestChangesNeed(String(req.params.id), actorId, feedback);
      return ApiResponse.success(res, item, 'Changes requested from organization');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_CHANGES_FAILED');
    }
  }

  static async adminPublishNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const item = await NeedService.adminPublishNeed(String(req.params.id), actorId, req.body?.remarks);
      return ApiResponse.success(res, item, 'Need published to KnotNex User App');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_PUBLISH_FAILED');
    }
  }

  static async adminUnpublishNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const item = await NeedService.adminUnpublishNeed(String(req.params.id), actorId, req.body?.remarks);
      return ApiResponse.success(res, item, 'Need unpublished');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_UNPUBLISH_FAILED');
    }
  }

  static async adminCloseNeed(req: Request, res: Response) {
    try {
      const actorId = (req as any).user?.id || null;
      const item = await NeedService.closeNeed(String(req.params.id), actorId, {
        isAdmin: true,
        remarks: req.body?.remarks || req.body?.reason,
      });
      return ApiResponse.success(res, item, 'Need closed');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, error.statusCode || 500, 'ADMIN_NEED_CLOSE_FAILED');
    }
  }
}
