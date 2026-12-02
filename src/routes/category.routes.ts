import { Router } from 'express';
import { CategoryController } from '../controllers/category.controller';

const router = Router();

// Public / Flutter category endpoints
router.get('/', CategoryController.listPublishedCategories);
router.get('/:id/permissions', CategoryController.getCategoryPermissions);

export default router;
