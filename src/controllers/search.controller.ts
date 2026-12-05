import { Request, Response } from 'express';
import { SearchCategoryType, SearchService } from '../services/search.service';
import { ApiResponse } from '../utils/response.util';

export class SearchController {
  static async universalSearch(req: Request, res: Response) {
    try {
      const q = (req.query.q as string) || '';
      const type = ((req.query.type as string) || 'all') as SearchCategoryType;
      const page = parseInt((req.query.page as string) || '1', 10);
      const limit = parseInt((req.query.limit as string) || '20', 10);
      const userId = (req as any).user?.id as string | undefined;

      const results = await SearchService.universalSearch({
        q,
        type,
        page,
        limit,
        userId,
      });
      return ApiResponse.success(res, results);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'SEARCH_FAILED');
    }
  }

  static searchByType(fixedType: SearchCategoryType) {
    return async (req: Request, res: Response) => {
      try {
        const q = (req.query.q as string) || '';
        const page = parseInt((req.query.page as string) || '1', 10);
        const limit = parseInt((req.query.limit as string) || '20', 10);
        const userId = (req as any).user?.id as string | undefined;

        const results = await SearchService.universalSearch({
          q,
          type: fixedType,
          page,
          limit,
          userId,
        });
        return ApiResponse.success(res, results);
      } catch (error: any) {
        return ApiResponse.error(res, error.message, 500, 'SEARCH_FAILED');
      }
    };
  }

  static async discover(req: Request, res: Response) {
    try {
      const page = parseInt((req.query.page as string) || '1', 10);
      const limit = parseInt((req.query.limit as string) || '24', 10);
      const userId = (req as any).user?.id as string | undefined;

      const results = await SearchService.getDiscoveryFeed({ page, limit, userId });
      return ApiResponse.success(res, results);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'DISCOVERY_FAILED');
    }
  }

  static async trending(_req: Request, res: Response) {
    try {
      const data = await SearchService.getTrendingSearches();
      return ApiResponse.success(res, data);
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'TRENDING_FAILED');
    }
  }

  static async suggestions(req: Request, res: Response) {
    try {
      const q = (req.query.q as string) || '';
      const suggestions = await SearchService.getSuggestions(q);
      return ApiResponse.success(res, { suggestions });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'SUGGESTIONS_FAILED');
    }
  }

  static async getRecent(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id as string;
      const items = await SearchService.getRecentSearches(userId);
      return ApiResponse.success(res, { items });
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'RECENT_SEARCH_FAILED');
    }
  }

  static async clearRecent(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id as string;
      await SearchService.clearRecentSearches(userId);
      return ApiResponse.success(res, { cleared: true }, 'Recent searches cleared');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 500, 'CLEAR_RECENT_FAILED');
    }
  }
}
