import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import pg from 'pg';

test('signed loopback RADIUS accounting preview normalizes gigawords without billing or gateway writes',{
  skip:!process.env.SMOKE_BASE_URL || !process.env.TEST_DATABASE_URL
    || !process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY,
  timeout:30000,
},async()=>{
  const url=new URL(process.env.SMOKE_BASE_URL);
  const dbUrl=new URL(process.env.TEST_DATABASE_URL);
  if(url.protocol!=='http:' || !['127.0.0.1','localhost'].includes(url.hostname)
    || !['127.0.0.1','localhost'].includes(dbUrl.hostname)
    || dbUrl.pathname!=='/lightworld_connect_ci') {
    throw new Error('RADIUS preview smoke tests require the disposable loopback CI database.');
  }
  const endpoint=new URL('/api/internal/lab/radius-preview',url);
  const sessionId='radius-preview-'+randomUUID().slice(0,12);
  const fixture={
    'NAS-Identifier':'test-nas-001',
    'Acct-Session-Id':sessionId,
    'Acct-Status-Type':'Interim-Update',
    'Acct-Input-Octets':4294967295,
    'Acct-Input-Gigawords':1,
    'Acct-Output-Octets':65,
    'Acct-Output-Gigawords':2,
    'Acct-Session-Time':3600,
  };
  async function post(payload,opts={}){
    const body=opts.raw??JSON.stringify(payload);
    const timestamp=String(Math.floor(Date.now()/1000)-(opts.stale?600:0));
    const sig=createHmac('sha256',process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY)
      .update(timestamp).update('.').update(body).digest('hex');
    const headers={
      'Content-Type':'application/json',
      'x-lwc-lab-timestamp':timestamp,
      'x-lwc-lab-signature':opts.wrongSignature?'0'.repeat(64):sig,
    };
    if(opts.unsigned)delete headers['x-lwc-lab-signature'];
    const response=await fetch(endpoint,{
      method:'POST',headers,body,
    });
    return {status:response.status,data:await response.json(),
      cacheControl:response.headers.get('cache-control')};
  }
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
  try{
    assert.equal((await post(fixture,{unsigned:true})).status,401);
    assert.equal((await post(fixture,{wrongSignature:true})).status,401);
    assert.equal((await post(fixture,{stale:true})).status,401);
    const good=await post(fixture);
    assert.equal(good.status,200,JSON.stringify(good.data));
    assert.equal(good.cacheControl,'no-store');
    assert.equal(good.data.status,'interim');
    assert.equal(good.data.inputBytes,'8589934591');
    assert.equal(good.data.outputBytes,'8589934657');
    assert.equal(good.data.totalBytes,'17179869248');
    assert.equal(good.data.authenticatedNas,false);
    assert.equal(good.data.sessionAuthorized,false);
    assert.equal(good.data.gatewayPaired,false);
    assert.equal(good.data.billed,false);
    assert.equal(good.data.previewOnly,true);
    assert.equal((await post(fixture,{raw:'[1,2,3]'})).status,400);
    assert.equal((await post(fixture,{raw:'{invalid json'})).status,400);
    assert.equal((await post({...fixture,'Acct-Input-Gigawords':4294967296})).status,400);
    assert.equal((await post({...fixture,'NAS-Identifier':'\u202eevil-nas'})).status,400);
    assert.equal((await post(fixture,{raw:' '.repeat(8193)})).status,413);
    const history=await pool.query(
      'SELECT count(*)::int AS count FROM lab_wifi_accounting_sessions WHERE session_key=$1',
      [sessionId],
    );
    assert.equal(history.rows[0].count,0,'Preview must not create any accounting session.');
    const payments=await pool.query(
      'SELECT count(*)::int AS count FROM payment_events',
    );
    assert.equal(payments.rows[0].count,0,'No provider payment may be created by preview.');
  }finally{await pool.end();}
});
