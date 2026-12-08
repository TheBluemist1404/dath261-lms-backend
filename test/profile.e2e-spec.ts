import { createTestApp, resetDatabase, type TestApp } from './support/test-app.js';
import { createAdmin, registerUser } from './support/users.js';

// Brief §4.1c user profiles: view and edit your own profile, change your password.

const PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'new-horse-battery-42';

function refreshCookieOf(response: { headers: Record<string, unknown> }) {
  const header = response.headers['set-cookie'] as string[] | undefined;
  const cookie = header?.find((value) => value.startsWith('refresh_token='));
  if (!cookie) throw new Error('Response has no refresh_token cookie');
  return cookie.split(';', 1)[0];
}

function tokenPayload(accessToken: string) {
  const [, payload] = accessToken.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('User profile (e2e)', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(testApp.prisma);
  });

  const login = (email: string, password = PASSWORD) =>
    testApp.http().post('/api/auth/login').send({ email, password });

  describe('GET /api/users/me', () => {
    it('returns the caller profile without the password hash', async () => {
      const student = await registerUser(testApp, 'STUDENT', {
        firstName: 'Lan',
        lastName: 'Pham',
      });

      const response = await testApp.http().get('/api/users/me').set(student.auth).expect(200);

      expect(response.body).toMatchObject({
        id: student.id,
        email: student.email,
        role: 'STUDENT',
        status: 'ACTIVE',
        firstName: 'Lan',
        lastName: 'Pham',
      });
      expect(typeof response.body.createdAt).toBe('string');
      expect(JSON.stringify(response.body)).not.toMatch(/password/i);
    });

    it('works for every role', async () => {
      const lecturer = await registerUser(testApp, 'LECTURER');
      const admin = await createAdmin(testApp);

      const l = await testApp.http().get('/api/users/me').set(lecturer.auth).expect(200);
      const a = await testApp.http().get('/api/users/me').set(admin.auth).expect(200);

      expect(l.body.role).toBe('LECTURER');
      expect(a.body.role).toBe('ADMIN');
    });

    it('returns 401 without a token', async () => {
      await testApp.http().get('/api/users/me').expect(401);
    });
  });

  describe('PATCH /api/users/me', () => {
    it('updates and trims the name, and the next refreshed token carries it', async () => {
      const student = await registerUser(testApp, 'STUDENT');
      const cookie = refreshCookieOf(await login(student.email).expect(200));

      const response = await testApp
        .http()
        .patch('/api/users/me')
        .set(student.auth)
        .send({ firstName: '  Minh  ', lastName: 'Tran Van' })
        .expect(200);

      expect(response.body).toMatchObject({ firstName: 'Minh', lastName: 'Tran Van' });

      const me = await testApp.http().get('/api/users/me').set(student.auth).expect(200);
      expect(me.body).toMatchObject({ firstName: 'Minh', lastName: 'Tran Van' });

      const refreshed = await testApp
        .http()
        .post('/api/auth/refresh')
        .set('Cookie', cookie)
        .expect(200);
      expect(tokenPayload(refreshed.body.accessToken)).toMatchObject({
        firstName: 'Minh',
        lastName: 'Tran Van',
      });
    });

    it('changes only the fields that are sent', async () => {
      const student = await registerUser(testApp, 'STUDENT', {
        firstName: 'Lan',
        lastName: 'Pham',
      });

      const response = await testApp
        .http()
        .patch('/api/users/me')
        .set(student.auth)
        .send({ lastName: 'Nguyen' })
        .expect(200);

      expect(response.body).toMatchObject({ firstName: 'Lan', lastName: 'Nguyen' });
    });

    it.each([
      ['a blank first name', { firstName: '   ' }],
      ['an empty last name', { lastName: '' }],
      ['a too long name', { firstName: 'x'.repeat(101) }],
      ['a non-string name', { firstName: 42 }],
      ['an email change', { email: 'other@example.com' }],
      ['a role change', { role: 'ADMIN' }],
    ])('returns 400 for %s and changes nothing', async (_label, body) => {
      const student = await registerUser(testApp, 'STUDENT');

      await testApp.http().patch('/api/users/me').set(student.auth).send(body).expect(400);

      const stored = await testApp.prisma.user.findUniqueOrThrow({ where: { id: student.id } });
      expect(stored).toMatchObject({
        email: student.email,
        role: 'STUDENT',
        firstName: 'Test',
        lastName: 'Student',
      });
    });

    it('returns 401 without a token', async () => {
      await testApp.http().patch('/api/users/me').send({ firstName: 'X' }).expect(401);
    });
  });

  describe('PATCH /api/auth/password', () => {
    it('changes the password, keeps the caller session and signs out other sessions', async () => {
      const student = await registerUser(testApp, 'STUDENT');
      const current = refreshCookieOf(await login(student.email).expect(200));
      const other = refreshCookieOf(await login(student.email).expect(200));

      await testApp
        .http()
        .patch('/api/auth/password')
        .set(student.auth)
        .set('Cookie', current)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await login(student.email, PASSWORD).expect(401);
      await login(student.email, NEW_PASSWORD).expect(200);

      await testApp.http().post('/api/auth/refresh').set('Cookie', current).expect(200);
      await testApp.http().post('/api/auth/refresh').set('Cookie', other).expect(401);

      const audit = await testApp.prisma.auditEntry.findFirst({
        where: { actorId: student.id, action: 'SECURITY_EVENT' },
      });
      expect(audit?.metadata).toMatchObject({ event: 'PASSWORD_CHANGED' });
      expect(JSON.stringify(audit?.metadata)).not.toContain(NEW_PASSWORD);
    });

    it('signs out every session when no refresh cookie is sent', async () => {
      const student = await registerUser(testApp, 'STUDENT');
      const cookie = refreshCookieOf(await login(student.email).expect(200));

      await testApp
        .http()
        .patch('/api/auth/password')
        .set(student.auth)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await testApp.http().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    });

    it("never touches another user's sessions", async () => {
      const student = await registerUser(testApp, 'STUDENT');
      const otherUser = await registerUser(testApp, 'STUDENT');
      const otherCookie = refreshCookieOf(await login(otherUser.email).expect(200));

      await testApp
        .http()
        .patch('/api/auth/password')
        .set(student.auth)
        .set('Cookie', otherCookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await testApp.http().post('/api/auth/refresh').set('Cookie', otherCookie).expect(200);
      await login(otherUser.email, PASSWORD).expect(200);
    });

    it('returns 400 for a wrong current password and keeps the old one', async () => {
      const student = await registerUser(testApp, 'STUDENT');

      const response = await testApp
        .http()
        .patch('/api/auth/password')
        .set(student.auth)
        .send({ currentPassword: 'wrong-password-1', newPassword: NEW_PASSWORD })
        .expect(400);

      expect(response.body.message).toBe('Current password is incorrect');
      await login(student.email, PASSWORD).expect(200);
    });

    it.each([
      ['a short new password', { currentPassword: PASSWORD, newPassword: 'short' }],
      [
        'a new password over 72 characters',
        { currentPassword: PASSWORD, newPassword: 'x'.repeat(73) },
      ],
      ['a missing current password', { newPassword: NEW_PASSWORD }],
      ['the same password', { currentPassword: PASSWORD, newPassword: PASSWORD }],
    ])('returns 400 for %s', async (_label, body) => {
      const student = await registerUser(testApp, 'STUDENT');

      await testApp.http().patch('/api/auth/password').set(student.auth).send(body).expect(400);
      await login(student.email, PASSWORD).expect(200);
    });

    it('returns 401 without a token', async () => {
      await testApp
        .http()
        .patch('/api/auth/password')
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(401);
    });
  });
});
