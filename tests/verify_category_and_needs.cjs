const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// Inject mocked DB module into Node require cache BEFORE importing compiled services
const dbPath = require.resolve('../dist/config/database');
const calls = [];
let queryHandler = async () => ({ rows: [] });
let clientHandler = async () => ({
  query: async () => ({ rows: [] }),
  release: () => {},
});

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: (...args) => {
      calls.push(args);
      return queryHandler(...args);
    },
    getClient: () => clientHandler(),
    pool: { query: () => ({ rows: [] }), on: () => {} },
  },
};

const { CategoryService } = require('../dist/services/category.service');
const { UserSectorService } = require('../dist/services/user_sector.service');
const { NeedService } = require('../dist/services/need.service');
const { requirePermission } = require('../dist/middleware/permission.middleware');

function createMockRes() {
  const res = {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    },
  };
  return res;
}

describe('RBAC & Category Access Enforcement', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('blocks OTHER_ORG from needs.canCreate with 403 MODULE_PERMISSION_DENIED', async () => {
    let step = 0;
    queryHandler = async () => {
      step += 1;
      if (step === 1) {
        return {
          rows: [{
            id: 'u-other',
            email: 'college@edu.in',
            full_name: 'ABC College',
            role: 'organization',
            is_verified: true,
            is_banned: false,
            user_category_id: 'cat-other',
            user_category_code: 'OTHER_ORG',
          }],
        };
      }
      if (step === 2) {
        return {
          rows: [{
            id: 'org-other',
            name: 'ABC College',
            slug: 'abc-college',
            type: 'School',
            is_verified: true,
            user_category_id: 'cat-other',
            user_category_code: 'OTHER_ORG',
          }],
        };
      }
      if (step === 3) {
        return {
          rows: [{
            id: 'cat-other',
            code: 'OTHER_ORG',
            name: 'Other Organization',
            account_type: 'ORGANIZATION',
            status: 'PUBLISHED',
            can_access_org_dashboard: true,
          }],
        };
      }
      return {
        rows: [
          { module_key: 'org_dashboard', can_view: true },
          { module_key: 'events', can_view: true, can_create: true },
          { module_key: 'needs', can_view: false, can_create: false, can_edit: false },
        ],
      };
    };

    const req = { user: { id: 'u-other', role: 'organization', isVerified: true } };
    const res = createMockRes();
    let nextCalled = false;

    await requirePermission('needs', 'canCreate')(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.payload.error.code, 'MODULE_PERMISSION_DENIED');
  });

  it('allows KNOTNEX_ORG on needs.canCreate', async () => {
    let step = 0;
    queryHandler = async () => {
      step += 1;
      if (step === 1) {
        return {
          rows: [{
            id: 'u-ngo',
            role: 'organization',
            is_verified: true,
            is_banned: false,
            user_category_id: 'cat-ngo',
            user_category_code: 'KNOTNEX_ORG',
          }],
        };
      }
      if (step === 2) {
        return {
          rows: [{
            id: 'org-ngo',
            name: 'Inclusion NGO',
            is_verified: true,
            user_category_id: 'cat-ngo',
            user_category_code: 'KNOTNEX_ORG',
          }],
        };
      }
      if (step === 3) {
        return {
          rows: [{
            id: 'cat-ngo',
            code: 'KNOTNEX_ORG',
            name: 'KnotNex Organization',
            account_type: 'ORGANIZATION',
            status: 'PUBLISHED',
            can_access_org_dashboard: true,
          }],
        };
      }
      return {
        rows: [
          { module_key: 'org_dashboard', can_view: true },
          { module_key: 'needs', can_view: true, can_create: true },
        ],
      };
    };

    const req = { user: { id: 'u-ngo', role: 'organization', isVerified: true } };
    const res = createMockRes();
    let nextCalled = false;

    await requirePermission('needs', 'canCreate')(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(req.accessContext.category.code, 'KNOTNEX_ORG');
  });

  it('blocks GENERAL_USER from Org Dashboard routes cleanly with 403', async () => {
    let step = 0;
    queryHandler = async () => {
      step += 1;
      if (step === 1) return { rows: [{ id: 'u-gen', role: 'user', is_verified: true, is_banned: false, user_category_code: 'GENERAL_USER' }] };
      if (step === 2) return { rows: [] };
      if (step === 3) {
        return {
          rows: [{
            id: 'cat-gen',
            code: 'GENERAL_USER',
            name: 'General User',
            account_type: 'USER',
            status: 'PUBLISHED',
            can_access_org_dashboard: false,
          }],
        };
      }
      return { rows: [{ module_key: 'user_app', can_view: true }] };
    };

    const req = { user: { id: 'u-gen', role: 'user' } };
    const res = createMockRes();
    let nextCalled = false;

    await requirePermission('events', 'canCreate')(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.payload.error.code, 'CATEGORY_ACCESS_FORBIDDEN');
  });

  it('prevents disabling core system categories GENERAL_USER & KNOTNEX_ORG', async () => {
    const orig = CategoryService.getCategoryByIdOrCode;
    CategoryService.getCategoryByIdOrCode = async () => ({
      id: 'cat-gen',
      code: 'GENERAL_USER',
      name: 'General User',
      status: 'PUBLISHED',
    });

    await assert.rejects(
      () => CategoryService.disableCategory('cat-gen', 'admin-1'),
      /Core default system categories cannot be disabled/
    );
    CategoryService.getCategoryByIdOrCode = orig;
  });
});

