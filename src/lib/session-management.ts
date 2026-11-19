import { getDatabase, withTransaction } from './database';
import { InputError } from './auth-policy';
import { isUuid } from './console-policy';

type SessionRow = {
  public_id: string;
  token_hash: string;
  created_at: Date;
  expires_at: Date;
  mfa_verified_at: Date | null;
};

export type VisibleSession = {
  id: string;
  current: boolean;
  createdAt: string;
  expiresAt: string;
  mfaVerified: boolean;
};

export async function listCustomerSessions(customerId: string, currentTokenHash: string): Promise<VisibleSession[]> {
  const result = await getDatabase().query<SessionRow>(
    `SELECT public_id,token_hash,created_at,expires_at,mfa_verified_at
     FROM customer_sessions
     WHERE customer_id=$1 AND revoked_at IS NULL AND expires_at>now()
     ORDER BY created_at DESC,public_id DESC LIMIT 30`,
    [customerId],
  );
  return result.rows.map((session) => ({
    id: session.public_id,
    current: session.token_hash === currentTokenHash,
    createdAt: session.created_at.toISOString(),
    expiresAt: session.expires_at.toISOString(),
    mfaVerified: Boolean(session.mfa_verified_at),
  }));
}

export async function revokeCustomerSessions(
  customerId: string, currentTokenHash: string,
  input: Record<string, unknown>,
): Promise<{ revoked: number; currentRevoked: boolean }> {
  const action = input.action;
  if (action !== 'revoke' && action !== 'revoke_others' && action !== 'revoke_all') {
    throw new InputError('Choose revoke, revoke_others or revoke_all.');
  }
  if (action === 'revoke' && !isUuid(input.sessionId)) {
    throw new InputError('A valid session identifier is required.');
  }
  if (action !== 'revoke' && input.sessionId !== undefined) {
    throw new InputError('Session identifier is only permitted when revoking one session.');
  }
  return await withTransaction(async (db) => {
    const params = action === 'revoke' ? [customerId,input.sessionId] : action === 'revoke_others' ? [customerId,currentTokenHash] : [customerId];
    const predicate = action === 'revoke' ? 'public_id=$2'
      : action === 'revoke_others' ? 'token_hash<>$2' : 'TRUE';
    const result = await db.query<{ token_hash: string }>(
      `UPDATE customer_sessions SET revoked_at=now()
       WHERE customer_id=$1 AND revoked_at IS NULL AND ${predicate}
       RETURNING token_hash`,
      params,
    );
    if (action === 'revoke' && !result.rowCount) {
      throw new InputError('Session not found.', 404);
    }
    const currentRevoked = result.rows.some((row) => row.token_hash === currentTokenHash);
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES ($1,'customer.sessions.revoke','customer',$1,$2::jsonb)",
      [customerId,JSON.stringify({ action, count: result.rowCount, currentRevoked })],
    );
    return { revoked: result.rowCount ?? 0, currentRevoked };
  });
}
