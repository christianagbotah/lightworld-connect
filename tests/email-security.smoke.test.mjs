import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Only GitHub CI's isolated Mailpit service is allowed to reveal challenge links.
// Both app and local mail catcher must be loopback-only; never use real inboxes.
const app = process.env.SMOKE_BASE_URL;
const mailer = process.env.MAILPIT_BASE_URL;

test('email verification, account recovery and session-wide password revocation', {
  skip: !app || !mailer,
  timeout: 120_000,
}, async () => {
  for (const candidate of [app, mailer]) {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('Email challenge integration tests require isolated loopback services.');
    }
  }
  const origin = new URL(app).origin;
  const mailOrigin = new URL(mailer).origin;
  const email = 'security-' + randomUUID() + '@example.invalid';
  const password = 'Original email security password 2026!';
  const changed = 'Changed email security password 2026!';
  const finalPassword = 'Final email security password 2026!';

  async function call(path, { payload, cookie } = {}) {
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(new URL(path, origin), {
      method: 'POST', headers, body: JSON.stringify(payload ?? {}),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  async function readMail(subject) {
    // Delivery is awaited by the application, but permit short Mailpit indexing lag.
    for (let tries = 0; tries < 25; tries++) {
      const response = await fetch(new URL('/api/v1/messages?limit=100', mailOrigin));
      assert.equal(response.status, 200);
      const inbox = await response.json();
      const messages = inbox.messages ?? inbox.Messages ?? [];
      const item = messages.find((entry) =>
        (entry.To ?? entry.to ?? []).some((recipient) =>
          String(recipient.Address ?? recipient.address ?? '').toLowerCase() === email)
        && String(entry.Subject ?? entry.subject ?? '').includes(subject));
      if (item) {
        const messageResponse = await fetch(new URL('/api/v1/message/' + encodeURIComponent(item.ID ?? item.id), mailOrigin));
        assert.equal(messageResponse.status, 200);
        const result = await messageResponse.json();
        return String(result.Text ?? result.text ?? '');
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Expected message not delivered to isolated Mailpit.');
  }

  const unknown = await call('/api/auth/password/forgot', { payload: { email: 'unknown-' + randomUUID() + '@example.invalid' } });
  assert.equal(unknown.status, 202);
  assert.equal(unknown.body.accepted, true);

  const registered = await call('/api/auth/register', {
    payload: { email, displayName: 'Security Test Customer', password },
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.account.emailVerified, false);
  assert.equal(registered.body.account.identityStatus, 'unverified');
  assert.equal(registered.body.verificationEmailStatus, 'sent');
  assert.equal(registered.body.token, undefined);
  const initialCookie = registered.cookie;
  assert.match(initialCookie, /^lwc_session=/);

  const verificationText = await readMail('Verify your Lightworld Connect email');
  const verificationMatch = verificationText.match(/#verify=([A-Za-z0-9_-]{43})/);
  assert.ok(verificationMatch, 'Verification email should contain a one-time token fragment.');
  const verificationToken = verificationMatch[1];

  const invalid = await call('/api/auth/email/verify', { payload: { token: 'not-a-real-token' } });
  assert.equal(invalid.status, 400);
  const verified = await call('/api/auth/email/verify', { payload: { token: verificationToken } });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.verified, true);
  const replayVerification = await call('/api/auth/email/verify', { payload: { token: verificationToken } });
  assert.equal(replayVerification.status, 400);

  const accountResponse = await fetch(new URL('/api/account', origin), { headers: { Cookie: initialCookie } });
  assert.equal(accountResponse.status, 200);
  const accountDetails = await accountResponse.json();
  assert.equal(accountDetails.account.emailVerified, true);
  assert.equal(accountDetails.account.identityStatus, 'unverified');
  const resend = await call('/api/auth/email/resend', { cookie: initialCookie });
  assert.equal(resend.status, 200);
  assert.deepEqual(resend.body, { sent: false, verified: true });

  const recovery = await call('/api/auth/password/forgot', { payload: { email } });
  assert.equal(recovery.status, 202);
  assert.equal(recovery.body.accepted, true);
  assert.deepEqual(recovery.body, unknown.body);
  const recoveryText = await readMail('Reset your Lightworld Connect password');
  const recoveryMatch = recoveryText.match(/#reset=([A-Za-z0-9_-]{43})/);
  assert.ok(recoveryMatch, 'Recovery email should contain a one-time token fragment.');

  const reset = await call('/api/auth/password/reset', {
    payload: { token: recoveryMatch[1], password: changed },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.reset, true);
  const resetReplay = await call('/api/auth/password/reset', {
    payload: { token: recoveryMatch[1], password: 'Unused changed password 2026!' },
  });
  assert.equal(resetReplay.status, 400);

  const oldSession = await fetch(new URL('/api/account', origin), { headers: { Cookie: initialCookie } });
  assert.equal(oldSession.status, 401);
  const invalidOldLogin = await call('/api/auth/login', { payload: { email, password } });
  assert.equal(invalidOldLogin.status, 401);
  const newLogin = await call('/api/auth/login', { payload: { email, password: changed } });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.account.emailVerified, true);
  const secondCookie = newLogin.cookie;

  const wrongCurrent = await call('/api/auth/password/change', {
    cookie: secondCookie, payload: { currentPassword: password, newPassword: finalPassword },
  });
  assert.equal(wrongCurrent.status, 401);
  const properChange = await call('/api/auth/password/change', {
    cookie: secondCookie, payload: { currentPassword: changed, newPassword: finalPassword },
  });
  assert.equal(properChange.status, 200);
  assert.equal(properChange.body.changed, true);
  const revokedAgain = await fetch(new URL('/api/account', origin), { headers: { Cookie: secondCookie } });
  assert.equal(revokedAgain.status, 401);
  const obsolete = await call('/api/auth/login', { payload: { email, password: changed } });
  assert.equal(obsolete.status, 401);
  const finalLogin = await call('/api/auth/login', { payload: { email, password: finalPassword } });
  assert.equal(finalLogin.status, 200);
  assert.notEqual(finalLogin.cookie, secondCookie);
  assert.equal((await call('/api/auth/logout', { cookie: finalLogin.cookie })).status, 200);
});