describe('Needs Module Lifecycle & Safeguards', () => {
  it('enforces separate Approve & Publish (cannot publish non-approved Need)', async () => {
    queryHandler = async () => ({
      rows: [{
        id: '11111111-1111-1111-1111-111111111111',
        title: 'Assistive Tablets',
        status: 'PENDING_APPROVAL',
        approval_status: 'PENDING_APPROVAL',
      }],
    });

    await assert.rejects(
      () => NeedService.adminPublishNeed('11111111-1111-1111-1111-111111111111', 'admin-1'),
      /Need must be Approved before it can be Published/
    );
  });

  it('prevents over-fulfilment pledges beyond remaining units', async () => {
    let released = false;
    clientHandler = async () => {
      let cStep = 0;
      return {
        query: async () => {
          cStep += 1;
          if (cStep === 1) return {}; // BEGIN
          if (cStep === 2) {
            return {
              rows: [{
                id: '22222222-2222-2222-2222-222222222222',
                title: 'Hearing Aids',
                status: 'PARTIALLY_FULFILLED',
                is_published: true,
                quantity_needed: 10,
                quantity_fulfilled: 8,
                unit: 'devices',
                support_methods: ['PRODUCT', 'QUANTITY'],
                org_name: 'Care Foundation',
              }],
            };
          }
          if (cStep === 3) return { rows: [] }; // duplicate check
          return {}; // ROLLBACK
        },
        release: () => {
          released = true;
        },
      };
    };

    await assert.rejects(
      () =>
        NeedService.supportNeed('22222222-2222-2222-2222-222222222222', 'u-supporter', {
          supportMethod: 'QUANTITY',
          quantityContributed: 5,
        }),
      /Only 2 devices remaining to fulfill this need/
    );
    assert.equal(released, true);
  });

  it('blocks generic org update on PUBLISHED or APPROVED needs (enforces workflow state machine)', async () => {
    queryHandler = async () => ({
      rows: [{
        id: '33333333-3333-3333-3333-333333333333',
        org_id: 'org-1',
        status: 'PUBLISHED',
        quantity_needed: 10,
        quantity_fulfilled: 0,
      }],
    });

    await assert.rejects(
      () => NeedService.updateOrgNeed('org-1', '33333333-3333-3333-3333-333333333333', 'u-org', { title: 'Tampered' }),
      /cannot be edited directly/
    );
  });

  it('prevents non-owner organization from deleting or reading another org draft need', async () => {
    queryHandler = async () => ({ rows: [] });

    await assert.rejects(
      () => NeedService.deleteOrgDraftNeed('org-attacker', '44444444-4444-4444-4444-444444444444'),
      /Need not found for your organization/
    );
  });

  it('enforces mandatory rejection reason and changes feedback', async () => {
    await assert.rejects(
      () => NeedService.adminRejectNeed('55555555-5555-5555-5555-555555555555', 'admin-1', '   '),
      /Rejection reason is required/
    );

    await assert.rejects(
      () => NeedService.adminRequestChangesNeed('55555555-5555-5555-5555-555555555555', 'admin-1', ''),
      /Feedback details are required/
    );
  });

  it('enforces 4-condition public Needs query (verified org, approved, published, not archived)', async () => {
    calls.length = 0;
    queryHandler = async (sql) => {
      if (String(sql).includes('COUNT(*)')) return { rows: [{ total: 0 }] };
      return { rows: [] };
    };

    await NeedService.listPublicNeeds({});
    const listCall = calls.find(([sql]) => String(sql).includes('FROM needs n'));
    assert.ok(listCall, 'listPublicNeeds executed SQL query');
    const sql = String(listCall[0]);
    assert.ok(sql.includes('o.is_verified = TRUE'), 'Must require approved/verified org');
    assert.ok(sql.includes("n.approval_status = 'APPROVED'"), 'Must require Admin approval');
    assert.ok(sql.includes('n.is_published = TRUE'), 'Must require published flag');
    assert.ok(sql.includes('n.archived_at IS NULL'), 'Must exclude archived needs');
  });

  it('allows Admin edit and delete on Needs', async () => {
    let step = 0;
    queryHandler = async (sql) => {
      step += 1;
      const q = String(sql);
      if (q.includes('SELECT * FROM needs WHERE id = $1')) {
        return {
          rows: [{
            id: '66666666-6666-6666-6666-666666666666',
            org_id: 'org-1',
            title: 'Old Title',
            short_description: 'Short',
            description: 'Desc',
            category_id: null,
            need_type: 'Medical',
            urgency_level: 'MEDIUM',
            status: 'PENDING_APPROVAL',
          }],
        };
      }
      if (q.includes('SELECT n.*,')) {
        return {
          rows: [{
            id: '66666666-6666-6666-6666-666666666666',
            org_id: 'org-1',
            title: 'Updated by Admin',
            status: 'PENDING_APPROVAL',
            is_published: false,
            org_verified: true,
            approval_status: 'PENDING',
            archived_at: null,
          }],
        };
      }
      if (q.includes('SELECT id, title, status FROM needs')) {
        return { rows: [{ id: '66666666-6666-6666-6666-666666666666', title: 'Updated by Admin', status: 'DRAFT' }] };
      }
      return { rows: [] };
    };

    const edited = await NeedService.adminEditNeed(
      '66666666-6666-6666-6666-666666666666',
      { title: 'Updated by Admin', urgencyLevel: 'HIGH' },
      'admin-1'
    );
    assert.equal(edited.title, 'Updated by Admin');

    const deleted = await NeedService.adminDeleteNeed('66666666-6666-6666-6666-666666666666', 'admin-1');
    assert.equal(deleted.deleted, true);
  });
});

