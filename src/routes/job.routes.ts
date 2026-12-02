import { Router } from 'express';
import { JobController } from '../controllers/job.controller';
import { authenticate, optionalAuthenticate } from '../middleware/auth.middleware';
import { requireOrgOrAdmin } from '../middleware/role.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import { validate } from '../middleware/validator.middleware';
import { createJobSchema, updateJobSchema } from '../validators/job.validator';

import { ApplicationController } from '../controllers/application.controller';

const router = Router();

router.post('/', authenticate, requireOrgOrAdmin, requirePermission('careers', 'canCreate'), validate(createJobSchema), JobController.createJob);
router.get('/', optionalAuthenticate, JobController.listJobs);
router.get('/:id', optionalAuthenticate, JobController.getJobById);
router.patch('/:id', authenticate, requireOrgOrAdmin, requirePermission('careers', 'canEdit'), validate(updateJobSchema), JobController.updateJob);
router.delete('/:id', authenticate, requireOrgOrAdmin, requirePermission('careers', 'canDelete'), JobController.deleteJob);
router.post('/:id/save', authenticate, JobController.saveJob);
router.get('/:id/similar', optionalAuthenticate, JobController.getSimilarJobs);

// Applications under job
router.get('/:id/applications', authenticate, requireOrgOrAdmin, (req, res) => {
  req.params.jobId = req.params.id;
  return ApplicationController.listByJob(req, res);
});
router.patch('/:id/applications/:appId/stage', authenticate, requireOrgOrAdmin, (req, res) => {
  req.params.id = req.params.appId;
  return ApplicationController.updateStage(req, res);
});

export default router;
