import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {generateFixtureVoucherCode,isFixtureVoucherCode,digestFixtureVoucherCode,matchesFixtureVoucherDigest} from '../src/lib/wifi-voucher-fixture-code.ts';
const ctx={organizationId:'10000000-0000-4000-8000-000000000001',keyVersion:1,key:randomBytes(32)};
test('fixture code has a dedicated namespace, 128-bit payload and checksum',()=>{
 const code=generateFixtureVoucherCode();
 assert.match(code,/^LWC-TEST-(?:[0-9A-F]{4}-){8}[0-9A-F]{4}$/);
 assert.equal(code.length,53);assert.equal(isFixtureVoucherCode(code),true);
 const parts=code.slice(9).split('-');const check=parts.pop();
 assert.equal(parts.join('').length,32);
 assert.equal(check,createHash('sha256').update('lwc-fixture-code-check-v1\0'+parts.join(''),'ascii').digest('hex').slice(0,4).toUpperCase());
});
test('random fixture sample has no duplicates (sanity check, not entropy proof)',()=>{
 const sample=Array.from({length:1000},generateFixtureVoucherCode);
 assert.equal(new Set(sample).size,sample.length);
});
test('strict format and checksum reject altered or nonfixture strings',()=>{
 const code=generateFixtureVoucherCode();
 const changed=code.slice(0,-1)+(code.endsWith('0')?'1':'0');
 for(const value of [changed,code.toLowerCase(),code.replace('TEST','LIVE'),code+'\n',' '+code,code.slice(1),null,42]){
  assert.equal(isFixtureVoucherCode(value),false);
  assert.throws(()=>digestFixtureVoucherCode(value,ctx),{message:'Invalid fixture voucher code.'});
 }
});
test('digest is keyed, versioned, domain separated and tenant scoped',()=>{
 const code=generateFixtureVoucherCode();const digest=digestFixtureVoucherCode(code,ctx);
 assert.match(digest,/^[0-9a-f]{64}$/);
 assert.equal(digest,createHmac('sha256',ctx.key).update('lwc-fixture-voucher-digest-v1\0'+ctx.organizationId+'\0'+ctx.keyVersion+'\0'+code,'ascii').digest('hex'));
 assert.equal(matchesFixtureVoucherDigest(code,digest,ctx),true);
 for(const patch of [{key:randomBytes(32)},{keyVersion:2},{organizationId:'20000000-0000-4000-8000-000000000001'}]){
  assert.notEqual(digestFixtureVoucherCode(code,{...ctx,...patch}),digest);
  assert.equal(matchesFixtureVoucherDigest(code,digest,{...ctx,...patch}),false);
 }
});
test('malformed digest and configuration fail closed',()=>{
 const code=generateFixtureVoucherCode();
 for(const expected of [null,'0','g'.repeat(64),'A'.repeat(64),'0'.repeat(64)+'\n'])assert.equal(matchesFixtureVoucherDigest(code,expected,ctx),false);
 for(const patch of [{key:Buffer.alloc(31)},{key:'a'.repeat(32)},{keyVersion:0},{keyVersion:1.5},{organizationId:'invalid'}])assert.throws(()=>digestFixtureVoucherCode(code,{...ctx,...patch}),{message:'Invalid fixture digest configuration.'});
});
