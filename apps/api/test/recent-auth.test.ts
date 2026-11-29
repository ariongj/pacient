import cookieParser from 'cookie-parser';
import { and, eq } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { auditLogs, refreshTokens, users } from '../src/db/schema.js';
import { hashPassword } from '../src/lib/password.js';
import { authenticate } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { requireRecentAuth } from '../src/middleware/recent-auth.js';
import { MAX_FAILED_ATTEMPTS } from '../src/modules/auth/auth.service.js';
import { currentStep, totpAt } from '../src/lib/totp.js';
import { REAUTH_PARAMS, REAUTH_RESPONSES } from '../src/openapi/reauth.js';
import { openApiDocument } from '../src/openapi/spec.js';
import { api, bearer, createUser, login, PASSWORD } from './helpers.js';

/**
 * requireRecentAuth() on its own, behind the real authentication: the routes that use it belong to
 * other modules. A small app keeps the test independent of them.
 */
const probe = express();
probe.use(cookieParser());
probe.post('/sensitive', authenticate, requireRecentAuth(), (_req, res) => {
  res.json({ done: true });
});
probe.use(errorHandler);

/** The password as X-Reauth-Password carries it: b64: and the base64 of its UTF-8 bytes. */
const encoded = (password: string) => `b64:${Buffer.from(password, 'utf8').toString('base64')}`;

async function signIn(email: string, password = PASSWORD) {
  const res = await api().post('/api/v1/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
    c.startsWith('pacient_rt='),
  )!;
  return { token: res.body.accessToken as string, cookie: cookie.split(';')[0]! };
}

const sensitive = (token: string) => request(probe).post('/sensitive').set(bearer(token));

