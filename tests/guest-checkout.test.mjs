import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { simulateGuestCheckout } from '../src/lib/guest-checkout.ts';
import { hotspots, plans } from '../src/lib/catalog.ts';

const root = resolve(import.meta.dirname, '..');

test('every illustrative plan produces an ephemeral result without payment, account or activation', () => {
  for (const plan of plans) {
    const site = plan.channel === 'wifi' ? hotspots[0] : null;
    const input = { planId: plan.id, quantity: 2, ...(site ? { hotspotId: site.id } : {}) };
    const result = simulateGuestCheckout(input);
    assert.equal(result.type, 'browser_only_simulation');
    assert.equal(result.demo, true);
    assert.equal(result.ephemeral, true);
    assert.equal(result.plan, plan.name);
    assert.equal(result.channel, plan.channel);
    assert.equal(result.quantity, 2);
    assert.equal(result.totalPesewas, plan.amountPesewas * 2);
    assert.match(result.totalFormatted, /^₵[0-9,]+\.[0-9]{2}$/);
    assert.equal(result.selectedHotspotName, site?.name ?? null);
    assert.deepEqual(
      {charged: result.charged, provisioned: result.provisioned,
       paymentReference: result.paymentReference, entitlementId: result.entitlementId,
       savedToAccount: result.savedToAccount},
      {charged: false, provisioned: false, paymentReference: null,
       entitlementId: null, savedToAccount: false},
    );
    assert.match(result.confirmation, /NOT PAID OR ACTIVATED/);
    assert.equal('customerId' in result, false);
    assert.equal('transactionId' in result, false);
  }
});

test('quantity limits, missing Wi-Fi site, unknown site, eSIM and Wi-Fi mismatch fail closed', () => {
  assert.throws(() => simulateGuestCheckout({planId:'wifi-hour',quantity:0,hotspotId:hotspots[0].id}), /Quantity/);
  assert.throws(() => simulateGuestCheckout({planId:'wifi-hour',quantity:6,hotspotId:hotspots[0].id}), /Quantity/);
  assert.throws(() => simulateGuestCheckout({planId:'wifi-hour',quantity:1}), /hotspot/i);
  assert.throws(() => simulateGuestCheckout({planId:'wifi-hour',quantity:1,hotspotId:'not-a-pilot-site'}), /Unknown/);
  assert.throws(() => simulateGuestCheckout({planId:'esim-starter',quantity:1,hotspotId:hotspots[0].id}), /must not/i);
  assert.throws(() => simulateGuestCheckout({planId:'not-a-plan',quantity:1}), /Unknown plan/);
  assert.throws(() => simulateGuestCheckout({planId:'wifi-day',quantity:1.5,hotspotId:hotspots[0].id}), /Quantity/);
});

test('each simulation is ephemeral and never changes catalogue, users, or server state', () => {
  const previous = JSON.stringify(plans);
  const input={planId:'wifi-week',quantity:5,hotspotId:hotspots[1].id};
  const first=simulateGuestCheckout(input);
  const second=simulateGuestCheckout(input);
  assert.deepEqual(first,second);
  assert.notStrictEqual(first,second);
  assert.equal(first.totalFormatted,'₵225.00');
  assert.equal(JSON.stringify(plans),previous);
  assert.equal(Object.isFrozen(first),false);
  first.quantity=99;
  assert.equal(simulateGuestCheckout(input).quantity,5);
});

test('public preview checkout has no API mutation, storage, or real payment flow', () => {
  const source=readFileSync(resolve(root,'src/components/connect-dashboard.tsx'),'utf8');
  const start=source.indexOf('async function simulatePurchase()');
  const end=source.indexOf('\n  return (',start);
  assert.ok(start>=0 && end>start);
  const functionCode=source.slice(start,end);
  assert.match(functionCode,/simulateGuestCheckout\(/);
  assert.doesNotMatch(functionCode,/fetch\(|localStorage|sessionStorage|indexedDB|caches\.|api\/demo\/orders|api\/account|sendBeacon/);
  assert.match(source,/isPublicDemoBuild\s*\?\s*\(/);
  assert.match(source,/role="status" aria-label="Illustrative checkout outcome"/);
  assert.match(source,/modalCloseRef\.current\?\.focus\(\)/);
  assert.match(source,/event\.key === 'Escape'/);
});
