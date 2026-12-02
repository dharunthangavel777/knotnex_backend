import { Router } from 'express';
import { SchemeController } from '../controllers/scheme.controller';
import { authenticate, optionalAuthenticate } from '../middleware/auth.middleware';
import { requireOrgOrAdmin, requireOrganizationOwnership } from '../middleware/role.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import { validate } from '../middleware/validator.middleware';
import { createSchemeSchema, updateSchemeSchema, applySchemeSchema, updateSchemeApplicationStatusSchema } from '../validators/scheme.validator';

const router = Router();

router.post('/', authenticate, requireOrgOrAdmin, requirePermission('schemes', 'canCreate'), validate(createSchemeSchema), SchemeController.createScheme);
router.get('/', optionalAuthenticate, SchemeController.listSchemes);
router.get('/applications/:appId', authenticate, requireOrgOrAdmin, SchemeController.getApplicationById);
router.patch('/applications/:appId/status', authenticate, requireOrgOrAdmin, requirePermission('schemes', 'canManageApplications'), validate(updateSchemeApplicationStatusSchema), SchemeController.updateApplicationStatus);
router.get('/org/:orgId/applications', authenticate, requireOrganizationOwnership('orgId'), SchemeController.getOrgSchemeApplications);
router.get('/:id', optionalAuthenticate, SchemeController.getSchemeById);
router.patch('/:id', authenticate, requireOrgOrAdmin, requirePermission('schemes', 'canEdit'), validate(updateSchemeSchema), SchemeController.updateScheme);
router.delete('/:id', authenticate, requireOrgOrAdmin, requirePermission('schemes', 'canDelete'), SchemeController.deleteScheme);
router.post('/:id/apply', authenticate, validate(applySchemeSchema), SchemeController.applyForScheme);
router.post('/:id/save', authenticate, SchemeController.saveScheme);
router.delete('/:id/save', authenticate, SchemeController.unsaveScheme);
router.get('/:id/applications', authenticate, requireOrgOrAdmin, SchemeController.listApplications);
router.patch('/:id/applications/:appId/status', authenticate, requireOrgOrAdmin, validate(updateSchemeApplicationStatusSchema), SchemeController.updateApplicationStatus);

export default router;
