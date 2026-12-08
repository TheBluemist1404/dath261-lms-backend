import { LogMailer } from '../src/infrastructure/mail/log.mailer.js';
import { Mailer } from '../src/infrastructure/mail/mailer.js';
import { PASSWORD_RESET_TTL_MS } from '../src/modules/auth/password-reset.service.js';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app.js';
import { registerUser } from './support/users.js';

// Password recovery end to end: request, email link, reset, session revocation.

const OLD_PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'brand-new-password';
const INVALID = 'This reset link is invalid or has expired.';

let clientSeq = 0;

describe('Password recovery (e2e)', () => {
  let testApp: TestApp;
  let outbox: LogMailer['outbox'];
  // Each test gets its own client address so the per-IP throttle doesn't leak between tests.
  let client: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    const mailer = testApp.app.get(Mailer);
    if (!(mailer instanceof LogMailer)) throw new Error('E2E tests expect the log mail transport');
    outbox = mailer.outbox;
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(testApp.prisma);
    outbox.length = 0;
    clientSeq += 1;
    client = `203.0.113.${clientSeq}`;
  });

  const forgot = (email: string, ip = client) =>
    testApp.http().post('/api/auth/password/forgot').set('X-Forwarded-For', ip).send({ email });
  const reset = (token: string, password = NEW_PASSWORD, ip = client) =>
    testApp
      .http()
      .post('/api/auth/password/reset')
      .set('X-Forwarded-For', ip)
      .send({ token, password });
  const login = (email: string, password: string) =>
    testApp.http().post('/api/auth/login').send({ email, password });

  function tokenFromLastEmail(): string {
    const last = outbox.at(-1);
    if (!last) throw new Error('No email was sent');
    const url = /https?:\/\/\S+\/reset-password\?token=\S+/.exec(last.text);
    if (!url) throw new Error('Email has no reset link');
    return new URL(url[0]).searchParams.get('token') as string;
  }

  it('resets the password through the emailed link and signs out every session', async () => {
    const user = await registerUser(testApp);
    const otherDevice = await login(user.email, OLD_PASSWORD).expect(200);
    const refreshCookie = (otherDevice.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refresh_token='),
    ) as string;

    const response = await forgot(user.email.toUpperCase()).expect(202);
    expect(response.body.message).toMatch(/If an account exists/);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(user.email);

    const token = tokenFromLastEmail();
    const stored = await testApp.prisma.passwordResetToken.findFirstOrThrow();
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(PASSWORD_RESET_TTL_MS);

    await reset(token).expect(204);

    await login(user.email, OLD_PASSWORD).expect(401);
    await login(user.email, NEW_PASSWORD).expect(200);
    await testApp.http().post('/api/auth/refresh').set('Cookie', refreshCookie).expect(401);

    const audit = await testApp.prisma.auditEntry.findFirstOrThrow({
      where: { entityId: user.id, action: 'SECURITY_EVENT' },
    });
    expect(audit.metadata).toMatchObject({ event: 'PASSWORD_RESET', sessionsRevoked: 2 });
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    const user = await registerUser(testApp);

    const known = await forgot(user.email).expect(202);
    const unknown = await forgot('nobody@example.com').expect(202);

    expect(unknown.body).toEqual(known.body);
    expect(outbox.map((m) => m.to)).toEqual([user.email]);
  });

  it('sends nothing to a suspended account', async () => {
    const user = await registerUser(testApp);
    await testApp.prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });

    await forgot(user.email).expect(202);
    expect(outbox).toHaveLength(0);
  });

  it('accepts a token only once', async () => {
    const user = await registerUser(testApp);
    await forgot(user.email).expect(202);
    const token = tokenFromLastEmail();

    await reset(token).expect(204);
    const second = await reset(token, 'another-password').expect(400);
    expect(second.body.message).toBe(INVALID);
    await login(user.email, NEW_PASSWORD).expect(200);
  });

  it('rejects expired and unknown tokens', async () => {
    const user = await registerUser(testApp);
    await forgot(user.email).expect(202);
    const token = tokenFromLastEmail();
    await testApp.prisma.passwordResetToken.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect((await reset(token).expect(400)).body.message).toBe(INVALID);
    expect((await reset('not-a-real-token').expect(400)).body.message).toBe(INVALID);
    await login(user.email, OLD_PASSWORD).expect(200);
  });

  it('invalidates the older link when a new one is requested', async () => {
    const user = await registerUser(testApp);
    await forgot(user.email).expect(202);
    const first = tokenFromLastEmail();
    // Step past the per-account cooldown.
    await testApp.prisma.passwordResetToken.updateMany({
      data: { createdAt: new Date(Date.now() - 5 * 60_000) },
    });

    await forgot(user.email).expect(202);
    const second = tokenFromLastEmail();
    expect(second).not.toBe(first);

    await reset(first).expect(400);
    await reset(second).expect(204);
  });

  it('voids an outstanding link when the password is changed while signed in', async () => {
    const user = await registerUser(testApp);
    await forgot(user.email).expect(202);
    const token = tokenFromLastEmail();

    await testApp
      .http()
      .patch('/api/auth/password')
      .set(user.auth)
      .send({ currentPassword: OLD_PASSWORD, newPassword: 'changed-in-settings' })
      .expect(204);

    expect((await reset(token).expect(400)).body.message).toBe(INVALID);
    await login(user.email, 'changed-in-settings').expect(200);
  });

  it('limits emails per account even across client addresses', async () => {
    const user = await registerUser(testApp);

    await forgot(user.email, '198.51.100.1').expect(202);
    await forgot(user.email, '198.51.100.2').expect(202);

    expect(outbox).toHaveLength(1);
  });

  it('validates the new password', async () => {
    const user = await registerUser(testApp);
    await forgot(user.email).expect(202);

    await reset(tokenFromLastEmail(), 'short').expect(400);
    await forgot('not-an-email').expect(400);
  });

  it('rate limits each client address', async () => {
    for (let i = 0; i < 5; i += 1) {
      await forgot(`someone-${i}@example.com`).expect(202);
    }
    await forgot('someone-else@example.com').expect(429);
    // Another client is unaffected.
    await forgot('someone-else@example.com', '192.0.2.200').expect(202);

    for (let i = 0; i < 10; i += 1) {
      await reset(`bad-${i}`).expect(400);
    }
    await reset('bad-final').expect(429);
  });
});
