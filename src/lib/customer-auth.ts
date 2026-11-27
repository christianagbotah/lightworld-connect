import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { getDatabase, withTransaction } from './database';
import { emailRateBucket, normalizeEmail, validateDisplayName, validatePassword, InputError } from './auth-policy';
import { hashPassword, verifyPassword, spendPasswordWork } from './password';
import { SESSION_COOKIE, SESSION_SECONDS } from './http-security';
import { verifyLoginSecondFactor } from './mfa-service';
import { updateProfileThroughRestrictedWriter } from './profile-writer';

export type CustomerAccount = {
  id: string;
  email: string;
  displayName: string;
  identityStatus: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
};

type AccountRow = { id: string; email: string; display_name: string; identity_status: string; email_verified_at: Date | null; mfa_enabled_at?: Date | null };
function publicAccount(row: AccountRow): CustomerAccount {
  return { id: row.id, email: row.email, displayName: row.display_name, identityStatus: row.identity_status, emailVerified: Boolean(row.email_verified_at), mfaEnabled: Boolean(row.mfa_enabled_at) };
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function issueSession(customerId: string, client: import('pg').PoolClient, mfaVerified = false): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await client.query(
    "INSERT INTO customer_sessions (token_hash, customer_id, expires_at, mfa_verified_at) VALUES ($1,$2,now() + interval '7 days',$3)",
    [sha(token), customerId, mfaVerified ? new Date() : null],
  );
  // Bound outstanding sessions. The oldest excess sessions are invalidated server-side.
  await client.query(
    `UPDATE customer_sessions SET revoked_at=now() WHERE token_hash IN (
       SELECT token_hash FROM customer_sessions WHERE customer_id=$1
         AND revoked_at IS NULL AND expires_at>now()
       ORDER BY created_at DESC, token_hash DESC OFFSET 20
     )`,
    [customerId],
  );
  return token;
}

export async function registerCustomer(input: Record<string, unknown>): Promise<{ account: CustomerAccount; token: string }> {
  const email = normalizeEmail(input.email);
  const displayName = validateDisplayName(input.displayName);
  const password = validatePassword(input.password);
  const passwordHash = await hashPassword(password);
  try {
    return await withTransaction(async (db) => {
      const inserted = await db.query<AccountRow>(
        "INSERT INTO customers (email, display_name) VALUES ($1,$2) RETURNING id,email,display_name,identity_status,email_verified_at",
        [email, displayName],
      );
      const account = publicAccount(inserted.rows[0]);
      await db.query('INSERT INTO customer_credentials (customer_id,password_hash) VALUES ($1,$2)', [account.id, passwordHash]);
      const token = await issueSession(account.id, db);
      await db.query(
        "INSERT INTO audit_events (actor_id, action, entity_type, entity_id) VALUES ($1,'customer.register','customer',$1)",
        [account.id],
      );
      return { account, token };
    });
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      throw new InputError('An account already exists with this email.', 409);
    }
    throw error;
  }
}

export async function loginCustomer(input: Record<string, unknown>): Promise<{ account: CustomerAccount; token: string }> {
  const email = normalizeEmail(input.email);
  const password = validatePassword(input.password);
  const bucket = sha(emailRateBucket(email));
  const attempts = await getDatabase().query<{ attempts: number }>(
    "INSERT INTO auth_rate_limits (bucket, attempts) VALUES ($1,1) ON CONFLICT (bucket) DO UPDATE SET attempts = CASE WHEN auth_rate_limits.window_started_at < now() - interval '15 minutes' THEN 1 ELSE auth_rate_limits.attempts + 1 END, window_started_at = CASE WHEN auth_rate_limits.window_started_at < now() - interval '15 minutes' THEN now() ELSE auth_rate_limits.window_started_at END, last_attempt_at = now() RETURNING attempts",
    [bucket],
  );
  if (attempts.rows[0].attempts > 8) throw new InputError('Too many sign-in attempts. Try again in 15 minutes.', 429);
  const result = await getDatabase().query<AccountRow & { password_hash: string }>(
    'SELECT c.id,c.email,c.display_name,c.identity_status,c.email_verified_at,ma.enabled_at AS mfa_enabled_at,a.password_hash FROM customers c INNER JOIN customer_credentials a ON a.customer_id=c.id LEFT JOIN customer_mfa ma ON ma.customer_id=c.id WHERE lower(c.email)=$1',
    [email],
  );
  const candidate = result.rows[0];
  const matches = candidate ? await verifyPassword(password, candidate.password_hash) : (await spendPasswordWork(password), false);
  if (!matches) throw new InputError('Email or password was not accepted.', 401);
  return await withTransaction(async (db) => {
    const mfaVerified = await verifyLoginSecondFactor(db, candidate.id, input.otp, input.recoveryCode);
    const token = await issueSession(candidate.id, db, mfaVerified);
    await db.query('DELETE FROM auth_rate_limits WHERE bucket=$1', [bucket]);
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.login','customer',$1)",
      [candidate.id],
    );
    return { account: publicAccount(candidate), token };
  });
}

export async function currentCustomer(): Promise<{ account: CustomerAccount; tokenHash: string; sessionCreatedAt: Date; mfaVerifiedAt: Date | null } | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const result = await getDatabase().query<AccountRow & { session_created_at: Date; mfa_verified_at: Date | null }>(
    "SELECT s.created_at AS session_created_at,s.mfa_verified_at,c.id,c.email,c.display_name,c.identity_status,c.email_verified_at,ma.enabled_at AS mfa_enabled_at FROM customer_sessions s JOIN customers c ON c.id=s.customer_id LEFT JOIN customer_mfa ma ON ma.customer_id=c.id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > now()",
    [sha(token)],
  );
  if (!result.rows[0]) return null;
  return { account: publicAccount(result.rows[0]), tokenHash: sha(token), sessionCreatedAt: result.rows[0].session_created_at, mfaVerifiedAt: result.rows[0].mfa_verified_at };
}

export async function revokeSession(tokenHash: string): Promise<void> {
  await getDatabase().query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [tokenHash]);
}

export async function updateCustomerProfile(id: string, value: unknown, sessionHash: string): Promise<CustomerAccount> {
  const displayName = validateDisplayName(value);
  if (process.env.LWC_PROFILE_WRITER_DATABASE_URL) {
    const row = await updateProfileThroughRestrictedWriter(sessionHash,displayName);
    if (row.id !== id) throw new Error('Profile writer returned the wrong customer identity.');
    return publicAccount(row);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new InputError('Secure profile updates are not configured on this server.', 503);
  }
  return await withTransaction(async (db) => {
    const result = await db.query<AccountRow>(
      'UPDATE customers SET display_name=$1, updated_at=now() WHERE id=$2 RETURNING id,email,display_name,identity_status,email_verified_at,(SELECT enabled_at FROM customer_mfa WHERE customer_id=customers.id) AS mfa_enabled_at',
      [displayName, id],
    );
    if (!result.rows[0]) throw new InputError('Account not found.', 404);
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.profile.update','customer',$1)",
      [id],
    );
    return publicAccount(result.rows[0]);
  });
}

export function setSessionCookie(response: import('next/server').NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', path: '/', maxAge: SESSION_SECONDS,
  });
}

export function clearSessionCookie(response: import('next/server').NextResponse): void {
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', path: '/', maxAge: 0,
  });
}
