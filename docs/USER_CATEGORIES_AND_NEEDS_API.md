# KnotNex User Categories, RBAC & Needs Module API Documentation

## 1. User Category Management Endpoints

### Public / Registration (Flutter User App)
- `GET /api/v1/user-categories` — Lists all `PUBLISHED` user categories sorted by `displayOrder`, including `code`, `name`, `shortLabel`, `description`, `examples`, `accountType` (`USER | ORGANIZATION`), `requiresVerification`, `canAccessOrgDashboard`, and permission matrix. Optional `?accountType=USER|ORGANIZATION`.
- `GET /api/v1/user-categories/:id/permissions` — Returns structured permissions (`permissions`, `allowedModules`, `blockedModules`) for a category ID or code.

### Session Access & RBAC Discovery
- `GET /api/v1/auth/my-permissions` (Authenticated) — Authoritative category and permission matrix resolved server-side from PostgreSQL. Returns `canAccessOrgDashboard`, `isOrgVerified`, `category`, `organization`, `permissions`, `allowedModules`, `blockedModules`.
- `GET /api/v1/organizations/access` (Authenticated) — Organization Dashboard feature access summary including `needsAccess: boolean`.

### Admin Category Management (`requireAdmin`)
- `GET /api/v1/admin/user-categories` — Lists all categories (`DRAFT`, `PUBLISHED`, `DISABLED`) with active `userCount` and `orgCount`.
- `POST /api/v1/admin/user-categories` — Creates a new dynamic category and permission matrix (`modules`).
- `PUT /api/v1/admin/user-categories/:id` — Updates category details and module permissions matrix.
- `PATCH /api/v1/admin/user-categories/:id/publish` — Publishes a category so it appears dynamically in registration/onboarding.
- `PATCH /api/v1/admin/user-categories/:id/disable` — Disables a non-core category.
- `DELETE /api/v1/admin/user-categories/:id` — Deletes a non-system category only when 0 users/organizations are assigned.

---

## 2. Role-Based Organization Enforcement (`requirePermission`)
- **`GENERAL_USER`**: `canAccessOrgDashboard = false`. Blocked (`403`) from all Organization Dashboard & org CRUD APIs.
- **`KNOTNEX_ORG`**: Full Organization Dashboard access (`events`, `careers`, `schemes`, `needs`, `volunteers`, `applications`, `analytics`, `org_profile`).
- **`OTHER_ORG`**: Restricted Organization Dashboard access (`events`, `careers`, `schemes`, `applications`, `analytics`, `org_profile`). **Strictly blocked (`403 MODULE_PERMISSION_DENIED`) from all `/needs` and `/organization/needs` write/management endpoints.**

---

## 3. Needs Module Endpoints

### Public & Supporter Endpoints (Flutter User App)
- `GET /api/v1/needs` — Lists published/open needs (`status IN ('PUBLISHED', 'PARTIALLY_FULFILLED')`). Supports `?search=`, `?needType=`, `?urgencyLevel=`, `?city=`, `?supportMethod=`, `?page=`, `?limit=`.
- `GET /api/v1/needs/:id` — Full Need details, remaining quantity, financial progress, organization details, and support methods.
- `POST /api/v1/needs/:id/support` (Authenticated) — Submits a pledge/support commitment (`PRODUCT | QUANTITY | FINANCIAL | VOLUNTEER | SERVICE`). Enforces transactional lock, duplicate submission prevention (`409`), and over-fulfilment guard (`409`).
- `GET /api/v1/user/my-supported-needs` (Authenticated) — Returns the user's need contribution history and verification status.

### Organization Endpoints (`requirePermission('needs', ...)`)
- `GET /api/v1/organization/needs` — Lists the organization's needs across all lifecycle states.
- `POST /api/v1/organization/needs` — Creates a new Need (`DRAFT` or `PENDING_APPROVAL` if `submitForApproval: true`). Never auto-publishes.
- `PUT /api/v1/organization/needs/:id` — Updates editable Need details.
- `POST /api/v1/organization/needs/:id/submit` — Submits Draft/Rejected/Changes-Requested Need for Admin approval.
- `GET /api/v1/organization/needs/:id/contributions` — Lists supporter commitments for a Need.
- `PATCH /api/v1/organization/needs/:id/contributions/:contributionId/verify` — Marks contribution as `VERIFIED`, `FULFILLED`, or `REJECTED`.

### Admin Approval & Publishing Endpoints (`requireAdmin`)
*Approval and Publishing are strictly separated:*
- `GET /api/v1/admin/needs` — Lists all Needs with status filter and counts (`PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CHANGES_REQUESTED`, `PUBLISHED`, `PARTIALLY_FULFILLED`, `FULFILLED`, `CLOSED`).
- `GET /api/v1/admin/needs/:id` — Full Need inspection including audit trail (`history`) and contributions.
- `POST /api/v1/admin/needs/:id/approve` — Marks Need as `APPROVED` (`is_published` stays `false`).
- `POST /api/v1/admin/needs/:id/reject` — Rejects Need with mandatory reason and notifies organization.
- `POST /api/v1/admin/needs/:id/request-changes` — Sets status `CHANGES_REQUESTED` with mandatory feedback.
- `POST /api/v1/admin/needs/:id/publish` — Publishes an `APPROVED` Need so it appears in the Flutter User App.
- `POST /api/v1/admin/needs/:id/unpublish` — Removes published Need from public app (`APPROVED`).
- `POST /api/v1/admin/needs/:id/close` — Closes Need (`CLOSED`).
