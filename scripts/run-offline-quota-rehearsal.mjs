#!/usr/bin/env node
// Strictly offline, synthetic RADIUS accounting -> quota -> Disconnect rehearsal.
// No network sockets, database, router credentials, account changes or payments.
import { createHash } from 'node:crypto';
import { rehearseOfflineRadiusQuotaDisconnect } from '../src/lib/radius-quota-rehearsal.ts';

const SECRET=Buffer.from('offline-test-only-radius-secret-2026');
function tlv(type,data){return Buffer.concat([Buffer.from([type,data.length+2]),data]);}
function num(type,n){
  const bytes=Buffer.alloc(4);bytes.writeUInt32BE(n);
  return tlv(type,bytes);
}
function str(type,s){return tlv(type,Buffer.from(s,'ascii'));}
function accounting(status,input,output,seconds,identifier){
  const attrs=Buffer.concat([
    str(32,'lab-router-001'),str(44,'lab-session-0001'),
    num(40,status),num(42,input),num(43,output),
    num(46,seconds),num(55,1780000000+seconds),
  ]);
  const header=Buffer.alloc(4);header[0]=4;header[1]=identifier;
  header.writeUInt16BE(attrs.length+20,2);
  const checksum=createHash('md5').update(header).update(Buffer.alloc(16))
    .update(attrs).update(SECRET).digest();
  return Buffer.concat([header,checksum,attrs]);
}
const packetStart=accounting(1,0,0,0,1);
const packetInterim=accounting(3,1000,300,60,2);
const config={
  accountingPackets:[packetStart,packetInterim],
  accountingLabSecret:SECRET,
  quotaBytes:'1200',
  disconnectFixture:{
    nasIdentifier:'lab-router-001',
    nasIpv4:'192.0.2.77',
    sessionId:'lab-session-0001',
    syntheticUserName:'lab-subscriber-001',
    eventTimestamp:1780000000,
    identifier:73,
  },
  disconnectLabSecret:SECRET,
};
const synthetic={
  ack:'29490026efdc12b0874a3e9e9dcfcbf0b12e1e85501292e4f2b1b3b4c77e0b404e8bad1a8333',
  nak:'2a49002c0e51f86ccd1c997dbc3a7505b42288c05012d4a0be21853493a02e614f75857b60fe6506000001f7',
};
const results={
  remaining:rehearseOfflineRadiusQuotaDisconnect({...config,quotaBytes:'2000'}),
  responseMissing:rehearseOfflineRadiusQuotaDisconnect(config),
  simulatedAck:rehearseOfflineRadiusQuotaDisconnect({
    ...config,syntheticResponse:Buffer.from(synthetic.ack,'hex'),
  }),
  simulatedNak:rehearseOfflineRadiusQuotaDisconnect({
    ...config,syntheticResponse:Buffer.from(synthetic.nak,'hex'),
  }),
  alreadyStopped:rehearseOfflineRadiusQuotaDisconnect({
    ...config,accountingPackets:[packetStart,packetInterim,
      accounting(2,1050,330,90,3)],
  }),
};
process.stdout.write(JSON.stringify({
  laboratoryOnly:true,realNasAuthenticated:false,
  anyTrafficSent:false,anyCustomerDisconnected:false,anyBillingChanged:false,
  results,
},null,2)+'\n');
