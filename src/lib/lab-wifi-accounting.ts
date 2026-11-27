import { createHash } from 'node:crypto';
import { getDatabase, withTransaction } from './database';
import { InputError } from './auth-policy';
import { decideLabWifiEvent, type LabWifiAccountingEvent, type LabWifiSnapshot } from './lab-wifi-policy';

type SessionRow = { last_sequence:number; state:'active'|'stopped';
  input_octets:string; output_octets:string;
  quota_bytes:string|null; quota_reached_at:Date|null };
type EventRow = { payload_hash:string; decision:string };

export function labWifiAccountingEnabled(): boolean {
  const origin=process.env.APP_ORIGIN, key=process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY || '';
  if (process.env.NEXT_PUBLIC_DEMO_MODE!=='true' ||
      process.env.WIFI_LAB_ACCOUNTING_ENABLED!=='yes' || key.length < 32 || !origin) return false;
  try {
    const url=new URL(origin);
    return url.protocol==='http:' && ['127.0.0.1','localhost'].includes(url.hostname)
      && url.pathname==='/' && !url.username && !url.password;
  } catch { return false; }
}
export function labWifiRequestIsLoopback(rawUrl:string):boolean {
  if (!labWifiAccountingEnabled()) return false;
  try {
    const configured=new URL(process.env.APP_ORIGIN!);
    const incoming=new URL(rawUrl);
    return incoming.protocol==='http:' && ['127.0.0.1','localhost'].includes(incoming.hostname)
      && incoming.port===configured.port && !incoming.username && !incoming.password;
  } catch { return false; }
}

export async function recordLabWifiAccounting(
  event:LabWifiAccountingEvent, raw:Buffer,
):Promise<{replayed:boolean; decision:string; session:LabWifiSnapshot|null; testOnly:true; networkActivated:false; billed:false}> {
  const hash=createHash('sha256').update(raw).digest('hex');
  return withTransaction(async db=>{
    // Serialize events for a gateway to prevent simultaneous first-start races.
    // This is intentionally conservative for lab-only volumes.
    const gateway=await db.query(
      `SELECT g.id FROM gateways g JOIN sites s ON s.id=g.site_id
       WHERE g.id=$1 AND g.status='proposed' AND s.approval_status='approved' FOR UPDATE OF g`,
      [event.gatewayId],
    );
    if (!gateway.rowCount) throw new InputError('Lab gateway must belong to a reviewed site and remain proposed.',404);
    // A globally unique event ID can arrive concurrently from DIFFERENT gateways.
    // The gateway lock above cannot serialize those requests. Serialize by event ID
    // before checking the inbox, so a conflicting retry returns a deterministic 409
    // instead of leaking a database uniqueness error as an HTTP 503.
    // Hash collisions only serialize unrelated events; uniqueness still comes from
    // the table's UUID constraint, not the advisory-lock hash.
    await db.query('SELECT pg_advisory_xact_lock(77120614, hashtext($1::text))', [event.eventId]);
    const existingEvent=await db.query<EventRow>(
      'SELECT payload_hash,decision FROM lab_wifi_accounting_events WHERE external_event_id=$1',
      [event.eventId],
    );
    if (existingEvent.rows[0]) {
      if (existingEvent.rows[0].payload_hash!==hash) {
        throw new InputError('Lab event ID already belongs to a different payload.',409);
      }
      const current=await db.query<SessionRow>(
        'SELECT last_sequence,state,input_octets,output_octets,quota_bytes,quota_reached_at FROM lab_wifi_accounting_sessions WHERE gateway_id=$1 AND session_key=$2',
        [event.gatewayId,event.sessionKey],
      );
      return {
        replayed:true,decision:existingEvent.rows[0].decision,
        session:current.rows[0]?snapshot(current.rows[0]):null,
        testOnly:true as const,networkActivated:false as const,billed:false as const,
      };
    }
    const current=await db.query<SessionRow>(
      'SELECT last_sequence,state,input_octets,output_octets,quota_bytes,quota_reached_at FROM lab_wifi_accounting_sessions WHERE gateway_id=$1 AND session_key=$2 FOR UPDATE',
      [event.gatewayId,event.sessionKey],
    );
    const state=current.rows[0]?snapshot(current.rows[0]):null;
    const decision=decideLabWifiEvent(state,event);
    await db.query(
      `INSERT INTO lab_wifi_accounting_events
       (external_event_id,gateway_id,session_key,sequence,kind,input_octets,output_octets,payload_hash,decision,quota_bytes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [event.eventId,event.gatewayId,event.sessionKey,event.sequence,event.kind,
        event.inputOctets,event.outputOctets,hash,decision,event.quotaBytes ?? null],
    );
    if (decision==='applied') {
      if (!state) {
        await db.query(
          `INSERT INTO lab_wifi_accounting_sessions
           (gateway_id,session_key,last_sequence,state,input_octets,output_octets,quota_bytes)
           VALUES ($1,$2,$3,'active',0,0,$4)`,
          [event.gatewayId,event.sessionKey,event.sequence,event.quotaBytes ?? null],
        );
      } else {
        await db.query(
          `UPDATE lab_wifi_accounting_sessions
           SET last_sequence=$1,input_octets=$2,output_octets=$3,
           state=$4,stopped_at=CASE WHEN $4='stopped' THEN now() ELSE NULL END,
           quota_reached_at=CASE WHEN quota_bytes IS NOT NULL AND
             ($2::bigint + $3::bigint >= quota_bytes)
             THEN COALESCE(quota_reached_at,now()) ELSE quota_reached_at END,
           updated_at=now()
           WHERE gateway_id=$5 AND session_key=$6`,
          [event.sequence,event.inputOctets,event.outputOctets,
            event.kind==='stop'?'stopped':'active',event.gatewayId,event.sessionKey],
        );
      }
    }
    const result=await db.query<SessionRow>(
      'SELECT last_sequence,state,input_octets,output_octets,quota_bytes,quota_reached_at FROM lab_wifi_accounting_sessions WHERE gateway_id=$1 AND session_key=$2',
      [event.gatewayId,event.sessionKey],
    );
    return {replayed:false,decision,session:result.rows[0]?snapshot(result.rows[0]):null,
      testOnly:true as const,networkActivated:false as const,billed:false as const};
  });
}
function snapshot(row:SessionRow):LabWifiSnapshot {
  const total=BigInt(row.input_octets)+BigInt(row.output_octets);
  const quota=row.quota_bytes===null?null:BigInt(row.quota_bytes);
  return {
    sequence:row.last_sequence,state:row.state,
    inputOctets:Number(row.input_octets),outputOctets:Number(row.output_octets),
    quotaBytes:quota===null?null:Number(quota),
    quotaReached:row.quota_reached_at!==null,
    totalOctets:total.toString(),
    remainingOctets:quota===null?null:(total>=quota?'0':(quota-total).toString()),
  };
}
