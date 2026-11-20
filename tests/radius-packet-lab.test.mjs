import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectOfflineRadiusAccountingRequest as inspect } from '../src/lib/radius-packet-lab.ts';

const SECRET=Buffer.from('fixture-only-radius-shared-secret-2026');
// Independently generated RFC 2866 known-answer fixture, with:
// NAS lab-mikrotik-001, session lab-session-0001, interim,
// input=2^32+0xffffffff, output=2*2^32+123, elapsed=3600.
// Built by Python hashlib.md5 over header+16 zero bytes+TLVs+shared secret.
const KNOWN_PACKET='0425005ca8dade7e6dfcad3b0b4ecaac7078dc5720126c61622d6d696b726f74696b2d3030312c126c61622d73657373696f6e2d303030312806000000032a06ffffffff2b060000007b3406000000013506000000022e0600000e10';
const known=()=>Buffer.from(KNOWN_PACKET,'hex');

function tlv(type,bytes){
  return Buffer.concat([Buffer.from([type,2+bytes.length]),bytes]);
}
function str(type,s){return tlv(type,Buffer.from(s));}
function integer(type,n){const value=Buffer.alloc(4);value.writeUInt32BE(n);return tlv(type,value);}
function build(parts,secret=SECRET,identifier=37,code=4){
  const attributes=Buffer.concat(parts);
  const prefix=Buffer.alloc(4);prefix[0]=code;prefix[1]=identifier;
  prefix.writeUInt16BE(20+attributes.length,2);
  const hash=createHash('md5').update(prefix).update(Buffer.alloc(16))
    .update(attributes).update(secret).digest();
  return Buffer.concat([prefix,hash,attributes]);
}
const standard=()=>[str(32,'lab-mikrotik-001'),str(44,'lab-session-0001'),
  integer(40,3),integer(42,0xffffffff),integer(43,123),integer(52,1),
  integer(53,2),integer(46,3600)];
test('RFC 2866 deterministic known-answer packet matches authenticator and Gigawords',()=>{
  const packet=known();
  assert.equal(packet.length,92);
  assert.deepEqual(build(standard()),packet,
    'Independent fixed MD5 test vector must match the packet builder.');
  const response=inspect(packet,SECRET);
  assert.equal(response.packetIdentifier,37);
  assert.equal(response.legacyRequestAuthenticatorMatched,true);
  assert.equal(response.accounting.status,'interim');
  assert.equal(response.accounting.inputBytes,'8589934591');
  assert.equal(response.accounting.outputBytes,'8589934715');
  assert.equal(response.accounting.totalBytes,'17179869306');
  assert.equal(response.accounting.durationSeconds,'3600');
  assert.equal(response.packetSha256,createHash('sha256').update(packet).digest('hex'));
  assert.deepEqual(response.untrustedTransportHints,{
    nasIpv4Address:null,acctDelaySeconds:null,eventTimestampSeconds:null,
  });
  assert.equal(response.offlineFixtureOnly,true);
  assert.equal(response.productionSafe,false);
  assert.equal(response.nasIdentityVerified,false);
  assert.equal(response.replayProtectionVerified,false);
  assert.equal(response.radiusTransportTrusted,false);
  assert.equal(response.accounting.billed,false);
  assert.equal(response.accounting.gatewayPaired,false);
});

test('RADIUS offline validator rejects tampering, wrong shared secrets and non-accounting codes',()=>{
  const packet=known();
  const wrong=Buffer.from(packet);wrong[31]^=1;
  const alteredAuthenticator=Buffer.from(packet);alteredAuthenticator[5]^=1;
  const extended=Buffer.concat([packet,Buffer.from([0])]);
  const truncated=packet.subarray(0,-1);
  const code5=build(standard(),SECRET,37,5);
  for(const item of [
    ()=>inspect(wrong,SECRET),
    ()=>inspect(alteredAuthenticator,SECRET),
    ()=>inspect(packet,Buffer.from('another-lab-test-secret-2026')),
    ()=>inspect(extended,SECRET),
    ()=>inspect(truncated,SECRET),
    ()=>inspect(code5,SECRET),
    ()=>inspect(Buffer.alloc(19),SECRET),
    ()=>inspect(Buffer.alloc(4096),SECRET),
    ()=>inspect(packet,Buffer.alloc(0)),
  ]) assert.throws(item);
});