describe('Dynamic Sectors under 3 Primary Categories', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('rejects duplicate sector names under the same category (409)', async () => {
    queryHandler = async (sql) => {
      const q = String(sql);
      if (q.includes('FROM user_categories')) {
        return { rows: [{ id: 'cat-gen', code: 'GENERAL_USER', name: 'General Users', account_type: 'USER', status: 'PUBLISHED', permissions: [] }] };
      }
      if (q.includes('FROM user_sectors WHERE category_id = $1 AND LOWER(name) = LOWER($2)')) {
        return { rows: [{ id: 'sec-1' }] };
      }
      return { rows: [] };
    };

    await assert.rejects(
      () => UserSectorService.createSector('GENERAL_USER', { name: 'Artist' }),
      (err) => err.statusCode === 409 && /already exists/.test(err.message)
    );
  });

  it('prevents deleting a sector that has assigned users (409)', async () => {
    queryHandler = async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT id, name FROM user_sectors')) {
        return { rows: [{ id: 'sec-1', name: 'NGO' }] };
      }
      if (q.includes('users_count')) {
        return { rows: [{ users_count: 3, orgs_count: 1, req_count: 0 }] };
      }
      return { rows: [] };
    };

    await assert.rejects(
      () => UserSectorService.deleteSector('sec-1'),
      (err) => err.statusCode === 409 && /Deactivate it instead/.test(err.message)
    );
  });

  it('blocks registration with a deactivated sector (400)', async () => {
    queryHandler = async () => ({
      rows: [{
        id: 'sec-old',
        code: 'GENERAL_USER_OLD',
        name: 'Deprecated Sector',
        is_active: false,
        category_id: 'cat-gen',
        category_code: 'GENERAL_USER',
        category_name: 'General Users',
        category_status: 'PUBLISHED',
      }],
    });

    await assert.rejects(
      () => UserSectorService.resolveActiveSector('sec-old', 'GENERAL_USER'),
      (err) => err.statusCode === 400 && /deactivated/.test(err.message)
    );
  });
});
