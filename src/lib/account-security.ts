import { createHash, randomBytes } from 'node:crypto';
import { getDatabase, withTransaction } from './database';
import { normalizeEmail, validatePassword, InputError } from './auth-policy';
import { hashPassword, verifyPassword } from './password';
import { emailDeliveryConfigured, sendAccountEmail } from './account-mail';

export type ChallengePurpose = 'verify_email' | 'reset_password';
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function checkChallengeBudget(label: string, key: string, maxAttempts: number, minutes: number): Promise<boolean> {
  const bucket = digest('account-security:' + label + ':' + key);
  const result = await getDatabase().query<{ attempts: number }>(
    "INSERT INTO auth_rate_limits(bucket,attempts) VALUES ($1,1) ON CONFLICT(bucket) DO UPDATE SET attempts = CASE WHEN auth_rate_limits.window_started_at < now() - ($2 * interval '1 minute') THEN 1 ELSE auth_rate_limits.attempts + 1 END, window_started_at=CASE WHEN auth_rate_limits.window_started_at < now() - ($2 * interval '1 minute') THEN now() ELSE auth_rate_limits.window_started_at END, last_attempt_at=now() RETURNING attempts",
    [bucket, minutes],
  );
  return result.rows[0].attempts <= maxAttempts;
}

async function generateChallenge(customerId: string, purpose: ChallengePurpose, ttlMinutes: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await withTransaction(async (db) => {
    // Serialize token issuance per account, so the newest link is always the only active one.
    await db.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE', [customerId]);
    await db.query(
      'UPDATE customer_security_tokens SET consumed_at=now() WHERE customer_id=$1 AND purpose=$2 AND consumed_at IS NULL',
      [customerId, purpose],
    );
    await db.query(
      "INSERT INTO customer_security_tokens(customer_id,purpose,token_hash,expires_at) VALUES ($1,$2,$3,now() + ($4 * interval '1 minute'))",
      [customerId, purpose, digest(token), ttlMinutes],
    );
  });
  return token;
}

export async function dispatchVerificationEmail(customerId: string, email: string): Promise<boolean> {
  if (!emailDeliveryConfigured()) return false;
  const allowed = await checkChallengeBudget('verify-email', customerId, 3, 60);
  if (!allowed) throw new InputError('Too many verification requests. Try again later.', 429);
  const token = await generateChallenge(customerId, 'verify_email', 30);
  await sendAccountEmail(email, 'verify_email', token);
  return true;
}

export async function requestPasswordRecovery(rawEmail: unknown): Promise<void> {
  if (!emailDeliveryConfigured()) throw new InputError('Account recovery email is not configured.', 503);
  const email = normalizeEmail(rawEmail);
  const allowed = await checkChallengeBudget('password-recovery', email, 3, 60);
  // Return identically for unknown accounts and throttled requests.
  if (!allowed) return;
  const result = await getDatabase().query<{ id: string; email: string }>(
    'SELECT id,email FROM customers WHERE lower(email)=$1',
    [email],
  );
  const customer = result.rows[0];
  if (!customer) return;
  const token = await generateChallenge(customer.id, 'reset_password', 15);
  try {
    await sendAccountEmail(customer.email, 'reset_password', token);
  } catch {
    // The response must not reveal whether this address is registered.
    // Operators must monitor SMTP availability separately.
    return;
  }
  await getDatabase().query(
    "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.password.reset.requested','customer',$1)",
    [customer.id],
  );
}

export async function verifyEmail(rawToken: unknown): Promise<void> {
  if (typeof rawToken !== 'string' || !TOKEN_PATTERN.test(rawToken)) throw new InputError('Invalid or expired email verification link.', 400);
  const tokenHash = digest(rawToken);
  if (!HASH_PATTERN.test(tokenHash)) throw new InputError('Invalid verification link.');
  const changed = await withTransaction(async (db) => {
    const result = await db.query<{ id: string; customer_id: string }>(
      "SELECT id,customer_id FROM customer_security_tokens WHERE token_hash=$1 AND purpose='verify_email' AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
      [tokenHash],
    );
    const challenge = result.rows[0];
    if (!challenge) return false;
    await db.query(
      'UPDATE customers SET email_verified_at=COALESCE(email_verified_at,now()),updated_at=now() WHERE id=$1',
      [challenge.customer_id],
    );
    await db.query('UPDATE customer_security_tokens SET consumed_at=now() WHERE id=$1', [challenge.id]);
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.email.verify','customer',$1)",
      [challenge.customer_id],
    );
    return true;
  });
  if (!changed) throw new InputError('Invalid or expired email verification link.', 400);
}

export async function resetPassword(rawToken: unknown, rawPassword: unknown): Promise<void> {
  if (typeof rawToken !== 'string' || !TOKEN_PATTERN.test(rawToken)) throw new InputError('Invalid or expired password reset link.');
  const password = validatePassword(rawPassword);
  const newHash = await hashPassword(password);
  const changed = await withTransaction(async (db) => {
    const result = await db.query<{ id: string; customer_id: string }>(
      "SELECT id,customer_id FROM customer_security_tokens WHERE token_hash=$1 AND purpose='reset_password' AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
      [digest(rawToken)],
    );
    const challenge = result.rows[0];
    if (!challenge) return false;
    await db.query('UPDATE customer_credentials SET password_hash=$1,changed_at=now() WHERE customer_id=$2',
      [newHash, challenge.customer_id]);
    await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',
      [challenge.customer_id]);
    await db.query(
      'UPDATE customer_security_tokens SET consumed_at=now() WHERE customer_id=$1 AND consumed_at IS NULL',
      [challenge.customer_id],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.password.reset','customer',$1)",
      [challenge.customer_id],
    );
    return true;
  });
  if (!changed) throw new InputError('Invalid or expired password reset link.', 400);
}

export async function changePassword(customerId: string, rawCurrent: unknown, rawNext: unknown): Promise<void> {
  const current = validatePassword(rawCurrent);
  const next = validatePassword(rawNext);
  if (current === next) throw new InputError('Choose a different password.');
  const nextHash = await hashPassword(next);
  await withTransaction(async (db) => {
    const result = await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM customer_credentials WHERE customer_id=$1 FOR UPDATE',
      [customerId],
    );
    if (!result.rows[0] || !(await verifyPassword(current, result.rows[0].password_hash))) {
      throw new InputError('Current password was not accepted.', 401);
    }
    await db.query('UPDATE customer_credentials SET password_hash=$1,changed_at=now() WHERE customer_id=$2',
      [nextHash, customerId]);
    await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',
      [customerId]);
    await db.query(
      "UPDATE customer_security_tokens SET consumed_at=now() WHERE customer_id=$1 AND purpose='reset_password' AND consumed_at IS NULL",
      [customerId],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'customer.password.change','customer',$1)",
      [customerId],
    );
  });
}
