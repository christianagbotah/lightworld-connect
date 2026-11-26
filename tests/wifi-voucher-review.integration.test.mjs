import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID,randomBytes} from 'node:crypto';

test('voucher review is tenant-scoped, independent and append-only at the database boundary',{skip:!process.env.TEST_DATABASE_URL,timeout:30000},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci')throw new Error('Disposable CI database required');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
 const db=await pool.connect();
 const slug=randomUUID().replaceAll('-','').slice(0,16);
 const role='lwc_review_ci_'+slug;
 const maker=randomUUID(),checker=randomUUID(),viewer=randomUUID(),org=randomUUID(),other=randomUUID();
 const tokens=[maker,checker,viewer].map(()=>randomBytes(32).toString('hex'));
 const create='SELECT * FROM public.lwc_create_voucher_draft($1,$2,$3,$4,$5,$6,$7,$8)';
 const record='SELECT * FROM public.lwc_record_voucher_review($1,$2,$3,$4,$5,$6)';
 const get='SELECT * FROM public.lwc_get_voucher_review($1,$2,$3)';
 async function reject(sql,args,code){
  await db.query('SAVEPOINT expected_review_failure');
  await assert.rejects(db.query(sql,args),e=>e.code===code);
  await db.query('ROLLBACK TO SAVEPOINT expected_review_failure');
  await db.query('RELEASE SAVEPOINT expected_review_failure');
 }
 try{
  await db.query('BEGIN');
  for(const [i,id] of [maker,checker,viewer].entries()){
   await db.query('INSERT INTO customers(id,email,display_name,email_verified_at) VALUES($1,$2,$3,now())',[id,'review-'+slug+'-'+i+'@example.invalid','Review fixture '+i]);
   await db.query("INSERT INTO customer_mfa(customer_id,secret_encrypted,enabled_at) VALUES($1,'fixture-only',now())",[id]);
   await db.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at,mfa_verified_at) VALUES($1,$2,now()+interval '1 day',now())",[tokens[i],id]);
  }
  await db.query("INSERT INTO organizations(id,name,kind,status) VALUES($1,$2,'partner','pending'),($3,$4,'partner','pending')",[org,'Review '+slug,other,'Other '+slug]);
  await db.query("INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES($1,$2,'partner_admin'),($1,$3,'partner_viewer')",[org,maker,viewer]);
  await db.query('INSERT INTO platform_staff(customer_id) VALUES($1),($2)',[checker,maker]);
  const draft=(await db.query(create,[tokens[0],org,randomUUID(),10,100,1024,60,1000])).rows[0].draft_id;
  const submit=[tokens[0],org,draft,randomUUID(),'submit',0];
  const approve=[tokens[1],org,draft,randomUUID(),'approve',1];
  await db.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
  await db.query('SET LOCAL ROLE '+role);
  await reject(record,submit,'42501');
  await db.query('RESET ROLE');
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_voucher_review(text,uuid,uuid,uuid,text,integer),public.lwc_get_voucher_review(text,uuid,uuid) TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  await reject('SELECT * FROM wifi_voucher_draft_reviews',[],'42501');
  await reject('SELECT public.lwc_authorize_agent_registry($1,$2,true)',[tokens[0],org],'42501');
  await reject(get,[tokens[1],other,draft],'42501');
  await reject(record,[tokens[2],...submit.slice(1)],'42501');
  await reject(record,approve,'23505');
  const first=(await db.query(record,submit)).rows[0];
  assert.equal(first.state,'submitted');
  assert.deepEqual((await db.query(record,submit)).rows[0],{...first,replayed:true});
  await reject(record,[tokens[0],...approve.slice(1)],'42501');
  const second=(await db.query(record,approve)).rows[0];
  assert.equal(second.state,'approved');
  assert.equal(second.version,2);
  assert.deepEqual((await db.query(record,approve)).rows[0],{...second,replayed:true});
  await reject(record,[...approve.slice(0,4),'reject',1],'23505');
  await reject(record,[tokens[0],org,draft,randomUUID(),'cancel',1],'23505');
  const viewed=(await db.query(get,[tokens[2],org,draft])).rows[0];
  assert.equal(viewed.state,'approved');assert.equal(viewed.can_review,false);assert.equal(viewed.can_submit,false);assert.equal(viewed.can_cancel,false);
  await db.query('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM wifi_voucher_draft_reviews WHERE draft_id=$1',[draft])).rows[0].n,2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action LIKE 'console.voucher.review.%'",[draft])).rows[0].n,2);
  await reject('DELETE FROM wifi_voucher_draft_reviews WHERE draft_id=$1',[draft],'23514');
  const agent=(await db.query('SELECT * FROM public.lwc_record_voucher_agent($1,$2,$3,$4,$5,$6,$7)',[tokens[0],org,randomUUID(),'REVIEW-KIOSK','Fixture kiosk','register',0])).rows[0].agent_id;
  const stock='SELECT * FROM public.lwc_record_voucher_stock($1,$2,$3,$4,$5,$6,$7,$8,$9)';
  const stockGet='SELECT * FROM public.lwc_get_voucher_stock($1,$2,$3)';
  const allocation=randomUUID();
  const reserve=[tokens[0],org,draft,allocation,randomUUID(),'reserve',0,agent,7];
  await db.query('SET LOCAL ROLE '+role);
  await reject(stock,reserve,'42501');
  await db.query('RESET ROLE');
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_voucher_stock(text,uuid,uuid,uuid,uuid,text,integer,uuid,integer),public.lwc_get_voucher_stock(text,uuid,uuid) TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  await reject('SELECT * FROM wifi_voucher_stock_allocations',[],'42501');
  await reject('SELECT * FROM wifi_voucher_stock_events',[],'42501');
  await reject(stock,[tokens[2],...reserve.slice(1)],'42501');
  await reject(stockGet,[tokens[1],other,draft],'42501');
  const reserved=(await db.query(stock,reserve)).rows[0];
  assert.equal(reserved.state,'reserved');assert.equal(reserved.version,1);
  assert.deepEqual((await db.query(stock,reserve)).rows[0],{...reserved,replayed:true});
  await reject(stock,[tokens[0],org,draft,randomUUID(),randomUUID(),'reserve',1,agent,4],'23505');
  await db.query(stock,[tokens[0],org,draft,allocation,randomUUID(),'mark_uncertain',1,null,null]);
  await reject(stock,[tokens[0],org,draft,allocation,randomUUID(),'release',2,null,null],'23505');
  await db.query(stock,[tokens[0],org,draft,allocation,randomUUID(),'retire',2,null,null]);
  const stockSummary=(await db.query(stockGet,[tokens[2],org,draft])).rows[0];
  assert.equal(stockSummary.available,'3');assert.equal(stockSummary.retired,'7');assert.equal(stockSummary.version,3);
  await db.query('RESET ROLE');
  await reject('DELETE FROM wifi_voucher_stock_events WHERE allocation_id=$1',[allocation],'23514');
  await reject('UPDATE wifi_voucher_stock_allocations SET quantity=1 WHERE id=$1',[allocation],'23514');

  await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[tokens[1]]);
  await db.query('SET LOCAL ROLE '+role);
  await reject(record,approve,'28000');
  await reject(get,[tokens[1],org,draft],'28000');
 }finally{await db.query('ROLLBACK');db.release();await pool.end();}
});
