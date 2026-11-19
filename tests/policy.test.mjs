import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTotalPesewas, validateDemoOrder, availableBytes } from '../src/lib/policy.ts';

test('integer-pesewa pricing remains exact', () => {
  assert.equal(calculateTotalPesewas(1250, 3), 3750);
  assert.throws(() => calculateTotalPesewas(1250, 0), RangeError);
  assert.throws(() => calculateTotalPesewas(1250, 6), RangeError);
  assert.throws(() => calculateTotalPesewas(-1, 1), RangeError);
});

test('Wi-Fi orders require a hotspot and eSIM orders do not accept one', () => {
  assert.throws(() => validateDemoOrder({ planId: 'wifi-day', quantity: 1 }), /hotspot/);
  assert.equal(validateDemoOrder({ planId: 'wifi-day', quantity: 1, hotspotId: 'pilot-accra-a' }).hotspotId, 'pilot-accra-a');
  assert.throws(() => validateDemoOrder({ planId: 'esim-pro', hotspotId: 'pilot-accra-a' }), /eSIM/);
  assert.throws(() => validateDemoOrder({ planId: 'esim-pro', hotspotId: '' }), /hotspot/);
  assert.throws(() => validateDemoOrder({ planId: 'esim-pro', hotspotId: 0 }), /hotspot/);
  assert.throws(() => validateDemoOrder({ planId: 'wifi-day', hotspotId: {} }), /hotspot/);
});

test('unknown plans and unsafe quantities are rejected', () => {
  assert.throws(() => validateDemoOrder({ planId: 'fake', quantity: 1 }), /Unknown/);
  assert.throws(() => validateDemoOrder({ planId: 'esim-pro', quantity: 1.5 }), /Quantity/);
});

test('quota never becomes negative and byte counts remain precise', () => {
  assert.equal(availableBytes(10000000000n, 7000000000n), 3000000000n);
  assert.equal(availableBytes(100n, 120n), 0n);
  assert.throws(() => availableBytes(100n, -1n), RangeError);
});
