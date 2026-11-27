import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CUSTOMER_ORDER_PAGE_SIZE,
  issueCustomerOrderCursor,
  readCustomerOrderCursor,
  InvalidOrderCursor,
} from '../src/lib/customer-order-pagination.ts';

const accountA=randomUUID();
const accountB=randomUUID();
const sessionA=randomBytes(32).toString('hex');
const sessionB=randomBytes(32).toString('hex');
const position={at:'2026-11-24T12:34:56.123456Z',id:randomUUID()};

test('bounded, authenticated cursor round-trips exact PostgreSQL microseconds',()=>{
  assert.equal(CUSTOMER_ORDER_PAGE_SIZE,20);
  const token=issueCustomerOrderCursor(position,accountA,sessionA);
  assert.match(token,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(readCustomerOrderCursor(token,accountA,sessionA),position);
  assert.equal(readCustomerOrderCursor(token,accountA,sessionA).at,position.at);
  assert.equal(token,issueCustomerOrderCursor(position,accountA,sessionA));
  assert.ok(!token.includes(position.id));
});

test('different customer or login session cannot replay a cursor',()=>{
  const token=issueCustomerOrderCursor(position,accountA,sessionA);
  for(const [account,session] of [[accountB,sessionA],[accountA,sessionB],[accountB,sessionB]]) {
    assert.throws(()=>readCustomerOrderCursor(token,account,session),
      InvalidOrderCursor);
  }
  for(const bad of [
    token.slice(0,-1)+(token.endsWith('A')?'B':'A'),
    token.replace(/^[^.]+/, 'e30'),
    token+'a',
    token+'.extra',
    token.slice(0,-20),
    'not-a-cursor', '', 'a'.repeat(2000),
  ]) {
    assert.throws(()=>readCustomerOrderCursor(bad,accountA,sessionA),
      InvalidOrderCursor,bad.slice(0,40));
  }
  assert.throws(()=>readCustomerOrderCursor(token,'invalid',sessionA),InvalidOrderCursor);
  assert.throws(()=>readCustomerOrderCursor(token,accountA,'invalid'),InvalidOrderCursor);
});

test('invalid positions, ambiguous timestamps and injected fields fail closed',()=>{
  for(const at of [
    '2026-11-24T12:34:56.123Z',
    '2026-11-24T12:34:56Z',
    '2026-11-24T12:34:56.12345+00:00',
    '2026-02-31T12:34:56.123456Z',
    '2026-11-24T25:34:56.123456Z',
    '2026-11-24T12:99:56.123456Z',
    '2026-11-24T12:34:60.123456Z',
    '2026-11-24T12:34:56.123456z',
  ]) {
    assert.throws(()=>issueCustomerOrderCursor({at,id:position.id},accountA,sessionA),
      InvalidOrderCursor,at);
  }
  assert.throws(()=>issueCustomerOrderCursor({...position,id:'other-account'},accountA,sessionA),
    InvalidOrderCursor);
  assert.throws(()=>issueCustomerOrderCursor({...position,providerSecret:'x'},accountA,sessionA),
    InvalidOrderCursor);
  assert.throws(()=>issueCustomerOrderCursor(position,accountA,'0'.repeat(63)),
    InvalidOrderCursor);
});

test('cursor never authorizes payment, provisioning or other mutation',()=>{
  const payload=readCustomerOrderCursor(issueCustomerOrderCursor(position,accountA,sessionA),accountA,sessionA);
  assert.deepEqual(Object.keys(payload).sort(),['at','id']);
  assert.ok(!Object.hasOwn(payload,'paymentReference'));
  assert.ok(!Object.hasOwn(payload,'status'));
});
