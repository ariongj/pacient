import { randomBytes } from 'node:crypto';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db, type Executor } from '../../db/client.js';
import { mfaRecoveryCodes, oneTimeTokens, users, webauthnCredentials } from '../../db/schema.js';
import { badRequest, conflict, forbidden, unauthorized } from '../../lib/errors.js';
import type { AuthContext, RequestMeta } from '../../lib/http.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { open, seal } from '../../lib/secret-box.js';
import { generateOpaqueToken, hashToken, verifyMfaChallenge } from '../../lib/tokens.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../../lib/totp.js';
import { audit, AuditAction, auditSafe } from '../audit/audit.service.js';
import { enqueueEmail } from '../email/outbox.js';
import {
  completeLogin,
  failedAttempt,
  mfaRequiredFor,
  reserveAttempt,
  revokeAllSessions,
  totpActive,
} from './auth.service.js';

async function hasPasskey(userId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.userId, userId));
  return (row?.n ?? 0) > 0;
}
import { toLocale } from '../../i18n/index.js';

const RECOVERY_CODE_COUNT = 10;
export const RESET_TTL_MINUTES = 60;

function newRecoveryCodes(): string[] {
  // 10 random characters, grouped for readability: e.g. "k7qd2-x9mpa".
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = randomBytes(8)
      .toString('base64url')
      .replace(/[-_]/g, '')
      .toLowerCase()
      .slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
  });
}
const normaliseRecovery = (code: string) => code.trim().toLowerCase().replace(/\s+/g, '');

async function storeRecoveryCodes(userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
    await tx
      .insert(mfaRecoveryCodes)
      .values(codes.map((c) => ({ userId, codeHash: hashToken(normaliseRecovery(c)) })));
  });
  return codes;
}

async function loadUser(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw unauthorized();
  return user;
}

/** Checks a TOTP code and records the step so the same code cannot be replayed. */
async function consumeTotp(user: typeof users.$inferSelect, code: string): Promise<boolean> {
  if (!user.mfaSecretEncrypted) return false;
  const step = verifyTotp(open(user.mfaSecretEncrypted), code);
  if (step === null || (user.mfaLastUsedStep !== null && step <= user.mfaLastUsedStep))
    return false;
  const updated = await db
    .update(users)
    .set({ mfaLastUsedStep: step })
    .where(
      and(
        eq(users.id, user.id),
        sql`(${users.mfaLastUsedStep} IS NULL OR ${users.mfaLastUsedStep} < ${step})`,
      ),
    )
    .returning({ id: users.id });
  return updated.length === 1;
}

/* ------------------------------------------------------------------ enrollment ---------------- */

export async function beginEnrollment(ctx: AuthContext) {
  const user = await loadUser(ctx.userId);
  if (totpActive(user)) throw conflict('Two-step sign-in is already enabled');
  const secret = generateTotpSecret();
  await db
    .update(users)
    .set({ mfaSecretEncrypted: seal(secret), mfaLastUsedStep: null })
    .where(eq(users.id, ctx.userId));
  return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
}

export async function confirmEnrollment(ctx: AuthContext, code: string, meta: RequestMeta) {
  const user = await loadUser(ctx.userId);
  if (totpActive(user)) throw conflict('Two-step sign-in is already enabled');
  if (!user.mfaSecretEncrypted) throw badRequest('Start enrollment first');
  if (!(await consumeTotp(user, code)))
    throw badRequest('The code is not valid. Check your device clock and try again.');
  // Keep the original date if passkeys had already turned two-step sign-in on.
  await db
    .update(users)
    .set({ mfaEnabledAt: user.mfaEnabledAt ?? new Date() })
    .where(eq(users.id, ctx.userId));
  const recoveryCodes = await storeRecoveryCodes(ctx.userId);
  await audit({
    action: AuditAction.MFA_ENABLED,
    actor: ctx,
    meta,
    resourceType: 'user',
    resourceId: ctx.userId,
  });
  return { recoveryCodes };
}

export async function disableMfa(
  ctx: AuthContext,
  password: string,
  code: string,
  meta: RequestMeta,
) {
  const user = await loadUser(ctx.userId);
  const keepsPasskey = await hasPasskey(ctx.userId);
  // Staff must keep a second factor: removing the app is fine only while a passkey remains.
  if (mfaRequiredFor(ctx.role) && !keepsPasskey)
    throw forbidden('Two-step sign-in is mandatory for staff accounts');
  if (!totpActive(user)) throw badRequest('Two-step sign-in is not enabled');
  if (!user.passwordHash || !(await verifyPassword(user.passwordHash, password))) {
    throw badRequest('Password is incorrect');
  }
  if (!(await consumeTotp(user, code))) throw badRequest('The code is not valid');
  await db
    .update(users)
    .set({
      mfaEnabledAt: keepsPasskey ? user.mfaEnabledAt : null,
      mfaSecretEncrypted: null,
      mfaLastUsedStep: null,
    })
    .where(eq(users.id, ctx.userId));
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, ctx.userId));
  await audit({
    action: AuditAction.MFA_DISABLED,
    actor: ctx,
    meta,
    resourceType: 'user',
    resourceId: ctx.userId,
  });
}

