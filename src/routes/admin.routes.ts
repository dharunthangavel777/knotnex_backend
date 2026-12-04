import { Router } from 'express';
import { AdminController } from '../controllers/admin.controller';
import { ContentModerationController } from '../controllers/content_moderation.controller';
import { CategoryController } from '../controllers/category.controller';
import { UserGroupController } from '../controllers/user_group.controller';
import { NeedController } from '../controllers/need.controller';
import { authenticate } from '../middleware/auth.middleware';
import { requireAdmin } from '../middleware/role.middleware';

const router = Router();

router.use(authenticate, requireAdmin);

// ─── Centralized Content Moderation & Approvals Workflow ───────────────────────
router.get('/moderation/submissions', ContentModerationController.listAdminSubmissions);
router.get('/moderation/submissions/:entityType/:id', ContentModerationController.getSubmissionDetails);
router.post('/moderation/submissions/:entityType/:id/action', ContentModerationController.moderateSubmission);
router.patch('/moderation/submissions/:entityType/:id', ContentModerationController.moderateSubmission);

router.get('/users', AdminController.listAllUsers);
router.get('/users/:id', AdminController.getUserDetails);
router.patch('/users/:id/ban', AdminController.setBanStatus);
router.patch('/users/:id/verify', AdminController.setVerificationStatus);
router.post('/users/:id/send-reset-password', AdminController.sendUserPasswordReset);
router.get('/feeds/curation', AdminController.getFeedsCuration);
router.patch('/feeds/:postId/action', AdminController.moderateFeedPost);
router.get('/posts', AdminController.getFeedsCuration);
router.patch('/posts/:id', AdminController.editFeedPost);
router.patch('/posts/:id/action', AdminController.moderateFeedPost);
router.delete('/posts/:id', AdminController.deleteFeedPost);

// Reels & Short Videos
router.get('/reels', AdminController.getAdminReels);
router.patch('/reels/:id', AdminController.editReel);
router.patch('/reels/:id/action', AdminController.moderateReel);
router.delete('/reels/:id', AdminController.deleteReel);

// Tickets Clearance via Admin
router.delete('/tickets/:id', AdminController.deleteTicket);
router.post('/tickets/clear', AdminController.clearTickets);

router.patch('/organizations/:id/verify', AdminController.verifyOrganization);
router.get('/campaigns', AdminController.listAdminCampaigns);
router.delete('/campaigns/:id', AdminController.deleteAdminCampaign);

// Organization Verification Management
router.get('/verifications', AdminController.listVerificationRequests);
router.post('/verifications/:id/approve', AdminController.approveVerificationRequest);
router.post('/verifications/:id/reject', AdminController.rejectVerificationRequest);

// Organization Content Verification (Events, Jobs, Schemes)
router.get('/pending-content', AdminController.listPendingContent);
router.get('/verifications/pending-items', AdminController.listPendingContent);

router.post('/events/:id/verify', AdminController.verifyEvent);
router.post('/events/:id/approve', AdminController.verifyEvent);
router.post('/events/:id/reject', AdminController.rejectEvent);

router.post('/jobs/:id/verify', AdminController.verifyJob);
router.post('/jobs/:id/approve', AdminController.verifyJob);
router.post('/jobs/:id/reject', AdminController.rejectJob);

router.post('/schemes/:id/verify', AdminController.verifyScheme);
router.post('/schemes/:id/approve', AdminController.verifyScheme);
router.post('/schemes/:id/reject', AdminController.rejectScheme);

// Content Revisions & Updates Workflow
router.get('/revisions/pending', AdminController.listPendingRevisions);
router.post('/revisions/:id/approve', AdminController.approveRevision);
router.post('/revisions/:id/reject', AdminController.rejectRevision);

router.get('/troubleshooting/deep-link', AdminController.getTroubleshootingDeepLink);

// ─── User Category & Sector Management ────────────────────────────────────────
router.get('/user-categories', CategoryController.adminListCategories);
router.get('/user-categories/three', CategoryController.adminListThreeCategoriesWithSectors);
router.get('/user-categories/:id/sectors', CategoryController.adminListSectors);
router.post('/user-categories/:id/sectors', CategoryController.adminCreateSector);
router.put('/user-sectors/:id', CategoryController.adminUpdateSector);
router.patch('/user-sectors/:id/toggle', CategoryController.adminToggleSector);
router.delete('/user-sectors/:id', CategoryController.adminDeleteSector);
router.post('/user-categories', CategoryController.adminCreateCategory);
router.put('/user-categories/:id', CategoryController.adminUpdateCategory);
router.patch('/user-categories/:id/publish', CategoryController.adminPublishCategory);
router.patch('/user-categories/:id/disable', CategoryController.adminDisableCategory);
router.delete('/user-categories/:id', CategoryController.adminDeleteCategory);

// ─── Two-Level User Groups & Subcategories Management ─────────────────────────
router.get('/user-groups', UserGroupController.adminListGroupsAndSubcategories);
router.post('/user-groups', UserGroupController.adminCreateGroup);
router.put('/user-groups/:id', UserGroupController.adminUpdateGroup);
router.post('/user-groups/:id/subcategories', UserGroupController.adminCreateSubcategory);
router.get('/user-groups/migration-review', UserGroupController.adminListMigrationReview);
router.post('/user-groups/migration-review/assign', UserGroupController.adminAssignMigrationOrganization);

router.put('/user-subcategories/:id', UserGroupController.adminUpdateSubcategory);
router.patch('/user-subcategories/:id/publish', UserGroupController.adminPublishSubcategory);
router.patch('/user-subcategories/:id/disable', UserGroupController.adminDisableSubcategory);
router.delete('/user-subcategories/:id', UserGroupController.adminDeleteSubcategory);
router.get('/user-subcategories/:id/permissions', UserGroupController.adminGetSubcategoryPermissions);
router.put('/user-subcategories/:id/permissions', UserGroupController.adminUpdateSubcategoryPermissions);

// ─── Needs Approval & Publishing Workflow ─────────────────────────────────────
router.get('/needs', NeedController.adminListNeeds);
router.get('/needs/:id', NeedController.adminGetNeedDetails);
router.put('/needs/:id', NeedController.adminEditNeed);
router.delete('/needs/:id', NeedController.adminDeleteNeed);
router.post('/needs/:id/approve', NeedController.adminApproveNeed);
router.post('/needs/:id/reject', NeedController.adminRejectNeed);
router.post('/needs/:id/request-changes', NeedController.adminRequestChangesNeed);
router.post('/needs/:id/publish', NeedController.adminPublishNeed);
router.post('/needs/:id/unpublish', NeedController.adminUnpublishNeed);
router.post('/needs/:id/archive', NeedController.adminArchiveNeed);
router.post('/needs/:id/close', NeedController.adminCloseNeed);

// ─── Configurable Need Categories ────────────────────────────────────────────
router.get('/need-categories', NeedController.adminListCategories);
router.post('/need-categories', NeedController.adminCreateCategory);
router.put('/need-categories/:id', NeedController.adminUpdateCategory);
router.patch('/need-categories/:id/toggle', NeedController.adminToggleCategory);

router.get('/audit-logs', AdminController.getAuditLogs);

export default router;
