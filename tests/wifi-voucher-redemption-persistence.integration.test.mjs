import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID,randomBytes} from 'node:crypto';

test('fixture redemption is single-use, tenant-scoped, server-clock enforced and never activates access',{skip:!process.env.TEST_DATABASE_URL,timeout:30000},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci')throw new Error('Disposable CI database required');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
 const db=await pool.connect();
 const slug=randomUUID().replaceAll('-','').slice(0,16),role='lwc_redeem_ci_'+slug;
 const operator=randomUUID(),viewer=randomUUID(),org=randomUUID(),other=randomUUID(),site=randomUUID(),nas=randomUUID(),customer=randomUUID();
 const token=randomBytes(32).toString('hex'),viewerToken=randomBytes(32).toString('hex');
 const sql='SELECT * FROM public.lwc_rehearse_fixture_redemption($1,$2,$3,$4,$5,$6,$7,$8)';
 const args=(fixture,request=randomUUID())=>[token,org,fixture,site,nas,customer,request,0];
 const denied=async a=>{const r=(await db.query(sql,a)).rows[0];assert.equal(r.outcome,'not_eligible');assert.equal(r.receipt_id,null);assert.equal(r.network_activated,false);};
 async function reject(q,p,code){
  await db.query('SAVEPOINT expected_fixture_failure');
  await assert.rejects(db.query(q,p),e=>e.code===code);
  await db.query('ROLLBACK TO SAVEPOINT expected_fixture_failure');
  await db.query('RELEASE SAVEPOINT expected_fixture_failure');
 }
 async function seed(issued,expires,flags=[true,true,true,true],tenant=org){
  const id=randomUUID();
  await db.query("INSERT INTO wifi_voucher_redemption_fixtures(id,organization_id,fixture_site_id,fixture_nas_id,allowance_mib,issued_at,expires_at,simulated_payment_verified,simulated_site_approved,simulated_nas_approved,simulated_agent_registered) VALUES($1,$2,$3,$4,1024,clock_timestamp()+$5::interval,clock_timestamp()+$6::interval,$7,$8,$9,$10)",[id,tenant,site,nas,issued,expires,...flags]);
  return id;
 }
 try{
  await db.query('BEGIN');
  for(const [i,id,t] of [[0,operator,token],[1,viewer,viewerToken]]){
   await db.query('INSERT INTO customers(id,email,display_name,email_verified_at) VALUES($1,$2,$3,now())',[id,'redeem-'+slug+'-'+i+'@example.invalid','Redemption fixture '+i]);
   await db.query("INSERT INTO customer_mfa(customer_id,secret_encrypted,enabled_at) VALUES($1,'fixture-only',now())",[id]);
   await db.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at,mfa_verified_at) VALUES($1,$2,now()+interval '1 day',now())",[t,id]);
  }
  await db.query("INSERT INTO organizations(id,name,kind,status) VALUES($1,$2,'partner','pending'),($3,$4,'partner','pending')",[org,'Redemption '+slug,other,'Other '+slug]);
  await db.query("INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES($1,$2,'partner_admin'),($1,$3,'partner_viewer')",[org,operator,viewer]);
  const valid=await seed('-1 minute','1 hour'),second=await seed('-1 minute','1 hour');
  const expired=await seed('-2 minutes','-1 minute'),future=await seed('1 minute','2 minutes');
  const wrongTenant=await seed('-1 minute','1 hour',[true,true,true,true],other);
  const revoked=await seed('-1 minute','1 hour');
  await db.query('INSERT INTO wifi_voucher_fixture_revocations(organization_id,fixture_id) VALUES($1,$2)',[org,revoked]);
  const blocked=[];
  for(let i=0;i<4;i++){const flags=[true,true,true,true];flags[i]=false;blocked.push(await seed('-1 minute','1 hour',flags));}
  await db.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
  await db.query('SET LOCAL ROLE '+role);
  await reject(sql,args(valid),'42501');
  await db.query('RESET ROLE');
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_rehearse_fixture_redemption(text,uuid,uuid,uuid,uuid,uuid,uuid,integer) TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  for(const table of ['wifi_voucher_redemption_fixtures','wifi_voucher_fixture_receipts','wifi_voucher_fixture_revocations'])await reject('SELECT * FROM '+table,[],'42501');
  await reject(sql,[viewerToken,...args(valid).slice(1)],'42501');
  await reject(sql,['0'.repeat(64),...args(valid).slice(1)],'28000');
  await reject(sql,[...args(valid).slice(0,7),1],'22023');
  for(const id of [expired,future,wrongTenant,revoked,...blocked,randomUUID()])await denied(args(id));
  const input=args(valid);
  await denied([...input.slice(0,3),randomUUID(),...input.slice(4)]);
  await denied([...input.slice(0,4),randomUUID(),...input.slice(5)]);
  const first=(await db.query(sql,input)).rows[0];
  assert.equal(first.outcome,'eligible_fixture');assert.equal(first.replayed,false);assert.ok(first.receipt_id);
  assert.equal(first.development_only,true);
  for(const field of ['payment_verified','entitlement_created','network_activated'])assert.equal(first[field],false);
  const replay=(await db.query(sql,input)).rows[0];
  assert.deepEqual(replay,{...first,outcome:'replayed_fixture',replayed:true});
  await denied(args(valid));
  await denied([...input.slice(0,5),randomUUID(),...input.slice(6)]);
  await denied(args(second,input[6]));
  await db.query('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM wifi_voucher_fixture_receipts WHERE organization_id=$1',[org])).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='console.voucher.fixture.redemption'",[valid])).rows[0].n,1);
  await reject('UPDATE wifi_voucher_redemption_fixtures SET expires_at=now() WHERE id=$1',[valid],'23514');
  await reject('DELETE FROM wifi_voucher_fixture_receipts WHERE fixture_id=$1',[valid],'23514');

  const usage='SELECT * FROM public.lwc_record_fixture_usage($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)';
  const quota='SELECT * FROM public.lwc_get_fixture_quota($1,$2,$3)';
  const receipt=first.receipt_id,sessionA=randomUUID(),sessionB=randomUUID(),sessionC=randomUUID();
  const event=(session,sequence,kind,input='0',output='0',request=randomUUID())=>[token,org,receipt,session,nas,request,sequence,kind,input,output];
  const startA=event(sessionA,0,'start');
  await db.query('SET LOCAL ROLE '+role);
  await reject(usage,startA,'42501');
  await reject(quota,[token,org,receipt],'42501');
  await db.query('RESET ROLE');
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_fixture_usage(text,uuid,uuid,uuid,uuid,uuid,integer,text,bigint,bigint),public.lwc_get_fixture_quota(text,uuid,uuid) TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  for(const table of ['wifi_voucher_fixture_usage_sessions','wifi_voucher_fixture_usage_events'])await reject('SELECT * FROM '+table,[],'42501');
  await reject('SELECT * FROM public.lwc_fixture_usage_totals($1,$2)',[org,receipt],'42501');
  await reject(usage,[viewerToken,...startA.slice(1)],'42501');
  await reject(usage,[...startA.slice(0,4),randomUUID(),...startA.slice(5)],'42501');
  await reject(quota,[token,other,receipt],'42501');
  assert.equal((await db.query(usage,startA)).rows[0].outcome,'applied_fixture');
  assert.equal((await db.query(usage,startA)).rows[0].outcome,'replayed_fixture');
  await reject(usage,[...startA.slice(0,3),randomUUID(),...startA.slice(4)],'23505');
  assert.equal((await db.query(usage,event(sessionA,1,'stop','400000000','100000000'))).rows[0].outcome,'applied_fixture');
  assert.equal((await db.query(usage,event(sessionA,2,'interim','400000001','100000000'))).rows[0].outcome,'review_fixture');
  assert.equal((await db.query(usage,event(sessionB,0,'start'))).rows[0].outcome,'applied_fixture');
  assert.equal((await db.query(usage,event(sessionC,0,'start'))).rows[0].outcome,'applied_fixture');
  const interim=event(sessionB,1,'interim','300000000','273741824');
  assert.equal((await db.query(usage,interim)).rows[0].outcome,'applied_fixture');
  assert.equal((await db.query(usage,interim)).rows[0].outcome,'replayed_fixture');
  assert.equal((await db.query(usage,event(sessionB,2,'interim','299999999','273741824'))).rows[0].outcome,'review_fixture');
  const exhausted=(await db.query(quota,[viewerToken,org,receipt])).rows[0];
  assert.equal(exhausted.quota_bytes,'1073741824');assert.equal(exhausted.used_bytes,'1073741824');assert.equal(exhausted.remaining_bytes,'0');
  assert.equal(exhausted.exhausted,true);assert.deepEqual(exhausted.review_disconnect_session_ids.sort(),[sessionB,sessionC].sort());
  assert.equal((await db.query(usage,event(randomUUID(),0,'start'))).rows[0].outcome,'denied_fixture');
  assert.equal((await db.query(usage,event(sessionB,2,'stop','9223372036854775807','9223372036854775807'))).rows[0].outcome,'applied_fixture');
  const over=(await db.query(quota,[token,org,receipt])).rows[0];
  assert.equal(over.used_bytes,'18446744074209551614');
  assert.equal(over.overage_bytes,'18446744073135809790');
  for(const flag of ['network_activated','quota_enforced','billed'])assert.equal(over[flag],false);
  await db.query('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM wifi_voucher_fixture_usage_events WHERE receipt_id=$1',[receipt])).rows[0].n,6);
  await reject('DELETE FROM wifi_voucher_fixture_usage_events WHERE receipt_id=$1',[receipt],'23514');
  await reject('UPDATE wifi_voucher_fixture_usage_sessions SET fixture_nas_id=$2 WHERE id=$1',[sessionA,randomUUID()],'23514');
  await db.query('INSERT INTO wifi_voucher_fixture_revocations(organization_id,fixture_id) VALUES($1,$2)',[org,valid]);
  await db.query('SET LOCAL ROLE '+role);
  const revokedQuota=(await db.query(quota,[token,org,receipt])).rows[0];
  assert.equal(revokedQuota.revoked,true);
  assert.deepEqual(revokedQuota.review_disconnect_session_ids,[sessionC]);
  assert.equal((await db.query(usage,event(sessionC,1,'stop','1','1'))).rows[0].outcome,'applied_fixture');
  await db.query('RESET ROLE');

  await db.query('SET LOCAL ROLE '+role);
  await denied(input);
  await db.query('RESET ROLE');
  await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[token]);
  await db.query('SET LOCAL ROLE '+role);
  await reject(sql,args(second),'28000');
 }finally{await db.query('ROLLBACK');db.release();await pool.end();}
});

