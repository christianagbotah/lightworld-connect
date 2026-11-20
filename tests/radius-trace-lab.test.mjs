import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectOfflineRadiusAccountingTrace as trace } from "../src/lib/radius-trace-lab.ts";

const SECRET=Buffer.from("offline-test-only-radius-secret-2026");
function tlv(type,content){return Buffer.concat([Buffer.from([type,content.length+2]),content]);}
function num(type,value){const out=Buffer.alloc(4);out.writeUInt32BE(value);return tlv(type,out);}
function str(type,value){return tlv(type,Buffer.from(value,"ascii"));}
function request(status,input,output,secs,delay=0,identifier=1,extra=[]){
  const attrs=Buffer.concat([
    str(32,"lab-nas-a"),str(44,"lab-session-a"),
    num(40,status),num(42,input),num(43,output),num(46,secs),
    num(41,delay),num(55,1780000000+secs),
    ...extra,
  ]);
  const header=Buffer.alloc(4);header[0]=4;header[1]=identifier;
  header.writeUInt16BE(attrs.length+20,2);
  const authenticator=createHash("md5").update(header)
    .update(Buffer.alloc(16)).update(attrs).update(SECRET).digest();
  return Buffer.concat([header,authenticator,attrs]);
}

test("offline trace spots retransmits with changed delay and identifier, never granting trust",()=>{
  const packets=[
    request(1,0,0,0,0,10),request(3,500,100,30,0,11),
    request(3,500,100,30,15,12),request(3,900,130,60,0,13),
    request(2,1200,200,90,0,14),
  ];
  const result=trace(packets,SECRET);
  assert.equal(result.inspected,5);
  assert.equal(result.possibleRetransmissions,1);
  assert.equal(result.anomalousRecords,0);
  assert.deepEqual(result.records.map(r=>r.classification),[
    "observed","observed","possible_retransmission","observed","observed",
  ]);
  for(const key of ["productionSafe","nasIdentityVerified","replayProtectionVerified",
    "sessionAuthorized","networkActivated","billed"]){
    assert.equal(result[key],false);
  }
  assert.equal(result.offlineFixtureOnly,true);
  assert.equal(result.records[4].totalBytes,"1400");
  assert.notEqual(result.records[1].packetSha256,result.records[2].packetSha256);
});

test("capture anomalies are advisory and never poison last accepted comparison baseline",()=>{
  const packets=[
    request(3,10,10,10),              // observed without START
    request(3,20,20,20),              // increasing
    request(3,15,25,15),              // regressing input and duration
    request(3,25,30,30),              // back to valid baseline
    request(2,40,50,40),              // stopped
    request(3,41,51,50),              // post-stop
    request(2,40,50,40,12,18),       // possible retry of same STOP
  ];
  const result=trace(packets,SECRET);
  assert.equal(result.anomalousRecords,3);
  assert.equal(result.possibleRetransmissions,1);
  assert.deepEqual(result.records[0].issues,["missing_start"]);
  assert.deepEqual(result.records[2].issues,[
    "input_counter_regressed","duration_regressed","event_timestamp_regressed",
  ]);
  assert.deepEqual(result.records[3].issues,[]);
  assert.deepEqual(result.records[5].issues,["after_stop"]);
  assert.equal(result.records[6].classification,"possible_retransmission");
});

test("a new START before STOP is noted; invalid packets and traces fail closed",()=>{
  const packets=[request(1,0,0,0),request(1,0,0,1,0,6)];
  const result=trace(packets,SECRET);
  assert.deepEqual(result.records[1].issues,["repeated_start"]);
  assert.equal(result.anomalousRecords,1);
  const tampered=Buffer.from(packets[0]);tampered[30]^=1;
  assert.throws(()=>trace([tampered],SECRET));
  assert.throws(()=>trace([],SECRET));
  assert.throws(()=>trace(new Array(201).fill(packets[0]),SECRET));
  assert.throws(()=>trace([packets[0]],Buffer.from("wrong-secret-for-lab-2026")));
});
