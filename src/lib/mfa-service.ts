import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDatabase, withTransaction } from './database';
import { InputError, validatePassword } from './auth-policy';
import { verifyPassword } from './password';
import {
  decryptMfaSecret, encryptMfaSecret, generateMfaSecret,
  matchingTotpCounter, mfaConfigured, mfaProvisioningUri,
} from './mfa-crypto';

type MfaRow = {
  secret_encrypted: string;
  pending_expires_at: Date | null;
  enabled_at: Date | null;
  last_used_counter: string | null;
};

const recoveryDigest = (code: string) =>
  createHash('sha256').update('lwc-mfa-recovery:' + code).digest('hex');

function requireMfaEncryption(): void {
  if (!mfaConfigured()) throw new InputError('Multi-factor authentication is not configured on this server.', 503);
}

async function mfaAttemptBudget(db: PoolClient, customerId: string, action: string, limit: number, minutes: number): Promise<void> {
  const bucket = createHash('sha256').update('mfa:' + action + ':' + customerId).digest('hex');
  const result = await db.query<{ attempts: number }>(
    "INSERT INTO auth_rate_limits(bucket,attempts) VALUES ($1,1) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at < now()-($2 * interval '1 minute') THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=CASE WHEN auth_rate_limits.window_started_at < now()-($2 * interval '1 minute') THEN now() ELSE auth_rate_limits.window_started_at END,last_attempt_at=now() RETURNING attempts",
    [bucket, minutes],
  );
  if (result.rows[0].attempts > limit) throw new InputError('Too many authentication attempts. Try again later.', 429);
}

export async function beginMfaSetup(customerId: string, email: string, currentPassword: unknown): Promise<{
  secret: string; provisioningUri: string; expiresInSeconds: number;
}> {
  requireMfaEncryption();
  const password = validatePassword(currentPassword);
  const secret = generateMfaSecret();
  const encrypted = encryptMfaSecret(secret);
  return await withTransaction(async (db) => {
    // A single-row lock serializes concurrent setup and confirmation per customer.
    const eligible = await db.query('SELECT id FROM customers WHERE id=$1 AND email_verified_at IS NOT NULL FOR UPDATE', [customerId]);
    if (!eligible.rowCount) throw new InputError('Verify your email before enabling an authenticator.', 403);
    const account = await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM customer_credentials WHERE customer_id=$1 FOR UPDATE', [customerId],
    );
    if (!account.rows[0] || !(await verifyPassword(password, account.rows[0].password_hash))) {
      throw new InputError('Current password is incorrect.', 401);
    }
    const existing = await db.query<{ enabled_at: Date | null }>(
      'SELECT enabled_at FROM customer_mfa WHERE customer_id=$1 FOR UPDATE', [customerId],
    );
    if (existing.rows[0]?.enabled_at) throw new InputError('Multi-factor authentication is already enabled.', 409);
    await db.query(
      `INSERT INTO customer_mfa(customer_id,secret_encrypted,pending_expires_at) VALUES ($1,$2,now()+interval '10 minutes')
       ON CONFLICT(customer_id) DO UPDATE SET secret_encrypted=EXCLUDED.secret_encrypted,
         pending_expires_at=EXCLUDED.pending_expires_at,enabled_at=NULL,last_used_counter=NULL,updated_at=now()`,
      [customerId, encrypted],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.mfa.setup.begin','customer',$1)",
      [customerId],
    );
    return { secret, provisioningUri: mfaProvisioningUri(secret, email), expiresInSeconds: 600 };
  });
}