test('competing database connections cannot create two fixture receipts',{skip:!process.env.TEST_DATABASE_URL,timeout:30000},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 if(process.env.CI!=='true'||!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci')
  throw new Error('Disposable GitHub CI database required for committed concurrency fixtures');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:3,connectionTimeoutMillis:5000,statement_timeout:10000});
 const slug=randomUUID().replaceAll('-','').slice(0,16),role='lwc_redeem_race_'+slug;
 const operator=randomUUID(),org=randomUUID(),site=randomUUID(),nas=randomUUID(),customer=randomUUID();
 const token=randomBytes(32).toString('hex'),fixture=randomUUID(),replayFixture=randomUUID();
 const sql='SELECT * FROM public.lwc_rehearse_fixture_redemption($1,$2,$3,$4,$5,$6,$7,$8)';
 const args=(id,request)=>[token,org,id,site,nas,customer,request,0];
 let roleCreated=false;
 const setup=await pool.connect();
 try{
  await setup.query('BEGIN');
  await setup.query('INSERT INTO customers(id,email,display_name,email_verified_at) VALUES($1,$2,$3,now())',[operator,'redeem-race-'+slug+'@example.invalid','Redemption race fixture']);
  await setup.query("INSERT INTO customer_mfa(customer_id,secret_encrypted,enabled_at) VALUES($1,'fixture-only',now())",[operator]);
  await setup.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at,mfa_verified_at) VALUES($1,$2,now()+interval '1 day',now())",[token,operator]);
  await setup.query("INSERT INTO organizations(id,name,kind,status) VALUES($1,$2,'partner','pending')",[org,'Redemption race '+slug]);
  await setup.query("INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES($1,$2,'partner_admin')",[org,operator]);
  for(const id of [fixture,replayFixture])
   await setup.query("INSERT INTO wifi_voucher_redemption_fixtures(id,organization_id,fixture_site_id,fixture_nas_id,allowance_mib,issued_at,expires_at,simulated_payment_verified,simulated_site_approved,simulated_nas_approved,simulated_agent_registered) VALUES($1,$2,$3,$4,1024,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour',true,true,true,true)",[id,org,site,nas]);
  await setup.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
  await setup.query('GRANT EXECUTE ON FUNCTION public.lwc_rehearse_fixture_redemption(text,uuid,uuid,uuid,uuid,uuid,uuid,integer) TO '+role);
  await setup.query('GRANT EXECUTE ON FUNCTION public.lwc_record_fixture_usage(text,uuid,uuid,uuid,uuid,uuid,integer,text,bigint,bigint),public.lwc_get_fixture_quota(text,uuid,uuid) TO '+role);
  await setup.query('COMMIT');roleCreated=true;
 }catch(e){await setup.query('ROLLBACK');throw e;}
 finally{setup.release();if(!roleCreated)await pool.end();}
 async function run(input,query=sql){
  const db=await pool.connect();
  try{
   await db.query('BEGIN');
   await db.query('SET LOCAL ROLE '+role);
   const result=(await db.query(query,input)).rows[0];
   await db.query('COMMIT');
   return result;
  }catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
 }
 try{
  const distinct=await Promise.all([run(args(fixture,randomUUID())),run(args(fixture,randomUUID()))]);
  assert.deepEqual(distinct.map(r=>r.outcome).sort(),['eligible_fixture','not_eligible']);
  const identicalInput=args(replayFixture,randomUUID());
  const identical=await Promise.all([run(identicalInput),run(identicalInput)]);
  assert.deepEqual(identical.map(r=>r.outcome).sort(),['eligible_fixture','replayed_fixture']);
  assert.equal(identical[0].receipt_id,identical[1].receipt_id);
  for(const r of [...distinct,...identical])for(const flag of ['payment_verified','entitlement_created','network_activated'])assert.equal(r[flag],false);
  const receipt=identical[0].receipt_id,session=randomUUID(),otherSession=randomUUID();
  const usage='SELECT * FROM public.lwc_record_fixture_usage($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)';
  const quota='SELECT * FROM public.lwc_get_fixture_quota($1,$2,$3)';
  const event=(id,sequence,kind,input='0',output='0',request=randomUUID())=>[token,org,receipt,id,nas,request,sequence,kind,input,output];
  const start=event(session,0,'start');
  const starts=await Promise.all([run(start,usage),run(start,usage)]);
  assert.deepEqual(starts.map(r=>r.outcome).sort(),['applied_fixture','replayed_fixture']);
  assert.equal(starts[0].event_id,starts[1].event_id);
  const competing=await Promise.all([run(event(session,1,'interim','1073741824'),usage),run(event(session,1,'interim','1073741824'),usage)]);
  assert.deepEqual(competing.map(r=>r.outcome).sort(),['applied_fixture','review_fixture']);
  const denied=await run(event(otherSession,0,'start'),usage);
  assert.equal(denied.outcome,'denied_fixture');
  const totals=await run([token,org,receipt],quota);
  assert.equal(totals.used_bytes,'1073741824');assert.equal(totals.remaining_bytes,'0');
  assert.deepEqual(totals.review_disconnect_session_ids,[session]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM wifi_voucher_fixture_usage_events WHERE receipt_id=$1',[receipt])).rows[0].n,2);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM wifi_voucher_fixture_receipts WHERE organization_id=$1',[org])).rows[0].n,2);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE organization_id=$1 AND action='console.voucher.fixture.redemption'",[org])).rows[0].n,2);
 }finally{
  // Immutable synthetic rows remain only in the disposable CI database.
  try{if(roleCreated){await pool.query('REVOKE EXECUTE ON FUNCTION public.lwc_rehearse_fixture_redemption(text,uuid,uuid,uuid,uuid,uuid,uuid,integer) FROM '+role);await pool.query('REVOKE EXECUTE ON FUNCTION public.lwc_record_fixture_usage(text,uuid,uuid,uuid,uuid,uuid,integer,text,bigint,bigint),public.lwc_get_fixture_quota(text,uuid,uuid) FROM '+role);await pool.query('DROP ROLE '+role);}}
  finally{await pool.end();}
 }
});
