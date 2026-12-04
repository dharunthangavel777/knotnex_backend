import { Router } from 'express';

// ─── Feature-First Routes (New Architecture) ─────────────────────────────────
import authRoutes from '../features/auth/auth.routes';

// ─── Layered Routes (Existing — kept for compatibility) ──────────────────────
import userRoutes from './user.routes';
import profileRoutes from './profile.routes';
import organizationRoutes from './organization.routes';
import eventRoutes from './event.routes';
import registrationRoutes from './registration.routes';
import jobRoutes from './job.routes';
import applicationRoutes from './application.routes';
import schemeRoutes from './scheme.routes';
import campaignRoutes from './campaign.routes';
import postRoutes from './post.routes';
import chatRoutes from './chat.routes';
import notificationRoutes from './notification.routes';
import ticketRoutes from './ticket.routes';
import searchRoutes from './search.routes';
import uploadRoutes from './upload.routes';
import analyticsRoutes from './analytics.routes';
import adminRoutes from './admin.routes';
import verificationRoutes from './verification.routes';
import emailRoutes from './email.routes';
import healthRoutes from './health.routes';
import categoryRoutes from './category.routes';
import { CategoryController } from '../controllers/category.controller';
import needRoutes from './need.routes';
import { userGroupRouter, userSubcategoryRouter } from './user_group.routes';
import { authenticate } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import { NeedController } from '../controllers/need.controller';

const masterRouter = Router();

// ─── Health ───────────────────────────────────────────────────────────────────
masterRouter.use('/health', healthRoutes);

// ─── Auth (Feature-First implementation) ─────────────────────────────────────
masterRouter.use('/auth', authRoutes);

// ─── User / Profile ───────────────────────────────────────────────────────────
masterRouter.use('/users', userRoutes);
masterRouter.use('/profiles', profileRoutes);

// ─── Organization ─────────────────────────────────────────────────────────────
masterRouter.use('/organizations', organizationRoutes);

// ─── Events & Registrations ───────────────────────────────────────────────────
masterRouter.use('/events', eventRoutes);
masterRouter.use('/registrations', registrationRoutes);

// ─── Jobs & Applications ─────────────────────────────────────────────────────
masterRouter.use('/jobs', jobRoutes);
masterRouter.use('/applications', applicationRoutes);

// ─── Schemes ──────────────────────────────────────────────────────────────────
masterRouter.use('/schemes', schemeRoutes);
masterRouter.use('/campaigns', campaignRoutes);

// ─── Community / Posts ────────────────────────────────────────────────────────
masterRouter.use('/posts', postRoutes);

// ─── Real-time Chat ───────────────────────────────────────────────────────────
masterRouter.use('/chat', chatRoutes);

// ─── Notifications ────────────────────────────────────────────────────────────
masterRouter.use('/notifications', notificationRoutes);

// ─── Support Tickets ──────────────────────────────────────────────────────────
masterRouter.use('/tickets', ticketRoutes);

// ─── Search ───────────────────────────────────────────────────────────────────
masterRouter.use('/search', searchRoutes);

// ─── File Uploads ─────────────────────────────────────────────────────────────
masterRouter.use('/uploads', uploadRoutes);
masterRouter.use('/media', uploadRoutes);

// ─── Analytics ────────────────────────────────────────────────────────────────
masterRouter.use('/analytics', analyticsRoutes);

// ─── Verification & Category ──────────────────────────────────────────────────
masterRouter.use('/verifications', verificationRoutes);
masterRouter.use('/user-categories', categoryRoutes);
masterRouter.get('/user-sectors', CategoryController.listActiveSectors);
masterRouter.use('/user-groups', userGroupRouter);
masterRouter.use('/user-subcategories', userSubcategoryRouter);

// ─── Needs Module (Public + Org-gated + User Support History) ────────────────
masterRouter.get('/need-categories', NeedController.listActiveCategories);
masterRouter.use('/needs', needRoutes);
masterRouter.get('/user/needs', NeedController.listPublicNeeds);
masterRouter.get('/user/needs/:id', NeedController.getNeedDetails);
masterRouter.post('/user/needs/:id/respond', authenticate, NeedController.supportNeed);
masterRouter.get('/user/my-supported-needs', authenticate, NeedController.listMySupportedNeeds);

// Organization Needs (/organization/needs & /org/needs aliases)
const registerOrgNeedRoutes = (prefix: string) => {
  masterRouter.get(`${prefix}/needs`, authenticate, requirePermission('needs', 'canView'), NeedController.listOrgNeeds);
  masterRouter.get(`${prefix}/needs/:id`, authenticate, requirePermission('needs', 'canView'), NeedController.getOrgNeedDetails);
  masterRouter.post(`${prefix}/needs`, authenticate, requirePermission('needs', 'canCreate'), NeedController.createOrgNeed);
  masterRouter.put(`${prefix}/needs/:id`, authenticate, requirePermission('needs', 'canEdit'), NeedController.updateOrgNeed);
  masterRouter.delete(`${prefix}/needs/:id`, authenticate, requirePermission('needs', 'canDelete'), NeedController.deleteOrgDraftNeed);
  masterRouter.post(`${prefix}/needs/:id/submit`, authenticate, requirePermission('needs', 'canSubmit'), NeedController.submitOrgNeed);
  masterRouter.post(`${prefix}/needs/:id/resubmit`, authenticate, requirePermission('needs', 'canSubmit'), NeedController.resubmitOrgNeed);
  masterRouter.post(`${prefix}/needs/:id/complete`, authenticate, requirePermission('needs', 'canEdit'), NeedController.completeOrgNeed);
  masterRouter.get(`${prefix}/needs/:id/contributions`, authenticate, requirePermission('needs', 'canView'), NeedController.listOrgNeedContributions);
  masterRouter.patch(
    `${prefix}/needs/:id/contributions/:contributionId/verify`,
    authenticate,
    requirePermission('needs', 'canManageApplications'),
    NeedController.verifyOrgContribution
  );
  masterRouter.post(`${prefix}/needs/:id/close`, authenticate, requirePermission('needs', 'canEdit'), NeedController.closeOrgNeed);
};
registerOrgNeedRoutes('/organization');
registerOrgNeedRoutes('/org');

// ─── Admin ────────────────────────────────────────────────────────────────────
masterRouter.use('/admin', adminRoutes);
masterRouter.use('/emails', emailRoutes);

export default masterRouter;