describe('requireRecentAuth', () => {
  it('refuses a session without proof with 401 REAUTH_REQUIRED, and needs a signed-in user', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    const res = await sensitive(token);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REAUTH_REQUIRED');
    const anonymous = await request(probe).post('/sensitive');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe('UNAUTHORIZED');
  });

  it('accepts a sign-in of the last 10 minutes (refresh cookie) but not an older session', async () => {
    const u = await createUser('PATIENT');
    const { token, cookie } = await signIn(u.email);
    const fresh = await sensitive(token).set('Cookie', cookie);
    expect(fresh.status).toBe(200);

    // The same session, signed in 11 minutes ago.
    await db
      .update(refreshTokens)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(refreshTokens.userId, u.id));
    const old = await sensitive(token).set('Cookie', cookie);
    expect(old.status).toBe(401);
    expect(old.body.error.code).toBe('REAUTH_REQUIRED');
  });

  it('does not count the cookie of a session that was signed out, revoked or has expired', async () => {
    const u = await createUser('PATIENT');
    // Signed out: the access token still works for its 15 minutes, the cookie proves nothing.
    const out = await signIn(u.email);
    expect((await sensitive(out.token).set('Cookie', out.cookie)).status).toBe(200);
    expect((await api().post('/api/v1/auth/logout').set('Cookie', out.cookie)).status).toBe(204);
    const afterLogout = await sensitive(out.token).set('Cookie', out.cookie);
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.body.error.code).toBe('REAUTH_REQUIRED');

    // Revoked ("Sign out everywhere", or an administrator's revoke-sessions).
    const revoked = await signIn(u.email);
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.userId, u.id));
    expectReauth(await sensitive(revoked.token).set('Cookie', revoked.cookie));

    // Expired (signed in a minute ago, but the token's time is up).
    const expired = await signIn(u.email);
    await db
      .update(refreshTokens)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(refreshTokens.userId, u.id));
    expectReauth(await sensitive(expired.token).set('Cookie', expired.cookie));
  });

  it('lets the password header through, refuses a wrong one, and audits both', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    const ok = await sensitive(token).set('X-Reauth-Password', encoded(PASSWORD));
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ done: true });

    const wrong = await sensitive(token).set('X-Reauth-Password', encoded('not-the-password'));
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toMatchObject({
      code: 'REAUTH_REQUIRED',
      message: 'Password is incorrect',
    });

    const rows = await db
      .select({ outcome: auditLogs.outcome, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, u.id), eq(auditLogs.action, 'auth.reauthenticated')));
    expect(rows.map((r) => r.outcome).sort()).toEqual(['FAILURE', 'SUCCESS']);
    // The password itself is never written anywhere, encoded or not.
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    expect(JSON.stringify(rows)).not.toContain(encoded(PASSWORD).slice(4));
  });

  it('takes any password the account may have: Serbian letters, Cyrillic, spaces at either end', async () => {
    for (const password of [
      'Lozinka-čćđšž-2026',
      'Лозинка-за-Пацијент-2026',
      ' correct horse battery staple ',
    ]) {
      const u = await createUser('PATIENT', null, { passwordHash: await hashPassword(password) });
      const { token } = await signIn(u.email, password);
      const ok = await sensitive(token).set('X-Reauth-Password', encoded(password));
      expect(ok.status).toBe(200);
      // Without the spaces it is another password.
      if (password !== password.trim()) {
        const trimmed = await sensitive(token).set('X-Reauth-Password', encoded(password.trim()));
        expect(trimmed.body.error.message).toBe('Password is incorrect');
      }
    }
  });

  it('refuses a password sent as it is (400) without counting it as a wrong one', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    for (const value of [
      PASSWORD,
      'b64:',
      'b64:not base64!',
      `b64:${'A'.repeat(800)}`,
      'b64:/w==',
    ]) {
      const res = await sensitive(token).set('X-Reauth-Password', value);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe(
        'Send the password as b64: followed by the base64 of its UTF-8 bytes',
      );
    }
    const [account] = await db
      .select({ failed: users.failedLoginAttempts, lockedUntil: users.lockedUntil })
      .from(users)
      .where(eq(users.id, u.id));
    expect(account).toEqual({ failed: 0, lockedUntil: null });
  });

  it('counts every one of 20 wrong passwords sent at once, and locks the account', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        sensitive(token).set('X-Reauth-Password', encoded(`wrong-guess-${i}`)),
      ),
    );
    // Each was checked (or refused once the lock was there), none got through.
    for (const res of answers) expect([401, 429]).toContain(res.status);
    const [account] = await db
      .select({ lockedUntil: users.lockedUntil })
      .from(users)
      .where(eq(users.id, u.id));
    expect(account!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    // The right password now waits for the lock, here and at sign-in.
    const right = await sensitive(token).set('X-Reauth-Password', encoded(PASSWORD));
    expect(right.status).toBe(429);
    expect(
      (await api().post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD })).status,
    ).toBe(401);
  });

  it('checks at most five of 50 wrong passwords sent at once, and answers the right one sent last like the rest', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    const answers = await Promise.all([
      ...Array.from({ length: 50 }, (_, i) =>
        sensitive(token).set('X-Reauth-Password', encoded(`wrong-guess-${i}`)),
      ),
      sensitive(token).set('X-Reauth-Password', encoded(PASSWORD)),
    ]);
    const right = answers.at(-1)!;
    const incorrect = answers.filter((r) => r.body.error?.message === 'Password is incorrect');
    expect(incorrect.length).toBeLessThanOrEqual(MAX_FAILED_ATTEMPTS);
    // Every other answer is the lock's, the right password's too: nothing tells it apart.
    const refused = answers.filter((r) => r.status === 429);
    expect(incorrect.length + refused.length).toBe(answers.length);
    expect(right.status).toBe(429);
    for (const res of refused) expect(res.body).toEqual(right.body);

    // At most five were checked (the wrong ones recorded as failures), nothing got through, and
    // the refused ones are recorded alike: the audit trail does not tell them apart either.
    const rows = await db
      .select({ outcome: auditLogs.outcome, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, u.id), eq(auditLogs.action, 'auth.reauthenticated')));
    const failures = rows.filter((r) => r.outcome === 'FAILURE');
    expect(failures).toHaveLength(incorrect.length);
    expect(rows.filter((r) => r.outcome === 'SUCCESS')).toHaveLength(0);
    const denied = rows.filter((r) => r.outcome === 'DENIED');
    expect(denied).toHaveLength(refused.length);
    expect(new Set(denied.map((r) => JSON.stringify(r.metadata)))).toEqual(
      new Set([JSON.stringify({ path: '/sensitive', reason: 'locked' })]),
    );
    const [account] = await db
      .select({ lockedUntil: users.lockedUntil })
      .from(users)
      .where(eq(users.id, u.id));
    expect(account!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
  });

  it('answers a right password checked while other attempts lock the account like a wrong one', async () => {
    // Four wrong ones already: the fifth attempt is the last one checked, and whichever of these
    // gets it, the others lock the account (unchecked) while it is being checked.
    for (let run = 0; run < 3; run++) {
      const u = await createUser('PATIENT');
      const { token } = await signIn(u.email);
      await db.update(users).set({ failedLoginAttempts: 4 }).where(eq(users.id, u.id));
      const answers = await Promise.all([
        sensitive(token).set('X-Reauth-Password', encoded(PASSWORD)),
        ...Array.from({ length: 10 }, (_, i) =>
          sensitive(token).set('X-Reauth-Password', encoded(`wrong-guess-${i}`)),
        ),
      ]);
      for (const res of answers) {
        expect(res.status).toBe(429);
        expect(res.body).toEqual(answers[0]!.body);
      }
    }
  });

  it('checks the fifth wrong password, refuses the sixth, and counts again once the lock is over', async () => {
    const u = await createUser('PATIENT');
    const { token } = await signIn(u.email);
    const attempt = (password: string) =>
      sensitive(token).set('X-Reauth-Password', encoded(password));
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      expect((await attempt(`wrong-${i}`)).body.error.message).toBe('Password is incorrect');
    }
    expect((await attempt(PASSWORD)).status).toBe(429);

    // The lock is over: five more attempts, and a right one clears the count.
    await db
      .update(users)
      .set({ lockedUntil: new Date(Date.now() - 1_000) })
      .where(eq(users.id, u.id));
    expect((await attempt('wrong-again')).body.error.message).toBe('Password is incorrect');
    const [counted] = await db.select().from(users).where(eq(users.id, u.id));
    expect(counted).toMatchObject({ failedLoginAttempts: 1, lockedUntil: null });
    expect((await attempt(PASSWORD)).status).toBe(200);
    const [cleared] = await db.select().from(users).where(eq(users.id, u.id));
    expect(cleared).toMatchObject({ failedLoginAttempts: 0, lockedUntil: null });
  });
});

