import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {
  CUSTOMER_ORDER_PAGE_SIZE,
  issueCustomerOrderCursor,readCustomerOrderCursor,
} from '../src/lib/customer-order-pagination.ts';

const pageSql=`
SELECT o.id, to_char(o.created_at AT TIME ZONE 'UTC',
  'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_timestamp
FROM public.orders o
JOIN public.plans p ON p.id=o.plan_id
WHERE o.customer_id=$1
  AND ($2::timestamptz IS NULL OR
    (o.created_at,o.id)<($2::timestamptz,$3::uuid))
ORDER BY o.created_at DESC,o.id DESC LIMIT $4`;

test('microsecond keyset pagination stays tenant/session isolated across 47+ orders', {
  skip:!process.env.TEST_DATABASE_URL||
    process.env.LWC_TENANT_READER_ROLE!=='lwc_ci_partner_reader',
  timeout:45000,
},async()=>{
  const parsed=new URL(process.env.TEST_DATABASE_URL);
  if(!['localhost','127.0.0.1'].includes(parsed.hostname) ||
    parsed.pathname!=='/lightworld_connect_ci') {
    throw new Error('Pagination integration is restricted to disposable CI Postgres.');
  }
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,
    max:1,connectionTimeoutMillis:5000});
  const db=await pool.connect();
  let begun=false;
  const a=randomUUID(),b=randomUUID();
  const tA=randomBytes(32).toString('hex'),tB=randomBytes(32).toString('hex');
  try {
    await db.query('BEGIN');
    begun=true;
    const suffix=randomUUID().replaceAll('-','');
    for(const [id,token,label] of [[a,tA,'a'],[b,tB,'b']]){
      await db.query('INSERT INTO customers(id,email,display_name) VALUES($1,$2,$3)',
        [id,'page-'+label+'-'+suffix+'@example.invalid','Pagination '+label]);
      await db.query(`INSERT INTO customer_sessions(customer_id,token_hash,expires_at)
        VALUES($1,$2,now()+interval '1 day')`,[id,token]);
    }
    const supplier=randomUUID(),plan=randomUUID();
    await db.query(`INSERT INTO suppliers(id,supplier_kind,display_name,status)
      VALUES($1,'esim',$2,'sandbox')`,[supplier,'Pagination Test '+suffix]);
    await db.query(`INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
      VALUES($1,$2,$3,'esim',1200,3600,$4)`,
      [plan,'paginate-'+suffix,'Pagination private plan',supplier]);
    // Multiple records share EXACT same timestamp; the rest differ only
    // in microseconds to prove JS Date millisecond truncation is not used.
    for(const [customer,count,prefix] of [[a,47,'a'],[b,3,'b']]){
      for(let i=0;i<count;i++){
        await db.query(`
          INSERT INTO orders(id,customer_id,plan_id,idempotency_key,status,
            price_snapshot_pesewas,total_pesewas,quantity,payment_reference,created_at)
          VALUES($1,$2,$3,$4,'awaiting_payment',1200,1200,1,$5,
            '2026-11-20T12:00:00Z'::timestamptz + ($6::integer * interval '1 microsecond'))`,
          [randomUUID(),customer,plan,'cursor-'+prefix+'-'+i+'-'+suffix,
           'private-'+prefix+'-'+i+'-'+suffix,i<4?0:i],
        );
      }
    }
    const expected=(await db.query(`SELECT id FROM orders WHERE customer_id=$1
      ORDER BY created_at DESC,id DESC`,[a])).rows.map(x=>x.id);
    assert.equal(expected.length,47);
    await db.query('SET LOCAL ROLE lwc_ci_partner_reader');
    const directB=(await db.query(pageSql,[b,null,null,21])).rows;
    assert.equal(directB.length,0,'Unbound restricted reader must see no other account.');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tA]);
    const seen=[];
    let cursor=null;
    for(let page=0;page<5;page++){
      const position=cursor?readCustomerOrderCursor(cursor,a,tA):null;
      const result=await db.query(pageSql,[a,position?.at??null,
        position?.id??null,CUSTOMER_ORDER_PAGE_SIZE+1]);
      const rows=result.rows.slice(0,CUSTOMER_ORDER_PAGE_SIZE);
      assert.ok(rows.length<=20);
      assert.equal((await db.query(pageSql,[b,position?.at??null,
        position?.id??null,21])).rowCount,0,
        'A valid session cannot read another account even with A cursor.');
      seen.push(...rows.map(r=>r.id));
      if(result.rows.length<=CUSTOMER_ORDER_PAGE_SIZE) {
        cursor=null;
        break;
      }
      const last=rows.at(-1);
      assert.match(last.cursor_timestamp,/\.\d{6}Z$/);
      cursor=issueCustomerOrderCursor({
        at:last.cursor_timestamp,id:last.id,
      },a,tA);
      assert.deepEqual(readCustomerOrderCursor(cursor,a,tA),{
        at:last.cursor_timestamp,id:last.id,
      });
    }
    assert.equal(seen.length,47);
    assert.equal(new Set(seen).size,47,'Pages must not repeat records.');
    assert.deepEqual(seen,expected,'All orders must be visited, even equal timestamps.');
    assert.equal(cursor,null);

    // Session switch invalidates the continuation cursor even before SQL.
    const first=(await db.query(pageSql,[a,null,null,21])).rows;
    const firstCursor=issueCustomerOrderCursor({
      at:first[19].cursor_timestamp,id:first[19].id,
    },a,tA);
    assert.throws(()=>readCustomerOrderCursor(firstCursor,b,tB));
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tB]);
    assert.equal((await db.query(pageSql,[a,null,null,21])).rowCount,0);
    assert.equal((await db.query(pageSql,[b,null,null,21])).rowCount,3);
    await db.query('RESET ROLE');
    await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[tA]);
    await db.query('SET LOCAL ROLE lwc_ci_partner_reader');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tA]);
    assert.equal((await db.query(pageSql,[a,null,null,21])).rowCount,0,
      'Revoked session cannot read any page.');
  } finally {
    if(begun)await db.query('ROLLBACK');
    db.release();
    await pool.end();
  }
});
