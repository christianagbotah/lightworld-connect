import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';

test('signed internal Wi-Fi lab accounting is durable, monotonic and non-commercial', {
  skip:!process.env.SMOKE_BASE_URL || !process.env.TEST_DATABASE_URL
    || !process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY,
  timeout:60000,
},async()=>{
  const base=new URL(process.env.SMOKE_BASE_URL), dbUrl=new URL(process.env.TEST_DATABASE_URL);
  if(base.protocol!=='http:' || !['127.0.0.1','localhost'].includes(base.hostname)
    || !['127.0.0.1','localhost'].includes(dbUrl.hostname)
    || dbUrl.pathname!=='/lightworld_connect_ci'){
    throw new Error('Wi-Fi accounting smoke requires isolated CI and loopback application.');
  }
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
  const org=randomUUID(),site=randomUUID(),gateway=randomUUID();
  const endpoint=new URL('/api/internal/lab/wifi-accounting',base);
  async function post(event,{corrupt=false,old=false,rawOverride}={}){
    const raw=rawOverride??JSON.stringify(event);
    const stamp=String(Math.floor(Date.now()/1000)-(old?901:0));
    const sig=createHmac('sha256',process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY)
      .update(stamp).update('.').update(raw).digest('hex');
    const response=await fetch(endpoint,{method:'POST',headers:{
      'content-type':'application/json','x-lwc-lab-timestamp':stamp,
      'x-lwc-lab-signature':corrupt?'0'.repeat(64):sig,
    },body:raw});
    return {status:response.status,data:await response.json()};
  }
  const key='PilotLabSession-'+randomUUID().slice(0,8);
  const event=(sequence,kind,inputOctets,outputOctets)=>({
    eventId:randomUUID(),gatewayId:gateway,sessionKey:key,sequence,kind,inputOctets,outputOctets,
  });
  try{
    await pool.query("INSERT INTO organizations(id,name,kind,status) VALUES ($1,$2,'partner','pending')",
      [org,'Lab WiFi '+randomUUID()]);
    await pool.query(`INSERT INTO sites(id,partner_organization_id,name,address_text,region,approval_status)
      VALUES ($1,$2,'Lab Reviewed Pilot','Accra synthetic lab address','Greater Accra','approved')`,[site,org]);
    await pool.query(`INSERT INTO gateways(id,site_id,radius_nas_id,status)
      VALUES ($1,$2,$3,'proposed')`,[gateway,site,'lab-nas-'+randomUUID()]);

    const start=event(1,'start',0,0);
    assert.equal((await post(start,{corrupt:true})).status,401);
    assert.equal((await post(start,{old:true})).status,401);
    const beforeStart=event(2,'interim',10,20);
    const premature=await post(beforeStart);
    assert.equal(premature.status,200);
    assert.equal(premature.data.decision,'invalid_transition');
    assert.equal(premature.data.session,null);

    const first=await post(start);
    assert.equal(first.status,200,JSON.stringify(first.data));
    assert.equal(first.data.decision,'applied');
    assert.equal(first.data.session.state,'active');
    assert.equal(first.data.session.sequence,1);
    assert.equal(first.data.testOnly,true);
    assert.equal(first.data.billed,false);
    assert.equal(first.data.networkActivated,false);
    const replay=await post(start);
    assert.equal(replay.status,200);
    assert.equal(replay.data.replayed,true);
    assert.equal((await post({...start,inputOctets:9})).status,409);

    // Concurrent duplicates must be safe, and a globally reused event ID
    // must be rejected even when a second gateway owns the incoming record.
    const secondGateway=randomUUID();
    await pool.query(`INSERT INTO gateways(id,site_id,radius_nas_id,status)
      VALUES ($1,$2,$3,'proposed')`,[secondGateway,site,'lab-nas-'+randomUUID()]);
    const parallel=event(1,'start',0,0);
    const concurrent=await Promise.all(Array.from({length:6},()=>post(parallel)));
    assert.equal(concurrent.every(x=>x.status===200),true,JSON.stringify(concurrent));
    assert.equal(concurrent.filter(x=>!x.data.replayed).length,1);
    assert.equal(concurrent.filter(x=>x.data.replayed).length,5);
    const foreign=await post({...parallel,gatewayId:secondGateway});
    assert.equal(foreign.status,409,JSON.stringify(foreign));
    const foreignSession=await pool.query(
      'SELECT count(*)::int AS count FROM lab_wifi_accounting_sessions WHERE gateway_id=$1',
      [secondGateway]);
    assert.equal(foreignSession.rows[0].count,0);

    // A second proposed gateway runs a capped synthetic session, entirely
    // separate from commercial entitlements and the uncapped first session.
    const quotaStart={...event(1,'start',0,0),gatewayId:secondGateway,
      sessionKey:'quota-'+randomUUID().slice(0,10),quotaBytes:3000};
    const quotaEvent=(sequence,kind,inputOctets,outputOctets)=>({
      ...quotaStart,eventId:randomUUID(),sequence,kind,inputOctets,outputOctets,
      quotaBytes:undefined,
    });
    const quotaStarted=await post(quotaStart);
    assert.equal(quotaStarted.status,200,JSON.stringify(quotaStarted));
    assert.equal(quotaStarted.data.session.quotaBytes,3000);
    assert.equal(quotaStarted.data.session.totalOctets,'0');
    assert.equal(quotaStarted.data.session.remainingOctets,'3000');
    assert.equal(quotaStarted.data.session.quotaReached,false);
    const quotaReplay=await post(quotaStart);
    assert.equal(quotaReplay.data.replayed,true);
    assert.equal(quotaReplay.data.session.quotaBytes,3000);
    const invalidQuotaOnInterim=await post({
      ...quotaEvent(2,'interim',1000,1000),quotaBytes:4000,
    });
    assert.equal(invalidQuotaOnInterim.status,400);
    const partialQuota=await post(quotaEvent(2,'interim',1000,1000));
    assert.equal(partialQuota.data.session.totalOctets,'2000');
    assert.equal(partialQuota.data.session.remainingOctets,'1000');
    assert.equal(partialQuota.data.session.quotaReached,false);
    const reachQuota=await post(quotaEvent(3,'interim',1400,1600));
    assert.equal(reachQuota.data.decision,'applied');
    assert.equal(reachQuota.data.session.totalOctets,'3000');
    assert.equal(reachQuota.data.session.remainingOctets,'0');
    assert.equal(reachQuota.data.session.quotaReached,true);
    const staleQuota=await post(quotaEvent(2,'interim',900,900));
    assert.equal(staleQuota.data.decision,'ignored_old');
    assert.equal(staleQuota.data.session.quotaBytes,3000);
    assert.equal(staleQuota.data.session.quotaReached,true);
    const cappedStop=await post(quotaEvent(4,'stop',1800,2000));
    assert.equal(cappedStop.data.session.state,'stopped');
    assert.equal(cappedStop.data.session.totalOctets,'3800');
    assert.equal(cappedStop.data.session.quotaReached,true);
    const capPersisted=await pool.query(
      'SELECT quota_bytes,quota_reached_at FROM lab_wifi_accounting_sessions WHERE gateway_id=$1',
      [secondGateway],
    );
    assert.equal(capPersisted.rows[0].quota_bytes,'3000');
    assert.ok(capPersisted.rows[0].quota_reached_at);

    // The sum can exceed JS safe integers even though each counter does not.
    // Quota math and response totals must remain exact decimal strings.
    const maxSafe=Number.MAX_SAFE_INTEGER;
    const hugeStart={...quotaStart,eventId:randomUUID(),
      sessionKey:'large-'+randomUUID().slice(0,10),quotaBytes:maxSafe};
    assert.equal((await post(hugeStart)).status,200);
    const hugeUsage=await post({...hugeStart,eventId:randomUUID(),
      kind:'interim',sequence:2,quotaBytes:undefined,
      inputOctets:maxSafe-2,outputOctets:100});
    assert.equal(hugeUsage.status,200,JSON.stringify(hugeUsage.data));
    assert.equal(hugeUsage.data.session.totalOctets,
      (BigInt(maxSafe-2)+100n).toString());
    assert.equal(hugeUsage.data.session.remainingOctets,'0');
    assert.equal(hugeUsage.data.session.quotaReached,true);

    const interim=event(2,'interim',1000,2000);
    const progress=await post(interim);
    assert.equal(progress.status,200);
    assert.equal(progress.data.session.inputOctets,1000);
    assert.equal(progress.data.session.outputOctets,2000);

    const late=await post(event(1,'interim',10,20));
    assert.equal(late.data.decision,'ignored_old');
    assert.equal(late.data.session.sequence,2);
    const regression=await post(event(3,'interim',999,2200));
    assert.equal(regression.data.decision,'rejected_counter');
    assert.equal(regression.data.session.inputOctets,1000);
    const duplicateStart=await post(event(3,'start',1000,2000));
    assert.equal(duplicateStart.data.decision,'invalid_transition');

    const stop=await post(event(4,'stop',1400,2500));
    assert.equal(stop.data.decision,'applied');
    assert.equal(stop.data.session.state,'stopped');
    assert.equal(stop.data.session.outputOctets,2500);
    const extra=await post(event(5,'interim',2000,3000));
    assert.equal(extra.data.decision,'ignored_final');
    assert.equal(extra.data.session.inputOctets,1400);

    const history=await pool.query(
      'SELECT state,last_sequence,input_octets,output_octets FROM lab_wifi_accounting_sessions WHERE gateway_id=$1',
      [gateway]);
    assert.equal(history.rowCount,1);
    assert.equal(history.rows[0].state,'stopped');
    assert.equal(history.rows[0].last_sequence,4);
    assert.equal(Number(history.rows[0].output_octets),2500);
    const eventCount=await pool.query(
      'SELECT count(*)::int AS count FROM lab_wifi_accounting_events WHERE gateway_id=$1',[gateway]);
    assert.equal(eventCount.rows[0].count,9);
    const commercial=await pool.query(
      'SELECT (SELECT count(*)::int FROM wifi_sessions WHERE gateway_id=$1) AS sessions,'+
      ' (SELECT count(*)::int FROM entitlements) AS entitlements,'+
      ' (SELECT count(*)::int FROM payment_events) AS payments',
      [gateway]);
    assert.equal(commercial.rows[0].sessions,0);
    assert.equal(commercial.rows[0].entitlements,0);
    assert.equal(commercial.rows[0].payments,0);

    await pool.query("UPDATE sites SET approval_status='suspended' WHERE id=$1",[site]);
    const suspended=await post(event(6,'interim',2500,3000));
    assert.equal(suspended.status,404);
  }finally{
    await pool.end();
  }
});