test('valid authenticator does not excuse missing, repeated, malformed or unsupported TLVs',()=>{
  const parts=standard();
  const variants=[
    parts.filter((_,i)=>i!==0), // NAS missing
    parts.filter((_,i)=>i!==1), // session missing
    parts.filter((_,i)=>i!==2), // status missing
    [...parts,integer(42,12)], // duplicates
    [...parts,tlv(26,Buffer.from([1,2,3,4]))], // vendor-specific (unsupported)
    [...parts,tlv(1,Buffer.from('user@example.invalid'))], // customer identifier
    [...parts,tlv(42,Buffer.from([0,0,1]))], // malformed 32-bit integer
    [...parts,tlv(32,Buffer.from([0xff,0xff]))], // untrusted string bytes
    [...parts,integer(40,6)], // unsupported type (duplicate)
    parts.map((p,i)=>i===2?integer(40,6):p), // unsupported accounting kind
    parts.map((p,i)=>i===1?str(44,'..\\not-valid'):p),
  ];
  for(const variant of variants)assert.throws(()=>inspect(build(variant),SECRET));
  const invalidLen=Buffer.from(parts[0]);
  invalidLen[1]=1;
  assert.throws(()=>inspect(build([invalidLen,...parts.slice(1)]),SECRET));
  const exceeds=Buffer.from(parts[1]);
  exceeds[1]=254;
  assert.throws(()=>inspect(build([parts[0],exceeds,...parts.slice(2)]),SECRET));
});
test('Accounting Start requires zero counters and source event replay is not resolved offline',()=>{
  const parts=[str(32,'lab-nas-0001'),str(44,'lab-session-0002'),integer(40,1)];
  const start=inspect(build(parts),SECRET);
  assert.equal(start.accounting.status,'start');
  assert.equal(start.accounting.totalBytes,'0');
  assert.equal(start.replayProtectionVerified,false);
  assert.deepEqual(inspect(build(parts),SECRET),start,
    'Same packet is accepted offline; a future live service must deduplicate and authenticate the NAS.');
  assert.throws(()=>inspect(build([...parts,integer(42,1)]),SECRET));
});

test('authenticated packet with two safe counters but unsafe sum cannot enter JS-number lab accounting',()=>{
  const parts=[
    str(32,'lab-mikrotik-001'),str(44,'lab-session-0001'),integer(40,3),
    integer(42,0xffffffff),integer(52,0x001fffff),
    integer(43,1),integer(53,0),
  ];
  const result=inspect(build(parts),SECRET);
  assert.equal(result.accounting.inputBytes,'9007199254740991');
  assert.equal(result.accounting.outputBytes,'1');
  assert.equal(result.accounting.totalBytes,'9007199254740992');
  assert.equal(result.accounting.fitsPostgresBigint,true);
  assert.equal(result.accounting.labCounterCompatible,false);
  assert.equal(result.productionSafe,false);
});

test('MikroTik-style NAS address, retry delay and event time are untrusted wire hints only',()=>{
  const original=build([...standard(),tlv(4,Buffer.from([192,0,2,25])),
    integer(41,0),integer(55,1780000000)]);
  const retry=build([...standard(),tlv(4,Buffer.from([192,0,2,25])),
    integer(41,17),integer(55,1780000000)],SECRET,38);
  const first=inspect(original,SECRET),second=inspect(retry,SECRET);
  assert.deepEqual(first.untrustedTransportHints,{
    nasIpv4Address:'192.0.2.25',acctDelaySeconds:'0',eventTimestampSeconds:'1780000000',
  });
  assert.equal(second.untrustedTransportHints.acctDelaySeconds,'17');
  assert.equal(second.untrustedTransportHints.eventTimestampSeconds,'1780000000');
  assert.equal(first.accounting.totalBytes,second.accounting.totalBytes);
  assert.notEqual(first.packetSha256,second.packetSha256);
  for(const value of [first,second]){
    assert.equal(value.productionSafe,false);
    assert.equal(value.replayProtectionVerified,false);
    assert.equal(value.nasIdentityVerified,false);
    assert.equal(value.radiusTransportTrusted,false);
    assert.equal(value.accounting.sessionAuthorized,false);
  }
});

test('extra RADIUS lab fields reject malformed, duplicated or unsupported data',()=>{
  const core=standard();
  const invalid=[
    tlv(4,Buffer.from([10,0,0])),
    tlv(4,Buffer.from([10,0,0,1,0])),
    tlv(41,Buffer.from([0,0,1])),
    tlv(55,Buffer.from([0,0,1,2,3])),
  ];
  for(const field of invalid)assert.throws(()=>inspect(build([...core,field]),SECRET));
  for(const type of [4,41,55]){
    const value=type===4?tlv(type,Buffer.from([192,0,2,1])):integer(type,1);
    assert.throws(()=>inspect(build([...core,value,value]),SECRET));
  }
  assert.throws(()=>inspect(build([...core,integer(4,1),str(1,'customer')]),SECRET));
  assert.throws(()=>inspect(Buffer.alloc(4097),SECRET));
});