describe('signing in', () => {
  it('counts every one of 20 wrong passwords sent at once, and locks the account', async () => {
    const u = await createUser('PATIENT');
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        api()
          .post('/api/v1/auth/login')
          .send({ email: u.email, password: `wrong-guess-${i}` }),
      ),
    );
    for (const res of answers) expect(res.status).toBe(401);
    const [account] = await db
      .select({ lockedUntil: users.lockedUntil })
      .from(users)
      .where(eq(users.id, u.id));
    expect(account!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(
      (await api().post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD })).status,
    ).toBe(401);
  });

  it('checks at most five of 50 passwords sent at once, and refuses the right one sent last alike', async () => {
    const u = await createUser('PATIENT');
    const answers = await Promise.all([
      ...Array.from({ length: 50 }, (_, i) =>
        api()
          .post('/api/v1/auth/login')
          .send({ email: u.email, password: `wrong-guess-${i}` }),
      ),
      api().post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD }),
    ]);
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(answers[0]!.body);
    }
    const rows = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, u.id));
    // Checked: at most five, recorded as failures; the rest refused for the lock, unchecked.
    expect(rows.filter((r) => r.action === 'auth.login.failure').length).toBeLessThanOrEqual(
      MAX_FAILED_ATTEMPTS,
    );
    expect(rows.filter((r) => r.action === 'auth.login.success')).toHaveLength(0);
    expect(rows.filter((r) => r.action === 'auth.login.locked').length).toBeGreaterThanOrEqual(
      answers.length - MAX_FAILED_ATTEMPTS,
    );
  });

  it('does not let a right password clear the count before the second factor', async () => {
    const u = await createUser('PATIENT');
    const token = await login(u.email);
    const setup = await api().post('/api/v1/auth/mfa/setup').set(bearer(token));
    const secret: string = setup.body.secret;
    await api()
      .post('/api/v1/auth/mfa/enable')
      .set(bearer(token))
      .send({ code: totpAt(secret, currentStep()) })
      .expect(200);
    const signInWith = (password: string) =>
      api().post('/api/v1/auth/login').send({ email: u.email, password });

    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) await signInWith(`wrong-${i}`);
    // The right password: a challenge, and the four wrong ones still count.
    const challenge = await signInWith(PASSWORD);
    expect(challenge.body.mfaRequired).toBe(true);
    const [after] = await db.select().from(users).where(eq(users.id, u.id));
    expect(after).toMatchObject({
      failedLoginAttempts: MAX_FAILED_ATTEMPTS - 1,
      lockedUntil: null,
    });
    // One wrong code makes five: locked, and the right code is refused now.
    const wrongCode = await api()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaToken: challenge.body.mfaToken, code: '000000' });
    expect(wrongCode.status).toBe(401);
    const [locked] = await db.select().from(users).where(eq(users.id, u.id));
    expect(locked!.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    const rightCode = await api()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaToken: challenge.body.mfaToken, code: totpAt(secret, currentStep() + 1) });
    expect(rightCode.status).toBe(401);
    expect(rightCode.body).toEqual(wrongCode.body);
  });
});

