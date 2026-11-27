import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  validateOrganization, validateMember, isUuid,
} from '../src/lib/console-policy.ts';

test('partner intake validates types, names, email, HTTPS and optional contact information', () => {
  const value = validateOrganization({
    name: '  Acme   Networks ', kind: 'partner', contactEmail: ' PARTNERS@EXAMPLE.COM ',
    websiteUrl: 'https://example.com/contact', supportPhone: '+233 24 000 0000',
    addressText: 'Accra, Ghana',
  });
  assert.equal(value.name, 'Acme Networks');
  assert.equal(value.kind, 'partner');
  assert.equal(value.contactEmail, 'partners@example.com');
  assert.equal(value.websiteUrl, 'https://example.com/contact');
  assert.throws(() => validateOrganization({ name: 'A', kind: 'partner', contactEmail: 'x@example.com' }), /name/);
  assert.throws(() => validateOrganization({ name: 'Agency', kind: 'platform', contactEmail: 'x@example.com' }), /partner or enterprise/);
  assert.throws(() => validateOrganization({ name: 'Agency', kind: 'partner', contactEmail: 'bad' }), /email/);
  assert.throws(() => validateOrganization({ name: 'Agency', kind: 'partner', contactEmail: 'x@example.com', websiteUrl: 'http://example.com' }), /HTTPS/);
  assert.throws(() => validateOrganization({ name: 'Agency', kind: 'partner', contactEmail: 'x@example.com', websiteUrl: 'https://user:pass@example.com' }), /HTTPS/);
  assert.throws(() => validateOrganization({ name: 'Agency', kind: 'partner', contactEmail: 'x@example.com', supportPhone: 'abc' }), /telephone/);
});

test('member assignments accept only predefined partner roles', () => {
  assert.deepEqual(validateMember({ email: ' STAFF@EXAMPLE.COM ', role: 'partner_viewer' }), {
    email: 'staff@example.com', role: 'partner_viewer',
  });
  assert.throws(() => validateMember({ email: 'staff@example.com', role: 'platform_admin' }), /partner role/);
  assert.throws(() => validateMember({ email: 'staff@example.com', role: 'owner' }), /partner role/);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid('95bbf487-28d6-490c-97cc-14aaad580ddd'), true);
});

test('offline bootstrap refuses execution without the explicit administrative gate', () => {
  const { DATABASE_URL: _db, LWC_ALLOW_ADMIN_BOOTSTRAP: _gate, LWC_ADMIN_EMAIL: _email, ...env } = process.env;
  const result = spawnSync(process.execPath, ['scripts/bootstrap-platform-admin.mjs'], {
    env, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing role bootstrap/);
});
