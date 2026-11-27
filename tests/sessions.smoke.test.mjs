import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';

const origin = process.env.SMOKE_BASE_URL;
const database = process.env.TEST_DATABASE_URL;

test('session listing, per-account revocation, age checks and cookie invalidation', {
  skip: !origin || !database,
  timeout: 120_000,
}, async () => {
  const url = new URL(origin);
  const dbUrl = new URL(database);
  if (url.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(url.hostname)
      || !['localhost','127.0.0.1'].includes(dbUrl.hostname)) {
    throw new Error('Session integration tests require isolated loopback app and DB.');
  }
  const pool = new pg.Pool({ connectionString: database, max: 1 });
  const password = 'Integration Session Password 2026!';
  const emailA = 'sessions-a-' + randomUUID() + '@example.invalid';
  const emailB = 'sessions-b-' + randomUUID() + '@example.invalid';

  async function call(path, { method = 'GET', cookie, payload, includeOrigin = true } = {}) {
    const headers = {};
    if (includeOrigin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(path, origin), {
      method, headers, cache: 'no-store', ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, body: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
  }
  async function register(email) {
    const result = await call('/api/auth/register', {
      method: 'POST', payload: { email, displayName: 'Session Test Customer', password },
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result;
  }
  async function login(email) {
    const result = await call('/api/auth/login', { method: 'POST', payload: { email, password } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result;
  }
  try {
    assert.equal((await call('/api/account/sessions')).status, 401);
    const aFirst = await register(emailA);
    const aSecond = await login(emailA);
    const bFirst = await register(emailB);
    const aList = await call('/api/account/sessions', { cookie: aSecond.cookie });
    assert.equal(aList.status, 200);
    assert.equal(aList.body.sessions.length, 2);
    assert.equal(aList.body.sessions.filter(s => s.current).length, 1);
    assert.equal(aList.body.sessions.filter(s => !s.current).length, 1);
    assert.equal(aList.body.sessions[0].token_hash, undefined);
    const oldA = aList.body.sessions.find(s => !s.current);
    const currentA = aList.body.sessions.find(s => s.current);

    const attemptCrossCustomer = await call('/api/account/sessions', {
      method: 'POST', cookie: bFirst.cookie, payload: { action: 'revoke', sessionId: currentA.id },
    });
    assert.equal(attemptCrossCustomer.status, 404);
    assert.equal((await call('/api/account', { cookie: aSecond.cookie })).status, 200);

    const withoutOrigin = await call('/api/account/sessions', {
      method: 'POST', cookie: aSecond.cookie, payload: { action: 'revoke', sessionId: oldA.id }, includeOrigin: false,
    });
    assert.equal(withoutOrigin.status, 403);

    const staleHash = createHash('sha256').update(aSecond.cookie.split('=')[1]).digest('hex');
    await pool.query("UPDATE customer_sessions SET created_at=now()-interval '31 minutes' WHERE token_hash=$1", [staleHash]);
    assert.equal((await call('/api/account/sessions', {
      method: 'POST', cookie: aSecond.cookie, payload: { action: 'revoke', sessionId: oldA.id },
    })).status, 403);
    await pool.query('UPDATE customer_sessions SET created_at=now() WHERE token_hash=$1', [staleHash]);

    const otherSessions = await call('/api/account/sessions', {
      method: 'POST', cookie: aSecond.cookie, payload: { action: 'revoke_others' },
    });
    assert.equal(otherSessions.status, 200);
    assert.equal(otherSessions.body.revoked, 1);
    assert.equal(otherSessions.body.currentRevoked, false);
    assert.equal((await call('/api/account', { cookie: aFirst.cookie })).status, 401);
    assert.equal((await call('/api/account', { cookie: aSecond.cookie })).status, 200);

    const expiredOne = await call('/api/account/sessions', {
      method: 'POST', cookie: aSecond.cookie, payload: { action: 'revoke', sessionId: oldA.id },
    });
    assert.equal(expiredOne.status, 404);
    const selfRevoke = await call('/api/account/sessions', {
      method: 'POST', cookie: aSecond.cookie, payload: { action: 'revoke', sessionId: currentA.id },
    });
    assert.equal(selfRevoke.status, 200);
    assert.equal(selfRevoke.body.currentRevoked, true);
    assert.match(selfRevoke.cookie || '', /^lwc_session=/);
    assert.equal((await call('/api/account', { cookie: aSecond.cookie })).status, 401);

    const bSecond = await login(emailB);
    const all = await call('/api/account/sessions', {
      method: 'POST', cookie: bSecond.cookie, payload: { action: 'revoke_all' },
    });
    assert.equal(all.status, 200);
    assert.equal(all.body.revoked, 2);
    assert.equal(all.body.currentRevoked, true);
    assert.equal((await call('/api/account', { cookie: bFirst.cookie })).status, 401);
    assert.equal((await call('/api/account', { cookie: bSecond.cookie })).status, 401);

    const actor = aFirst.body.account.id;
    const audit = await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE actor_id=$1 AND action='customer.sessions.revoke'",
      [actor],
    );
    assert.equal(audit.rows[0].count, 2);
  } finally {
    await pool.end();
  }
});
