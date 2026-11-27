import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRadiusAccountingAttributes as normalize } from '../src/lib/radius-accounting-normalizer.ts';

const base=()=>({
  'Acct-Session-Id':'session-2026-0001',
  'NAS-Identifier':'pilot-nas-001',
  'Acct-Status-Type':'Interim-Update',
  'Acct-Input-Octets':1024,
  'Acct-Output-Octets':2048,
  'Acct-Input-Gigawords':0,
  'Acct-Output-Gigawords':0,
  'Acct-Session-Time':3600,
});
test('MikroTik RFC2869 accounting words combine exactly as strings',()=>{
  const result=normalize({
    ...base(),
    'Acct-Input-Octets':'4294967295','Acct-Input-Gigawords':1,
    'Acct-Output-Octets':32,'Acct-Output-Gigawords':2,
  });
  assert.equal(result.inputBytes,'8589934591');
  assert.equal(result.outputBytes,'8589934624');
  assert.equal(result.totalBytes,'17179869215');
  assert.equal(result.durationSeconds,'3600');
  assert.equal(result.labCounterCompatible,true);
  assert.equal(result.status,'interim');
  assert.equal(result.previewOnly,true);
  assert.equal(result.authenticatedNas,false);
  assert.equal(result.gatewayPaired,false);
  assert.equal(result.sessionAuthorized,false);
  assert.equal(result.billed,false);
});
test('numeric RADIUS status codes and zeroed Start counter defaults',()=>{
  const start=normalize({
    'Acct-Status-Type':1,'Acct-Session-Id':'session-0001',
    'NAS-Identifier':'nas-001',
  });
  assert.equal(start.status,'start');
  assert.equal(start.totalBytes,'0');
  assert.equal(start.durationSeconds,null);
  assert.equal(normalize({...base(),'Acct-Status-Type':3}).status,'interim');
  assert.equal(normalize({...base(),'Acct-Status-Type':2}).status,'stop');
  assert.equal(normalize({...base(),'Acct-Status-Type':'Stop'}).status,'stop');
});
test('exact 64-bit counters avoid float rounding and signal lab limitations',()=>{
  const x=normalize({...base(),
    'Acct-Input-Gigawords':'4294967295','Acct-Input-Octets':'4294967295',
    'Acct-Output-Gigawords':'4294967295','Acct-Output-Octets':'4294967295',
  });
  assert.equal(x.inputBytes,'18446744073709551615');
  assert.equal(x.outputBytes,'18446744073709551615');
  assert.equal(x.totalBytes,'36893488147419103230');
  assert.equal(x.fitsPostgresBigint,false);
  assert.equal(x.labCounterCompatible,false);
  assert.equal(x.requiresTrustedNasMapping,true);
  assert.equal(x.requiresTrustedSequenceAndEventId,true);
});
test('malformed, spoofed or incomplete RADIUS lab attributes fail closed',()=>{
  for(const fields of [
    {'Acct-Status-Type':'Access-Accept'},
    {'Acct-Status-Type':'Alive'},
    {'Acct-Status-Type':'Stop','Acct-Input-Octets':undefined},
    {'Acct-Session-Id':'../bad'},
    {'Acct-Session-Id':'session-01\u202e'},
    {'NAS-Identifier':'nas-01\u200b'},
    {'Acct-Input-Octets':-1},
    {'Acct-Output-Octets':1.5},
    {'Acct-Input-Octets':'1e5'},
    {'Acct-Input-Octets':' 4 '},
    {'Acct-Input-Octets':'0005'},
    {'Acct-Input-Octets':'4294967296'},
    {'Acct-Input-Gigawords':0.5},
    {'Acct-Output-Gigawords':'-1'},
    {'Acct-Input-Gigawords':'4294967296'},
    {'Acct-Session-Time':1.3},
    {'Acct-Input-Octets':undefined,'Acct-Input-Gigawords':1},
    {'Acct-Output-Octets':undefined,'Acct-Output-Gigawords':1},
    {'User-Password':'secret'},
    {'Acct-Status-Type':1,'Acct-Input-Octets':2},
  ]){
    assert.throws(()=>normalize({...base(),...fields}),undefined,JSON.stringify(fields));
  }
});

test('combined accounting total must also fit JavaScript safe integer limit',()=>{
  // Two independently safe counters may sum beyond Number.MAX_SAFE_INTEGER.
  const input={
    'NAS-Identifier':'lab-nas-0001',
    'Acct-Session-Id':'lab-session-0001',
    'Acct-Status-Type':'Interim-Update',
    'Acct-Input-Octets':0xffffffff,
    'Acct-Input-Gigawords':0x001fffff,
    'Acct-Output-Octets':1,
    'Acct-Output-Gigawords':0,
  };
  const exact=normalize(input);
  assert.equal(exact.inputBytes,'9007199254740991');
  assert.equal(exact.outputBytes,'1');
  assert.equal(exact.totalBytes,'9007199254740992');
  assert.equal(exact.fitsPostgresBigint,true);
  assert.equal(exact.labCounterCompatible,false);
  const safe=normalize({...input,'Acct-Output-Octets':0});
  assert.equal(safe.totalBytes,'9007199254740991');
  assert.equal(safe.labCounterCompatible,true);
});