describe('the API description', () => {
  it('describes the password header the same way on every operation that asks for it', () => {
    const doc = openApiDocument() as unknown as {
      paths: Record<
        string,
        Record<
          string,
          {
            parameters?: { name: string; in: string }[];
            responses: Record<string, { description: string }>;
          }
        >
      >;
    };
    const asking = new Set<string>();
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        const header = operation.parameters?.find((p) => p.name === 'X-Reauth-Password');
        const answer = operation.responses['401']?.description ?? '';
        if (!header && !answer.includes('REAUTH_REQUIRED')) continue;
        asking.add(`${method} ${path}`);
        // The b64: form, the 401 and the 429 of the lockout: one definition everywhere.
        expect(header, `${method} ${path}`).toEqual(REAUTH_PARAMS[0]);
        expect(operation.responses['401']!.description).toBe(REAUTH_RESPONSES['401']);
        expect(operation.responses['429']!.description).toBe(REAUTH_RESPONSES['429']);
      }
    }
    for (const operation of [
      'post /admin/users',
      'patch /admin/users/{id}',
      'post /admin/users/{id}/disable',
      'post /admin/users/{id}/enable',
      'post /admin/users/{id}/unlock',
      'post /admin/users/{id}/mfa-reset',
      'post /admin/users/{id}/revoke-sessions',
      'put /admin/settings',
      'post /admin/legal/{id}/publish',
      'post /admin/payments/{id}/reverse',
      'post /admin/invoices/{id}/credit-notes',
      'post /admin/invoices/{id}/refunds',
      'post /admin/invoices/{id}/void',
      'get /admin/exports/invoices.csv',
      'get /admin/exports/payments.csv',
      'get /admin/exports/credit-notes.csv',
      'get /admin/exports/sales-book.csv',
    ]) {
      expect(asking).toContain(operation);
    }
  });
});

function expectReauth(res: { status: number; body: { error?: { code?: string } } }) {
  expect(res.status).toBe(401);
  expect(res.body.error?.code).toBe('REAUTH_REQUIRED');
}
