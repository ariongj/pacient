import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { users } from '../src/db/schema.js';
import { MAX_FAILED_ATTEMPTS } from '../src/modules/auth/auth.service.js';
import { api, bearer, createUser, login, PASSWORD } from './helpers.js';

/**
 * Every password check inside a session counts like a sign-in: the attempt is counted before the
 * password is checked, so a burst of guesses with a stolen access token gets at most five checks
 * per lock, and the right password sent among them is answered like the rest.
 */
const ROUTES = [
  {
    name: 'changing the password',
    wrongMessage: 'Current password is incorrect',
    send: (token: string, password: string) =>
      api()
        .post('/api/v1/auth/change-password')
        .set(bearer(token))
        .send({ currentPassword: password, newPassword: 'A-brand-new-Passw0rd-2026!' }),
  },
  {
    name: 'the passkey settings',
    wrongMessage: 'Password is incorrect',
    send: (token: string, password: string) =>
      api().post('/api/v1/auth/security/passkeys/options').set(bearer(token)).send({ password }),
  },
  {
    name: 'turning two-step sign-in off',
    wrongMessage: 'Password is incorrect',
    twoStep: true,
    send: (token: string, password: string) =>
      api().post('/api/v1/auth/mfa/disable').set(bearer(token)).send({ password, code: '123456' }),
  },
];

describe('a password checked inside a session', () => {
  for (const route of ROUTES) {
    it(`gets at most five checks in a burst through ${route.name}, the right one answered alike`, async () => {
      const u = await createUser('PATIENT');
      const token = await login(u.email);
      if (route.twoStep) {
        await db
          .update(users)
          .set({
            mfaEnabledAt: new Date(),
            mfaSecretEncrypted: 'sealed-test-secret',
            mfaLastUsedStep: 0,
          })
          .where(eq(users.id, u.id));
      }
      const [before] = await db
        .select({ passwordChangedAt: users.passwordChangedAt })
        .from(users)
        .where(eq(users.id, u.id));
      const answers = await Promise.all([
        ...Array.from({ length: 20 }, (_, i) => route.send(token, `wrong-guess-${i}`)),
        route.send(token, PASSWORD),
      ]);
      const right = answers.at(-1)!;
      const checked = answers.filter((r) => r.body.error?.message === route.wrongMessage);
      const refused = answers.filter((r) => r.status === 429);
      expect(checked.length).toBeLessThanOrEqual(MAX_FAILED_ATTEMPTS);
      expect(checked.length + refused.length).toBe(answers.length);
      expect(right.status).toBe(429);
      for (const res of refused) expect(res.body).toEqual(right.body);

      const [account] = await db
        .select({ lockedUntil: users.lockedUntil, passwordChangedAt: users.passwordChangedAt })
        .from(users)
        .where(eq(users.id, u.id));
      expect(account!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
      // Nothing went through: the password was not changed.
      expect(account!.passwordChangedAt).toEqual(before!.passwordChangedAt);
    });
  }

  it('lets the right password through and clears the count', async () => {
    const u = await createUser('PATIENT');
    const token = await login(u.email);
    await db.update(users).set({ failedLoginAttempts: 3 }).where(eq(users.id, u.id));
    const res = await api()
      .post('/api/v1/auth/security/passkeys/options')
      .set(bearer(token))
      .send({ password: PASSWORD });
    expect(res.status).toBe(200);
    const [account] = await db
      .select({ failedLoginAttempts: users.failedLoginAttempts })
      .from(users)
      .where(eq(users.id, u.id));
    expect(account!.failedLoginAttempts).toBe(0);
  });
});
