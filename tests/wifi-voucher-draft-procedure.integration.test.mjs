import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID,randomBytes} from 'node:crypto';

test('restricted draft procedure authorizes, audits and idempotently replays estimates', {skip:!process.env.TEST_DATABASE_URL,timeout:30000},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci')throw new Error('Disposable CI database required');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
 const db=await pool.connect();
 const slug=randomUUID().replaceAll('-','').slice(0,16);
 const role='lwc_draft_ci_'+slug;
 const a=randomUUID(),b=randomUUID(),orgA=randomUUID(),orgB=randomUUID(),request=randomUUID();
 const tokenA=randomBytes(32).toString('hex'),tokenB=randomBytes(32).toString('hex');
 const call='SELECT * FROM public.lwc_create_voucher_draft($1,$2,$3,$4,$5,$6,$7,$8)';
 const args=[tokenA,orgA,request,3,101,1024,1440,1000];
 async function reject(sql,params,code){
  await db.query('SAVEPOINT expected_failure');
  await assert.rejects(db.query(sql,params),err=>err.code===code);
  await db.query('ROLLBACK TO SAVEPOINT expected_failure');
  await db.query('RELEASE SAVEPOINT expected_failure');
 }
 try{
  await db.query('BEGIN');
  await db.query('INSERT INTO customers(id,email,display_name,email_verified_at) VALUES($1,$2,$3,now()),($4,$5,$6,now())',[a,'draft-a-'+slug+'@example.invalid','Draft A',b,'draft-b-'+slug+'@example.invalid','Draft B']);
  await db.query("INSERT INTO customer_mfa(customer_id,secret_encrypted,enabled_at) VALUES($1,'fixture-only',now()),($2,'fixture-only',now())",[a,b]);
  await db.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at,mfa_verified_at) VALUES($1,$2,now()+interval '1 day',now()),($3,$4,now()+interval '1 day',now())",[tokenA,a,tokenB,b]);
  await db.query("INSERT INTO organizations(id,name,kind,status) VALUES($1,$2,'partner','pending'),($3,$4,'partner','pending')",[orgA,'Draft A '+slug,orgB,'Draft B '+slug]);
  await db.query("INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES($1,$2,'partner_admin'),($1,$3,'partner_viewer'),($4,$3,'partner_admin')",[orgA,a,b,orgB]);
  await db.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
  await db.query('SET LOCAL ROLE '+role);
  await reject(call,args,'42501');
  await db.query('RESET ROLE');
  await db.query('GRANT EXECUTE ON FUNCTION public.lwc_create_voucher_draft(text,uuid,uuid,integer,integer,integer,integer,integer) TO '+role);
  await db.query('SET LOCAL ROLE '+role);
  await reject('SELECT * FROM wifi_voucher_batch_drafts',[],'42501');
  await reject('SELECT * FROM customer_sessions',[],'42501');
  await reject('INSERT INTO wifi_voucher_batch_drafts(organization_id) VALUES($1)',[orgA],'42501');
  await reject(call,['a'.repeat(64),...args.slice(1)],'28000');
  await reject(call,[tokenB,...args.slice(1)],'42501');
  await reject(call,[tokenA,orgB,...args.slice(2)],'42501');
  await reject(call,[...args.slice(0,3),null,...args.slice(4)],'22023');
  const first=(await db.query(call,args)).rows[0];
  assert.equal(first.created,true);
  assert.deepEqual([first.gross_pesewas,first.commission_pesewas,first.net_pesewas],['303','30','273']);
  const replay=(await db.query(call,args)).rows[0];
  assert.deepEqual(replay,{...first,created:false});
  await reject(call,[...args.slice(0,3),4,...args.slice(4)],'23505');
  await db.query('RESET ROLE');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_events WHERE actor_id=$1 AND action='console.voucher.draft.create'",[a])).rows[0].n,1);
  await db.query("UPDATE organization_memberships SET status='suspended' WHERE organization_id=$1 AND customer_id=$2",[orgA,a]);
  await db.query('SET LOCAL ROLE '+role);
  await reject(call,args,'42501');
  await db.query('RESET ROLE');
  await db.query("UPDATE organization_memberships SET status='active' WHERE organization_id=$1 AND customer_id=$2",[orgA,a]);
  await db.query("UPDATE customer_sessions SET created_at=now()-interval '31 minutes' WHERE token_hash=$1",[tokenA]);
  await db.query('SET LOCAL ROLE '+role);
  await reject(call,args,'28000');
  await db.query('RESET ROLE');
  await db.query("UPDATE customer_sessions SET created_at=now(),revoked_at=now() WHERE token_hash=$1",[tokenA]);
  await db.query('SET LOCAL ROLE '+role);
  await reject(call,args,'28000');
 }finally{await db.query('ROLLBACK');db.release();await pool.end();}
});
