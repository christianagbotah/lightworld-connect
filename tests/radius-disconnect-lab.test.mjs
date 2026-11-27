import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineRadiusDisconnectRequest as build,
  inspectOfflineRadiusDisconnectResponse as inspect,
} from '../src/lib/radius-disconnect-lab.ts';

const SECRET=Buffer.from('offline-test-only-radius-secret-2026');
// Independently calculated in Python hashlib + hmac (not using the TS
// implementation) per RFC 5176 2.3 and 3.4.
const REQUEST_HEX='284900683a180df7eac28b120d53ffa562087bf901146c61622d737562736372696265722d3030310406c000024d20106c61622d726f757465722d3030312c126c61622d73657373696f6e2d3030303137066a18a5005012eb688b507ddcf8fc3cc22213542d485e';
const ACK_HEX='29490026efdc12b0874a3e9e9dcfcbf0b12e1e85501292e4f2b1b3b4c77e0b404e8bad1a8333';
const NAK_HEX='2a49002c0e51f86ccd1c997dbc3a7505b42288c05012d4a0be21853493a02e614f75857b60fe6506000001f7';
const fixture=()=>({
  nasIdentifier:'lab-router-001',nasIpv4:'192.0.2.77',
  sessionId:'lab-session-0001',syntheticUserName:'lab-subscriber-001',
  eventTimestamp:1780000000,identifier:73,
});
const packet=(s)=>Buffer.from(s,'hex');

test('RFC 5176 fixed known-answer Disconnect-Request has HMAC and request authenticator',()=>{
  const request=build(fixture(),SECRET);
  assert.equal(request.packet.toString('hex'),REQUEST_HEX);
  assert.equal(request.packet.length,104);
  assert.equal(request.labOnly,true);
  assert.equal(request.trustedNas,false);
  assert.equal(request.actualDisconnectRequested,false);
  assert.equal(request.networkTrafficSent,false);
  assert.equal(request.customerAccessChanged,false);
});

test('offline ACK and NAK response authenticators and message MACs match independent fixed vectors',()=>{
  const request=packet(REQUEST_HEX);
  const ack=inspect(request,packet(ACK_HEX),SECRET);
  assert.equal(ack.outcome,'synthetic_ack');
  assert.equal(ack.errorCause,null);
  assert.equal(ack.labOnly,true);
  assert.equal(ack.actualDisconnectConfirmed,false);
  assert.equal(ack.sourceVerified,false);
  assert.equal(ack.customerAccessChanged,false);
  assert.equal(ack.networkTrafficSent,false);
  assert.equal(ack.legacyMessageAuthenticatorMatched,true);
  assert.equal(ack.legacyResponseAuthenticatorMatched,true);
  const nak=inspect(request,packet(NAK_HEX),SECRET);
  assert.equal(nak.outcome,'synthetic_nak');
  assert.equal(nak.errorCause,503);
  assert.equal(nak.actualDisconnectConfirmed,false);
  assert.notEqual(ack.responseSha256,nak.responseSha256);
});

test('offline response inspector rejects alterations, wrong keys, invalid response codes and IDs',()=>{
  const originalRequest=packet(REQUEST_HEX), ack=packet(ACK_HEX);
  const mutate=(data,offset)=>{const out=Buffer.from(data);out[offset]^=1;return out;};
  const cases=[
    [mutate(originalRequest,20),ack,SECRET],     // request TLV changed
    [mutate(originalRequest,4),ack,SECRET],      // request checksum changed
    [mutate(originalRequest,103),ack,SECRET],    // request Message-Authenticator changed
    [originalRequest,mutate(ack,21),SECRET],    // response MAC changed
    [originalRequest,mutate(ack,4),SECRET],     // response authenticator changed
    [originalRequest,mutate(ack,1),SECRET],     // response ID changed
    [originalRequest,mutate(ack,0),SECRET],     // response code changed
    [originalRequest,Buffer.concat([ack,Buffer.from([0])]),SECRET],
    [originalRequest,ack.subarray(0,-1),SECRET],
    [originalRequest,ack,Buffer.from('completely-different-offline-secret')],
    [originalRequest,Buffer.alloc(19),SECRET],
    [originalRequest,Buffer.alloc(4097),SECRET],
    [originalRequest,ack,Buffer.from('short')],
  ];
  for(const [req,res,key] of cases){
    assert.throws(()=>inspect(req,res,key),undefined,
      'Altering a signed RADIUS lab packet must fail closed.');
  }
});

test('builder refuses non-documentation IP ranges, user data and ambiguous synthetic session IDs',()=>{
  for(const changed of [
    {nasIpv4:'8.8.8.8'}, {nasIpv4:'127.0.0.1'}, {nasIpv4:'10.20.30.40'},
    {nasIpv4:'192.0.2.0'}, {nasIpv4:'192.0.2.255'}, {nasIpv4:'192.0.2.999'},
    {nasIpv4:'192.000.2.3'}, {nasIpv4:'2001:db8::1'},
    {nasIdentifier:'real-mikrotik-01'},
    {sessionId:'real-customer-session'},
    {syntheticUserName:'subscriber@example.com'},
    {syntheticUserName:'lab-person\u202e'},
    {identifier:-1}, {identifier:256}, {identifier:1.5},
    {eventTimestamp:-1}, {eventTimestamp:2**32},{eventTimestamp:1.5},
  ]){
    assert.throws(()=>build({...fixture(),...changed},SECRET),undefined,JSON.stringify(changed));
  }
  assert.throws(()=>build(fixture(),Buffer.alloc(0)));
  for(const address of ['198.51.100.7','203.0.113.9']){
    const result=build({...fixture(),nasIpv4:address},SECRET);
    assert.equal(result.networkTrafficSent,false);
  }
});

test('a synthetic ACK remains nonoperational even if inspected repeatedly',()=>{
  const req=packet(REQUEST_HEX),res=packet(ACK_HEX);
  assert.deepEqual(inspect(req,res,SECRET),inspect(req,res,SECRET));
  assert.equal(inspect(req,res,SECRET).actualDisconnectConfirmed,false);
  assert.equal(inspect(req,res,SECRET).customerAccessChanged,false);
});
