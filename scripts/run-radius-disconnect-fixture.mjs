#!/usr/bin/env node
// Demonstrate RFC 5176 offline synthetic Disconnect ACK/NAK validation.
// This script NEVER opens a socket, contacts a router, changes customer
// entitlements, or uses a non-test RADIUS secret or non-documentation IP.
import {
  buildOfflineRadiusDisconnectRequest,
  inspectOfflineRadiusDisconnectResponse,
} from '../src/lib/radius-disconnect-lab.ts';

const syntheticSecret=Buffer.from('offline-test-only-radius-secret-2026');
const input={
  nasIdentifier:'lab-router-001',nasIpv4:'192.0.2.77',
  sessionId:'lab-session-0001',syntheticUserName:'lab-subscriber-001',
  eventTimestamp:1780000000,identifier:73,
};
const request=buildOfflineRadiusDisconnectRequest(input,syntheticSecret);
const fixtures={
  ACK:'29490026efdc12b0874a3e9e9dcfcbf0b12e1e85501292e4f2b1b3b4c77e0b404e8bad1a8333',
  NAK:'2a49002c0e51f86ccd1c997dbc3a7505b42288c05012d4a0be21853493a02e614f75857b60fe6506000001f7',
};
const reports=Object.fromEntries(Object.entries(fixtures).map(([name,hex])=>[
  name,inspectOfflineRadiusDisconnectResponse(request.packet,
    Buffer.from(hex,'hex'),syntheticSecret),
]));
process.stdout.write(JSON.stringify({
  testOnly:true,realEquipmentConnected:false,
  anyNetworkTrafficSent:false,actualCustomerDisconnected:false,
  requestSha256:request.packetSha256,
  ack:reports.ACK,nak:reports.NAK,
},null,2)+'\n');
