import test from 'node:test';
import assert from 'node:assert/strict';
import {
  signSandboxPayload, verifySandboxPayload, sandboxPaymentEnabled, sandboxRequestIsLoopback,
} from '../src/lib/sandbox-signature.ts';
import { validateSandboxEvent } from '../src/lib/sandbox-policy.ts';

test('HMAC sandbox signatures bind exact payload and fresh timestamp', () => {
  const key = 'local_test_only_signing_key_000000000000000000000000';
  const payload = Buffer.from('{"eventId":"test-payload"}');
  const time = 1_800_000_000;
  const signature = signSandboxPayload(payload,time,key);
  assert.match(signature,/^[a-f0-9]{64}$/);
  assert.equal(verifySandboxPayload(payload,String(time),signature,key,time),true);
  assert.equal(verifySandboxPayload(payload,String(time),signature,key,time+301),false);
  assert.equal(verifySandboxPayload(payload,String(time),signature,key,time-301),false);
  assert.equal(verifySandboxPayload(payload,String(time),signature,key,time+300),true);
  assert.equal(verifySandboxPayload(Buffer.from(payload.toString()+' '),String(time),signature,key,time),false);
  assert.equal(verifySandboxPayload(payload,String(time),signature,'wrong-secret',time),false);
  assert.equal(verifySandboxPayload(payload,'not-a-time',signature,key,time),false);
  assert.equal(verifySandboxPayload(payload,String(time),signature.toUpperCase(),key,time),false);
  assert.equal(verifySandboxPayload(payload,String(time),null,key,time),false);
});

test('sandbox feature cannot activate without explicit loopback-only configuration', () => {
  const previous = {
    APP_ORIGIN: process.env.APP_ORIGIN,
    PAYMENT_SANDBOX_ENABLED: process.env.PAYMENT_SANDBOX_ENABLED,
    PAYMENT_SANDBOX_LOOPBACK_ONLY: process.env.PAYMENT_SANDBOX_LOOPBACK_ONLY,
    PAYMENT_SANDBOX_SIGNING_KEY: process.env.PAYMENT_SANDBOX_SIGNING_KEY,
    NEXT_PUBLIC_DEMO_MODE: process.env.NEXT_PUBLIC_DEMO_MODE,
  };
  try {
    process.env.PAYMENT_SANDBOX_ENABLED = 'yes';
    process.env.PAYMENT_SANDBOX_LOOPBACK_ONLY = 'yes';
    process.env.PAYMENT_SANDBOX_SIGNING_KEY = 'local_test_only_signing_key_000000000000000000000000';
    process.env.NEXT_PUBLIC_DEMO_MODE = 'true';
    process.env.APP_ORIGIN = 'http://127.0.0.1:3100';
    assert.equal(sandboxPaymentEnabled(),true);
    assert.equal(sandboxRequestIsLoopback('http://127.0.0.1:3100/api/test'),true);
    assert.equal(sandboxRequestIsLoopback('http://localhost:3100/api/test'),true);
    assert.equal(sandboxRequestIsLoopback('http://127.0.0.1:9999/api/test'),false);
    assert.equal(sandboxRequestIsLoopback('https://connect.example.com/api/test'),false);
    process.env.APP_ORIGIN = 'https://connect.example.com';
    assert.equal(sandboxPaymentEnabled(),false);
    process.env.APP_ORIGIN = 'http://127.0.0.1:3100';
    process.env.PAYMENT_SANDBOX_LOOPBACK_ONLY = 'no';
    assert.equal(sandboxPaymentEnabled(),false);
    process.env.PAYMENT_SANDBOX_LOOPBACK_ONLY = 'yes';
    process.env.NEXT_PUBLIC_DEMO_MODE = 'false';
    assert.equal(sandboxPaymentEnabled(),false);
  } finally {
    for (const [name,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name]=value;
    }
  }
});

test('sandbox events accept only known values and safe integer pesewa amounts', () => {
  const event = {
    eventId:'7c6f2512-f2c0-4762-8f77-221972cb05f0',
    intentId:'fbfba540-8200-4430-8514-ecf92c8b86c1',
    result:'confirmed', amountPesewas:250, currency:'GHS', providerReference:'sandbox_demo_1234567',
  };
  assert.deepEqual(validateSandboxEvent(event),event);
  assert.throws(() => validateSandboxEvent({ ...event, amountPesewas: 2.5 }),/amount/);
  assert.throws(() => validateSandboxEvent({ ...event, amountPesewas: Number.MAX_SAFE_INTEGER+1 }),/amount/);
  assert.throws(() => validateSandboxEvent({ ...event, result:'paid' }),/result/);
  assert.throws(() => validateSandboxEvent({ ...event, eventId:'invalid' }),/identifiers/);
});
