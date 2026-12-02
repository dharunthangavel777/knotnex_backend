import { Router } from 'express';
import { UserGroupController } from '../controllers/user_group.controller';

export const userGroupRouter = Router();
userGroupRouter.get('/', UserGroupController.listPublishedGroups);
userGroupRouter.get('/:id/subcategories', UserGroupController.listSubcategoriesByGroup);

export const userSubcategoryRouter = Router();
userSubcategoryRouter.get('/', UserGroupController.listAllPublishedSubcategories);
userSubcategoryRouter.get('/:id', UserGroupController.getSubcategoryDetails);