export async function confirmMfaSetup(customerId: string, tokenHash: string, code: unknown): Promise<{ recoveryCodes: string[] }> {
  requireMfaEncryption();
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new InputError('Enter a six-digit authenticator code.');
  // We count attempts outside the confirmation transaction, so unsuccessful submissions cannot roll back the budget.
  await withTransaction(async (db) => { await mfaAttemptBudget(db, customerId, 'confirm', 8, 15); });
  return await withTransaction(async (db) => {
    await db.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE', [customerId]);
    const result = await db.query<MfaRow>(
      'SELECT secret_encrypted,pending_expires_at,enabled_at,last_used_counter FROM customer_mfa WHERE customer_id=$1 FOR UPDATE',
      [customerId],
    );
    const row = result.rows[0];
    if (!row || row.enabled_at || !row.pending_expires_at || row.pending_expires_at.getTime() < Date.now()) {
      throw new InputError('Setup expired. Start multi-factor setup again.', 400);
    }
    const counter = matchingTotpCounter(decryptMfaSecret(row.secret_encrypted), code);
    if (counter === null) throw new InputError('Authenticator code was not accepted.', 401);
    const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(16).toString('base64url'));
    await db.query(
      'UPDATE customer_mfa SET enabled_at=now(),pending_expires_at=NULL,last_used_counter=$2,updated_at=now() WHERE customer_id=$1',
      [customerId,counter],
    );
    for (const recoveryCode of recoveryCodes) {
      await db.query('INSERT INTO customer_mfa_recovery_codes(customer_id,code_hash) VALUES ($1,$2)',
        [customerId,recoveryDigest(recoveryCode)]);
    }
    await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND token_hash<>$2 AND revoked_at IS NULL',
      [customerId,tokenHash]);
    const session = await db.query(
      'UPDATE customer_sessions SET mfa_verified_at=now() WHERE token_hash=$1 AND customer_id=$2 AND revoked_at IS NULL AND expires_at>now() RETURNING token_hash',
      [tokenHash,customerId],
    );
    if (!session.rowCount) throw new InputError('Sign in again to finish setup.', 401);
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.mfa.enabled','customer',$1)",
      [customerId],
    );
    return { recoveryCodes };
  });
}

export async function mfaStatus(customerId: string): Promise<{ enabled: boolean; configured: boolean; recoveryCodesRemaining: number }> {
  const result = await getDatabase().query<{ enabled: boolean; recovery_count: number }>(
    `SELECT COALESCE(m.enabled_at IS NOT NULL,false) AS enabled,
      (SELECT count(*)::int FROM customer_mfa_recovery_codes c WHERE c.customer_id=$1 AND c.consumed_at IS NULL) AS recovery_count
     FROM (SELECT 1) seed LEFT JOIN customer_mfa m ON m.customer_id=$1`, [customerId],
  );
  return {
    enabled: Boolean(result.rows[0]?.enabled), configured: mfaConfigured(),
    recoveryCodesRemaining: Number(result.rows[0]?.recovery_count ?? 0),
  };
}

export async function verifyLoginSecondFactor(db: PoolClient, customerId: string, rawCode: unknown, rawRecoveryCode: unknown): Promise<boolean> {
  const result = await db.query<MfaRow>(
    'SELECT secret_encrypted,enabled_at,last_used_counter,pending_expires_at FROM customer_mfa WHERE customer_id=$1 FOR UPDATE',
    [customerId],
  );
  const row = result.rows[0];
  if (!row?.enabled_at) return false;
  requireMfaEncryption();
  if (typeof rawCode === 'string') {
    const oldCounter = row.last_used_counter === null ? null : Number(row.last_used_counter);
    if (oldCounter !== null && !Number.isSafeInteger(oldCounter)) throw new Error('Invalid stored MFA counter');
    const nextCounter = matchingTotpCounter(decryptMfaSecret(row.secret_encrypted), rawCode, Date.now(), oldCounter);
    if (nextCounter !== null) {
      await db.query('UPDATE customer_mfa SET last_used_counter=$2,updated_at=now() WHERE customer_id=$1', [customerId,nextCounter]);
      return true;
    }
  }
  if (typeof rawRecoveryCode === 'string' && /^[A-Za-z0-9_-]{22}$/.test(rawRecoveryCode)) {
    const consumed = await db.query(
      'UPDATE customer_mfa_recovery_codes SET consumed_at=now() WHERE customer_id=$1 AND code_hash=$2 AND consumed_at IS NULL RETURNING code_hash',
      [customerId,recoveryDigest(rawRecoveryCode)],
    );
    if (consumed.rowCount) {
      await db.query(
        "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.mfa.recovery.used','customer',$1)",
        [customerId],
      );
      return true;
    }
  }
  throw new InputError('Email, password, or verification code was not accepted.', 401);
}
