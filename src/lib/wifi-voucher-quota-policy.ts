// Isolated fixture model, never an entitlement or RADIUS authorization decision.
// Inputs must come from trusted synthetic fixture records, not client claims.
export type QuotaSession={id:string;nasId:string;state:'active'|'stopped';sequence:number;inputBytes:string;outputBytes:string;observedAtMs:number};
export type QuotaSnapshot={receiptId:string;organizationId:string;issuedAtMs:number;expiresAtMs:number;allowanceMiB:number; sessions:readonly QuotaSession[]};
export type QuotaEvent={receiptId:string;organizationId:string;sessionId:string;nasId:string;sequence:number;kind:'start'|'interim'|'stop';inputBytes:string;outputBytes:string;observedAtMs:number};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const clock=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
const seq=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
const max=0x7fffffffffffffffn;
function bytes(v:unknown):bigint{if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(v)||BigInt(v)>max)throw new Error('Invalid fixture byte counter.');return BigInt(v);}
const flags={developmentOnly:true,quotaIsRehearsal:true,networkActivated:false,quotaEnforced:false,disconnectSent:false,billed:false} as const;
export function summarizeFixtureQuota(s:QuotaSnapshot,nowMs:number){
 if(!s||!uuid(s.receiptId)||!uuid(s.organizationId)||!clock(nowMs)||!clock(s.issuedAtMs)||!clock(s.expiresAtMs)||s.expiresAtMs<=s.issuedAtMs||nowMs<s.issuedAtMs||!Number.isSafeInteger(s.allowanceMiB)||s.allowanceMiB<1||s.allowanceMiB>1048576||!Array.isArray(s.sessions)||s.sessions.length>1000)throw new Error('Invalid fixture quota snapshot.');
 let used=0n;const ids=new Set<string>();const active:string[]=[];
 for(const a of s.sessions){
  if(!a||!uuid(a.id)||!uuid(a.nasId)||ids.has(a.id)||!['active','stopped'].includes(a.state)||!seq(a.sequence)||!clock(a.observedAtMs)||a.observedAtMs<s.issuedAtMs||a.observedAtMs>nowMs)throw new Error('Invalid fixture session.');
  ids.add(a.id);const input=bytes(a.inputBytes),output=bytes(a.outputBytes);
  if(a.sequence===0&&(a.state!=='active'||input!==0n||output!==0n))throw new Error('Invalid fixture start.');
  used+=input+output;if(a.state==='active')active.push(a.id);
 }
 const quota=BigInt(s.allowanceMiB)*1048576n;
 const expired=nowMs>=s.expiresAtMs;const exhausted=used>=quota;
 return {...flags,quotaBytes:quota.toString(),usedBytes:used.toString(),remainingBytes:(used>=quota?0n:quota-used).toString(),overageBytes:(used>quota?used-quota:0n).toString(),expired,exhausted,eligibleForFixtureStart:!expired&&!exhausted,reviewDisconnectSessionIds:expired||exhausted?active:[]};
}
export function rehearseFixtureQuotaEvent(s:QuotaSnapshot,e:QuotaEvent,nowMs:number){
 const before=summarizeFixtureQuota(s,nowMs);
 if(!e||![e.receiptId,e.organizationId,e.sessionId,e.nasId].every(uuid)||!seq(e.sequence)||!clock(e.observedAtMs)||e.observedAtMs<s.issuedAtMs||e.observedAtMs>nowMs||!['start','interim','stop'].includes(e.kind))throw new Error('Invalid fixture accounting event.');
 const input=bytes(e.inputBytes),output=bytes(e.outputBytes);
 const unchanged=(outcome:'denied_fixture'|'duplicate_fixture'|'review_fixture')=>({...before,outcome,next:s});
 if(e.receiptId!==s.receiptId||e.organizationId!==s.organizationId)return unchanged('denied_fixture');
 const old=s.sessions.find(a=>a.id===e.sessionId);
 if(old&&old.nasId!==e.nasId)return unchanged('review_fixture');
 if(old&&old.sequence===e.sequence){
  const same=old.inputBytes===e.inputBytes&&old.outputBytes===e.outputBytes&&old.observedAtMs===e.observedAtMs&&(old.state==='stopped'?e.kind==='stop':old.sequence===0?e.kind==='start':e.kind==='interim');
  return unchanged(same?'duplicate_fixture':'review_fixture');
 }
 let session:QuotaSession;
 if(!old){
  if(e.kind!=='start'||e.sequence!==0||input!==0n||output!==0n)return unchanged('review_fixture');
  if(!before.eligibleForFixtureStart||s.sessions.length>=1000)return unchanged('denied_fixture');
  session={id:e.sessionId,nasId:e.nasId,state:'active',sequence:0,inputBytes:'0',outputBytes:'0',observedAtMs:e.observedAtMs};
 }else{
  if(old.state==='stopped'||e.kind==='start'||e.sequence<=old.sequence||e.observedAtMs<old.observedAtMs||input<bytes(old.inputBytes)||output<bytes(old.outputBytes))return unchanged('review_fixture');
  session={id:old.id,nasId:old.nasId,state:e.kind==='stop'?'stopped':'active',sequence:e.sequence,inputBytes:e.inputBytes,outputBytes:e.outputBytes,observedAtMs:e.observedAtMs};
 }
 const next:QuotaSnapshot={...s,sessions:old?s.sessions.map(a=>a.id===old.id?session:a):[...s.sessions,session]};
 return {...summarizeFixtureQuota(next,nowMs),outcome:'applied_fixture' as const,next};
}