export async function regenerateRecoveryCodes(ctx: AuthContext, code: string, meta: RequestMeta) {
  const user = await loadUser(ctx.userId);
  if (!totpActive(user)) throw badRequest('Two-step sign-in is not enabled');
  if (!(await consumeTotp(user, code))) throw badRequest('The code is not valid');
  const recoveryCodes = await storeRecoveryCodes(ctx.userId);
  await audit({
    action: AuditAction.MFA_RECOVERY_CODES_REGENERATED,
    actor: ctx,
    meta,
    resourceType: 'user',
    resourceId: ctx.userId,
  });
  return { recoveryCodes };
}

/* ------------------------------------------------------------------ sign-in challenge --------- */

export async function completeMfaChallenge(
  mfaToken: string,
  input: { code?: string; recoveryCode?: string },
  meta: RequestMeta,
) {
  let userId: string;
  try {
    userId = verifyMfaChallenge(mfaToken);
  } catch {
    throw unauthorized('Your sign-in attempt expired. Please start again.');
  }
  const user = await loadUser(userId);
  const actor = { userId: user.id, role: user.role, facilityId: user.facilityId };
  if (!user.isActive || !user.mfaEnabledAt) throw unauthorized('Sign-in failed');
  const lockedOut = async () => {
    await auditSafe({ action: AuditAction.LOGIN_LOCKED, actor, outcome: 'DENIED', meta });
    return unauthorized('Invalid code, or the account is temporarily locked');
  };
  // Counted before the check, like the password, so a burst of codes cannot outrun the lockout.
  if ((await reserveAttempt(user.id)) === null) throw await lockedOut();

  let ok = false;
  let factor = 'totp';
  if (input.code) {
    ok = await consumeTotp(user, input.code);
  } else if (input.recoveryCode) {
    factor = 'recovery_code';
    const used = await db
      .update(mfaRecoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(mfaRecoveryCodes.userId, user.id),
          eq(mfaRecoveryCodes.codeHash, hashToken(normaliseRecovery(input.recoveryCode))),
          isNull(mfaRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: mfaRecoveryCodes.id });
    ok = used.length === 1;
  }

  if (!ok) {
    const outcome = await failedAttempt(user.id);
    if (outcome === 'locked-meanwhile') throw await lockedOut();
    await auditSafe({
      action: AuditAction.MFA_CHALLENGE_FAILED,
      actor,
      outcome: 'FAILURE',
      meta,
      metadata: { factor, locked: outcome === 'locked' },
    });
    throw unauthorized('Invalid code, or the account is temporarily locked');
  }
  if (factor === 'recovery_code') {
    await auditSafe({ action: AuditAction.MFA_RECOVERY_CODE_USED, actor, meta });
  }
  return completeLogin(user.id, meta, ['password', factor]);
}

/* ------------------------------------------------------------------ password reset ----------- */

/**
 * Creates a reset link and queues the usual reset e-mail to the account's own address, inside the
 * caller's transaction (so the caller's audit entry goes with it). `createdById` is whoever asked
 * on the person's behalf (an administrator or IT support), never shown the link; null when the
 * person asked themselves.
 */
export async function sendPasswordResetLink(
  tx: Executor,
  user: { id: string; email: string; fullName: string; locale: string | null },
  createdById: string | null,
) {
  const token = generateOpaqueToken();
  await tx.insert(oneTimeTokens).values({
    userId: user.id,
    purpose: 'PASSWORD_RESET',
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
    createdById,
  });
  await enqueueEmail(tx, {
    to: user.email,
    userId: user.id,
    template: 'password_reset',
    locale: toLocale(user.locale),
    name: user.fullName,
    url: `${env.WEB_APP_URL}/reset-password?token=${encodeURIComponent(token)}`,
  });
}

/**
 * Always succeeds from the caller's point of view, so the endpoint cannot be used to discover
 * which email addresses have accounts.
 */
export async function requestPasswordReset(email: string, meta: RequestMeta) {
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
  if (!user || !user.isActive || !user.passwordHash) return;

  await db.transaction((tx) => sendPasswordResetLink(tx, user, null));
  await auditSafe({
    action: AuditAction.PASSWORD_RESET_REQUESTED,
    actor: { userId: user.id, role: user.role, facilityId: user.facilityId },
    meta,
  });
}

export async function resetPassword(rawToken: string, password: string, meta: RequestMeta) {
  const now = new Date();
  const user = await db.transaction(async (tx) => {
    const [token] = await tx
      .update(oneTimeTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(oneTimeTokens.tokenHash, hashToken(rawToken)),
          eq(oneTimeTokens.purpose, 'PASSWORD_RESET'),
          isNull(oneTimeTokens.usedAt),
          gt(oneTimeTokens.expiresAt, now),
        ),
      )
      .returning();
    if (!token) throw badRequest('This reset link is invalid or has expired');
    const [u] = await tx
      .update(users)
      .set({
        passwordHash: await hashPassword(password),
        passwordChangedAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
      })
      .where(eq(users.id, token.userId))
      .returning();
    await audit(
      {
        action: AuditAction.PASSWORD_RESET_COMPLETED,
        actor: { userId: u!.id, role: u!.role, facilityId: u!.facilityId },
        meta,
        resourceType: 'user',
        resourceId: u!.id,
      },
      tx,
    );
    return u!;
  });
  // Any session opened with the old password is ended.
  await revokeAllSessions(user.id);
}
