import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Run only against a deliberately configured isolated test server.
// SMOKE_BASE_URL must never point to a public or production service.
const base = process.env.SMOKE_BASE_URL;

test('customer HTTP journey: origin protection, persistence, session lifecycle', {
  skip: !base,
  timeout: 120_000,
}, async (t) => {
  const origin = new URL(base).origin;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error('Smoke tests are restricted to a loopback-only development server.');
  }

  const securityResponse = await fetch(new URL('/api/health', origin));
  assert.equal(securityResponse.headers.get('x-frame-options'), 'DENY');
  assert.equal(securityResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(securityResponse.headers.get('referrer-policy'), 'no-referrer');
  assert.match(securityResponse.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);

  const email = 'lwc-ci-' + randomUUID() + '@example.invalid';
  const password = 'Lightworld CI account passphrase 2026!';

  async function call(path, { method = 'GET', payload, cookie, requestOrigin } = {}) {
    const headers = {};
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (requestOrigin !== undefined) headers.Origin = requestOrigin;
    const response = await fetch(new URL(path, origin), {
      method, headers,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      cache: 'no-store',
    });
    const body = await response.json();
    return { status: response.status, body, setCookie: response.headers.get('set-cookie') ?? '' };
  }

  await t.test('anonymous customer read denied', async () => {
    const result = await call('/api/account');
    assert.equal(result.status, 401);
    assert.equal(result.body.account, null);
  });

  await t.test('cross-origin registration denied', async () => {
    const result = await call('/api/auth/register', {
      method: 'POST',
      requestOrigin: 'http://localhost:49999',
      payload: { email, password, displayName: 'Integration Customer' },
    });
    assert.equal(result.status, 403);
  });

  let initialCookie = '';
  await t.test('registration issues an HttpOnly cookie for an unverified account', async () => {
    const result = await call('/api/auth/register', {
      method: 'POST',
      requestOrigin: origin,
      payload: { email, password, displayName: 'Integration Customer' },
    });
    assert.equal(result.status, 201);
    assert.equal(result.body.account.email, email);
    assert.equal(result.body.account.identityStatus, 'unverified');
    assert.equal(result.body.account.displayName, 'Integration Customer');
    assert.equal(result.body.token, undefined);
    assert.match(result.setCookie, /^lwc_session=[A-Za-z0-9_-]{43};/);
    assert.match(result.setCookie, /httponly/i);
    assert.match(result.setCookie, /samesite=lax/i);
    initialCookie = result.setCookie.split(';')[0];
  });

  await t.test('duplicate email cannot register', async () => {
    const result = await call('/api/auth/register', {
      method: 'POST',
      requestOrigin: origin,
      payload: { email: email.toUpperCase(), password, displayName: 'Second Customer' },
    });
    assert.equal(result.status, 409);
  });

  await t.test('profile requires a valid session and uses its customer ID', async () => {
    const result = await call('/api/account', { cookie: initialCookie });
    assert.equal(result.status, 200);
    assert.equal(result.body.account.email, email);
    assert.equal(result.body.account.displayName, 'Integration Customer');
  });

  await t.test('plan history requires a valid session and exposes no dummy activations', async () => {
    const anonymous = await call('/api/account/entitlements');
    assert.equal(anonymous.status, 401);
    const own = await call('/api/account/entitlements', { cookie: initialCookie });
    assert.equal(own.status, 200);
    assert.deepEqual(own.body, { entitlements: [], readOnly: true });
    assert.ok(!JSON.stringify(own.body).includes('activationCode'));
  });

  await t.test('order history is customer-authenticated, strictly read-only and not payment proof', async () => {
    const anonymous = await call('/api/account/orders');
    assert.equal(anonymous.status, 401);
    const signedIn = await call('/api/account/orders',{cookie:initialCookie});
    assert.equal(signedIn.status,200,JSON.stringify(signedIn.body));
    assert.deepEqual(signedIn.body,{
      orders:[],nextCursor:null,readOnly:true,merchantEvidenceVerified:false,
      liveProvisioningAvailable:false,
    });
    assert.doesNotMatch(JSON.stringify(signedIn.body),
      /paymentReference|idempotencyKey|supplierReference|activationCode|paidAt/);
    for(const query of ['?cursor=forged','?cursor=','?cursor=a&cursor=b','?limit=9999']) {
      const denied=await call('/api/account/orders'+query,{cookie:initialCookie});
      assert.equal(denied.status,400,query);
      assert.deepEqual(denied.body,{error:'Invalid order history cursor.'});
    }
    const anonymousCursor=await call('/api/account/orders?cursor=forged');
    assert.equal(anonymousCursor.status,401);
    const unsupported = await fetch(new URL('/api/account/orders',origin),{
      method:'POST',
      headers:{ Origin:origin, Cookie:initialCookie,
        'Content-Type':'application/json' },
      body:JSON.stringify({action:'mark_paid'}),
    });
    assert.equal(unsupported.status,405);
    const unknownId=randomUUID();
    const unknown=await call('/api/account/orders/'+unknownId,{cookie:initialCookie});
    assert.equal(unknown.status,404);
    const malformed=await call('/api/account/orders/not-an-order',{cookie:initialCookie});
    assert.equal(malformed.status,404);
    assert.deepEqual(unknown.body,malformed.body,
      'Invalid and unknown order IDs must have identical public errors.');
    const otherOrder=await call('/api/account/orders/'+unknownId);
    assert.equal(otherOrder.status,401);
    const statusMutation=await fetch(
      new URL('/api/account/orders/'+unknownId,origin),
      {method:'POST',
       headers:{Origin:origin,Cookie:initialCookie,'Content-Type':'application/json'},
       body:JSON.stringify({status:'paid',paymentReference:'forged'})},
    );
    assert.equal(statusMutation.status,405);
  });

  await t.test('profile mutation rejects missing Origin', async () => {
    const result = await call('/api/account', {
      method: 'PATCH', cookie: initialCookie,
      payload: { displayName: 'Illicit Update' },
    });
    assert.equal(result.status, 403);
  });

  await t.test('authenticated profile update persists', async () => {
    const result = await call('/api/account', {
      method: 'PATCH', cookie: initialCookie, requestOrigin: origin,
      payload: { displayName: 'Updated Integration Customer' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.account.displayName, 'Updated Integration Customer');
    const refreshed = await call('/api/account', { cookie: initialCookie });
    assert.equal(refreshed.body.account.displayName, 'Updated Integration Customer');
  });

  await t.test('logout revokes the previous cookie at the database', async () => {
    const result = await call('/api/auth/logout', {
      method: 'POST', cookie: initialCookie, requestOrigin: origin,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    const denied = await call('/api/account', { cookie: initialCookie });
    assert.equal(denied.status, 401);
    const planHistory = await call('/api/account/entitlements', { cookie: initialCookie });
    assert.equal(planHistory.status, 401);
    const orderHistory = await call('/api/account/orders', { cookie: initialCookie });
    assert.equal(orderHistory.status, 401);
  });

  await t.test('invalid password is rejected', async () => {
    const result = await call('/api/auth/login', {
      method: 'POST', requestOrigin: origin,
      payload: { email, password: 'Another incorrect password 2026' },
    });
    assert.equal(result.status, 401);
  });

  await t.test('correct password issues a different session', async () => {
    const result = await call('/api/auth/login', {
      method: 'POST', requestOrigin: origin, payload: { email, password },
    });
    assert.equal(result.status, 200);
    const replacementCookie = result.setCookie.split(';')[0];
    assert.match(replacementCookie, /^lwc_session=/);
    assert.notEqual(replacementCookie, initialCookie);
    const refreshed = await call('/api/account', { cookie: replacementCookie });
    assert.equal(refreshed.status, 200);
    const logout = await call('/api/auth/logout', {
      method: 'POST', cookie: replacementCookie, requestOrigin: origin,
    });
    assert.equal(logout.status, 200);
    const denied = await call('/api/account', { cookie: replacementCookie });
    assert.equal(denied.status, 401);
  });
});
