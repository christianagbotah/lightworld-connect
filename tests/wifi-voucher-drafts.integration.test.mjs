import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';

test('voucher estimates are immutable, exact and tenant-isolated', {skip:!process.env.TEST_DATABASE_URL,timeout:30000},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci')throw new Error('Disposable CI database required');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
 const db=await pool.connect();
 const slug=randomUUID().replaceAll('-','').slice(0,16);
 const role='lwc_voucher_ci_'+slug;
 const a=randomUUID(),b=randomUUID(),orgA=randomUUID(),orgB=randomUUID(),request=randomUUID();
 const tokenA=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 const tokenB=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 const insert=`INSERT INTO wifi_voucher_batch_drafts(organization_id,actor_id,request_id,quantity,unit_price_pesewas,allowance_mib,validity_minutes,commission_bps)
 VALUES($1,$2,$3,$4,101,1024,1440,1000) RETURNING id,gross_pesewas,commission_pesewas,net_pesewas`;
 async function reject(sql,params,code){
  await db.query('SAVEPOINT expected_rejection');
  await assert.rejects(db.query(sql,params),err=>err.code===code);
  await db.query('ROLLBACK TO SAVEPOINT expected_rejection');
  await db.query('RELEASE SAVEPOINT expected_rejection');
 }
 try{
  await db.query('BEGIN');
  await db.query('INSERT INTO customers(id,email,display_name) VALUES($1,$2,$3),($4,$5,$6)',[a,'voucher-a-'+slug+'@example.invalid','Voucher A',b,'voucher-b-'+slug+'@example.invalid','Voucher B']);
  await db.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",[tokenA,a,tokenB,b]);
  await db.query("INSERT INTO organizations(id,name,kind,status) VALUES($1,$2,'partner','pending'),($3,$4,'partner','pending')",[orgA,'Voucher A '+slug,orgB,'Voucher B '+slug]);
  await db.query("INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES($1,$2,'partner_viewer'),($3,$4,'partner_viewer')",[orgA,a,orgB,b]);
  const first=(await db.query(insert,[orgA,a,request,3])).rows[0];
  const second=(await db.query(insert,[orgB,b,request,1000])).rows[0];
  assert.deepEqual([first.gross_pesewas,first.commission_pesewas,first.net_pesewas],['303','30','273']);
  assert.deepEqual([second.gross_pesewas,second.commission_pesewas,second.net_pesewas],['101000','10100','90900']);
  await reject(insert,[orgA,a,request,3],'23505');
  await reject(insert,[orgA,a,randomUUID(),0],'23514');
  await reject('UPDATE wifi_voucher_batch_drafts SET quantity=4 WHERE id=$1',[first.id],'23514');
  await reject('DELETE FROM wifi_voucher_batch_drafts WHERE id=$1',[first.id],'23514');
  await db.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
  await db.query('GRANT SELECT ON organizations,organization_memberships,wifi_voucher_batch_drafts TO '+role);
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer() TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  const visible=async()=> (await db.query('SELECT id FROM wifi_voucher_batch_drafts WHERE id=ANY($1::uuid[])',[[first.id,second.id]])).rows.map(r=>r.id);
  await db.query("SELECT set_config('lwc.session_hash','',true)");
  assert.deepEqual(await visible(),[]);
  await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenA]);
  assert.deepEqual(await visible(),[first.id]);
  await db.query("SELECT set_config('lwc.customer_id',$1,true)",[b]);
  assert.deepEqual(await visible(),[first.id]);
  await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenB]);
  assert.deepEqual(await visible(),[second.id]);
  await reject(insert,[orgB,b,randomUUID(),5],'42501');
  await db.query('RESET ROLE');
  await db.query("UPDATE organization_memberships SET status='suspended' WHERE organization_id=$1 AND customer_id=$2",[orgB,b]);
  await db.query('SET LOCAL ROLE '+role);
  assert.deepEqual(await visible(),[]);
 }finally{await db.query('ROLLBACK');db.release();await pool.end();}
});
