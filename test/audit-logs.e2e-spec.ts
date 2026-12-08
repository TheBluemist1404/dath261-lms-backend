import { AccountStatus, AuditAction, AuditEntityType } from '../src/generated/prisma/enums.js';
import { createCourse } from './support/courses.js';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app.js';
import { createAdmin, registerUser, type TestUser } from './support/users.js';

describe('Admin audit log (e2e)', () => {
  let testApp: TestApp;
  let admin: TestUser;
  let student: TestUser;
  let lecturer: TestUser;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(testApp.prisma);
    admin = await createAdmin(testApp);
    student = await registerUser(testApp, 'STUDENT', { firstName: 'Linh', lastName: 'Tran' });
    lecturer = await registerUser(testApp, 'LECTURER');
  });

  it('requires an admin', async () => {
    await testApp.http().get('/api/admin/audit-logs').expect(401);
    await testApp.http().get('/api/admin/audit-logs').set(student.auth).expect(403);
    await testApp.http().get('/api/admin/audit-logs').set(lecturer.auth).expect(403);
  });

  it('lists entries written by real admin actions, newest first, with actor and labels', async () => {
    await testApp
      .http()
      .patch(`/api/admin/users/${student.id}/status`)
      .set(admin.auth)
      .send({ status: AccountStatus.SUSPENDED, reason: 'Spam' })
      .expect(200);

    const course = await createCourse(testApp, { lecturerId: lecturer.id, title: 'Graph Theory' });
    await testApp
      .http()
      .patch(`/api/admin/courses/${course.id}/suspension`)
      .set(admin.auth)
      .send({ suspended: true })
      .expect(200);

    const response = await testApp.http().get('/api/admin/audit-logs').set(admin.auth).expect(200);

    expect(response.body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    expect(response.body.items).toHaveLength(2);

    const [courseEntry, userEntry] = response.body.items;
    expect(courseEntry).toMatchObject({
      action: AuditAction.COURSE_STATUS_CHANGED,
      entityType: AuditEntityType.COURSE,
      entityId: course.id,
      entityLabel: 'Graph Theory',
      metadata: { fromSuspended: false, toSuspended: true },
      actor: { id: admin.id, email: admin.email, role: 'ADMIN' },
    });
    expect(userEntry).toMatchObject({
      action: AuditAction.ACCOUNT_STATUS_CHANGED,
      entityType: AuditEntityType.USER,
      entityId: student.id,
      entityLabel: 'Linh Tran',
      metadata: { from: AccountStatus.ACTIVE, to: AccountStatus.SUSPENDED },
    });
    expect(courseEntry.actor).not.toHaveProperty('passwordHash');
  });

  it('filters by action, entity, actor and date range, and paginates', async () => {
    const otherAdmin = await createAdmin(testApp);
    const old = new Date('2026-01-15T08:00:00.000Z');

    await testApp.prisma.auditEntry.createMany({
      data: [
        {
          actorId: admin.id,
          action: AuditAction.ACCOUNT_STATUS_CHANGED,
          entityType: AuditEntityType.USER,
          entityId: student.id,
          createdAt: old,
        },
        {
          actorId: otherAdmin.id,
          action: AuditAction.REPORT_REVIEWED,
          entityType: AuditEntityType.REPORT,
          entityId: 'report-1',
        },
        {
          actorId: lecturer.id,
          action: AuditAction.COURSE_CREATED,
          entityType: AuditEntityType.COURSE,
          entityId: 'course-gone',
        },
      ],
    });

    const get = (query: Record<string, string | number>) =>
      testApp.http().get('/api/admin/audit-logs').query(query).set(admin.auth).expect(200);

    const byAction = await get({ action: AuditAction.REPORT_REVIEWED });
    expect(byAction.body.total).toBe(1);
    expect(byAction.body.items[0].actor.id).toBe(otherAdmin.id);
    expect(byAction.body.items[0].entityLabel).toBeNull();

    const byEntity = await get({ entityType: AuditEntityType.USER, entityId: student.id });
    expect(byEntity.body.total).toBe(1);

    const byActorId = await get({ actorId: lecturer.id });
    expect(byActorId.body.items.map((i: { action: string }) => i.action)).toEqual([
      AuditAction.COURSE_CREATED,
    ]);
    // Deleted entities still list, just without a label.
    expect(byActorId.body.items[0].entityLabel).toBeNull();

    const byActorSearch = await get({ actor: lecturer.email.slice(0, 12).toUpperCase() });
    expect(byActorSearch.body.total).toBe(1);

    const inJanuary = await get({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-31T23:59:59.999Z',
    });
    expect(inJanuary.body.total).toBe(1);
    expect(inJanuary.body.items[0].createdAt).toBe(old.toISOString());

    const page2 = await get({ page: 2, pageSize: 2 });
    expect(page2.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0].createdAt).toBe(old.toISOString());
  });

  it('rejects invalid queries', async () => {
    const bad = (query: Record<string, string>) =>
      testApp.http().get('/api/admin/audit-logs').query(query).set(admin.auth).expect(400);

    await bad({ action: 'NOT_AN_ACTION' });
    await bad({ from: 'yesterday' });
    await bad({ pageSize: '101' });
    await bad({ from: '2026-12-09T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' });
  });
});
