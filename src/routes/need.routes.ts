import { Router } from 'express';
import { NeedController } from '../controllers/need.controller';
import { authenticate, optionalAuthenticate } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';

const router = Router();

// Public / Flutter Needs Endpoints
router.get('/', optionalAuthenticate, NeedController.listPublicNeeds);
router.get('/my-supported', authenticate, NeedController.listMySupportedNeeds);
router.post('/:id/support', authenticate, NeedController.supportNeed);
router.post('/:id/respond', authenticate, NeedController.supportNeed);

// Organization-gated Needs CRUD & Submission (strictly blocked for GENERAL_USER and OTHER_ORG)
router.post('/', authenticate, requirePermission('needs', 'canCreate'), NeedController.createOrgNeed);
router.put('/:id', authenticate, requirePermission('needs', 'canEdit'), NeedController.updateOrgNeed);
router.patch('/:id', authenticate, requirePermission('needs', 'canEdit'), NeedController.updateOrgNeed);
router.post('/:id/submit', authenticate, requirePermission('needs', 'canSubmit'), NeedController.submitOrgNeed);
router.post('/:id/close', authenticate, requirePermission('needs', 'canEdit'), NeedController.closeOrgNeed);
router.get('/:id/contributions', authenticate, requirePermission('needs', 'canView'), NeedController.listOrgNeedContributions);
router.patch(
  '/:id/contributions/:contributionId/verify',
  authenticate,
  requirePermission('needs', 'canManageApplications'),
  NeedController.verifyOrgContribution
);

router.get('/:id', optionalAuthenticate, NeedController.getNeedDetails);

export default router;
