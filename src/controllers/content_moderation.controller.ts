import { Request, Response } from 'express';
import { ContentModerationService } from '../services/content_moderation.service';
import { ApiResponse } from '../utils/response.util';
import { logger } from '../config/logger';

export class ContentModerationController {
  /**
   * Admin: List all organization content submissions across types & statuses
   */
  static async listAdminSubmissions(req: Request, res: Response) {
    try {
      const {
        entityType,
        status,
        search,
        page = '1',
        limit = '20',
      } = req.query as Record<string, string>;

      const results = await ContentModerationService.listModerationSubmissions({
        entityType: entityType ? (entityType as any) : undefined,
        status: status ? (status as any) : undefined,
        search,
        page: parseInt(page, 10) || 1,
        limit: parseInt(limit, 10) || 20,
      });

      return ApiResponse.success(res, results, 'Content submissions fetched successfully');
    } catch (error: any) {
      logger.error('[ContentModerationController] listAdminSubmissions error', { error: error.message });
      return ApiResponse.error(res, error.message, 500);
    }
  }

  /**
   * Admin: Get comprehensive details of a submission + full audit history
   */
  static async getSubmissionDetails(req: Request, res: Response) {
    try {
      const { entityType, id } = req.params;
      if (!entityType || !id) {
        return ApiResponse.error(res, 'Entity type and ID are required', 400);
      }

      const result = await ContentModerationService.getSubmissionDetails(entityType, id);
      return ApiResponse.success(res, result, 'Submission details retrieved successfully');
    } catch (error: any) {
      logger.error('[ContentModerationController] getSubmissionDetails error', { error: error.message });
      const status = error.message?.includes('not found') ? 404 : 500;
      return ApiResponse.error(res, error.message, status);
    }
  }

  /**
   * Admin: Perform moderation action (approve, reject, request_changes, unpublish, suspend, archive)
   */
  static async moderateSubmission(req: Request, res: Response) {
    try {
      const { entityType, id } = req.params;
      const { action, feedback, rejectionReason, changesRequested } = req.body;
      const adminId = req.user!.id;

      if (!action) {
        return ApiResponse.error(res, 'Action is required', 400);
      }

      if ((action === 'reject' || action === 'request_changes') && !feedback && !rejectionReason && !changesRequested) {
        return ApiResponse.error(
          res,
          `Feedback explanation is required for ${action.replace('_', ' ')}`,
          400
        );
      }

      const result = await ContentModerationService.moderateContent({
        adminId,
        action: action as any,
        entityType,
        id,
        feedback: feedback || rejectionReason || changesRequested,
        rejectionReason: rejectionReason || feedback,
      });

      return ApiResponse.success(res, result, `Content successfully marked as ${result.approvalStatus}`);
    } catch (error: any) {
      logger.error('[ContentModerationController] moderateSubmission error', { error: error.message });
      return ApiResponse.error(res, error.message, 500);
    }
  }

  /**
   * Organization: List submissions for their own org across tabs
   */
  static async listOrgSubmissions(req: Request, res: Response) {
    try {
      const orgId = req.params.orgId || req.user?.orgId;
      if (!orgId) {
        return ApiResponse.error(res, 'Organization ID is required', 400);
      }

      const {
        tab = 'pending',
        entityType,
        type,
        search,
        page = '1',
        limit = '20',
      } = req.query as Record<string, string>;

      const results = await ContentModerationService.listOrgSubmissions(orgId, {
        tab: tab as any,
        type: (type || entityType) as any,
        search,
        page: parseInt(page, 10) || 1,
        limit: parseInt(limit, 10) || 20,
      });

      return ApiResponse.success(res, results, 'Organization submissions fetched successfully');
    } catch (error: any) {
      logger.error('[ContentModerationController] listOrgSubmissions error', { error: error.message });
      return ApiResponse.error(res, error.message, 500);
    }
  }

  /**
   * Organization: Submit a Draft or Changes_Requested item for Admin Review
   */
  static async submitForApproval(req: Request, res: Response) {
    try {
      const { entityType, id } = req.params;
      const orgId = req.params.orgId || req.user?.orgId;
      const userId = req.user!.id;

      if (!orgId) {
        return ApiResponse.error(res, 'Organization ID is required', 400);
      }
      if (!entityType || !id) {
        return ApiResponse.error(res, 'Entity type and ID are required', 400);
      }

      const result = await ContentModerationService.submitForApproval(
        entityType,
        id,
        orgId,
        userId
      );

      return ApiResponse.success(res, result, 'Content submitted for admin approval');
    } catch (error: any) {
      logger.error('[ContentModerationController] submitForApproval error', { error: error.message });
      return ApiResponse.error(res, error.message, 500);
    }
  }
}

