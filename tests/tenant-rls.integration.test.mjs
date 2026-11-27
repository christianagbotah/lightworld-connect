import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

test('restricted PostgreSQL partner reader sees only assigned tenant rows and cannot write', {
  skip: !process.env.TEST_DATABASE_URL,
  timeout: 30_000,
}, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['localhost','127.0.0.1'].includes(url.hostname)) {
    throw new Error('Tenant RLS integration tests are allowed only on isolated loopback PostgreSQL.');
  }
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  let inTransaction = false;
  try {
    const permission = await client.query(
      'SELECT rolsuper OR rolcreaterole AS allowed FROM pg_roles WHERE rolname=current_user',
    );
    if (!permission.rows[0]?.allowed) {
      t.skip('A disposable CI database role-creation privilege is required for the RLS fixture.');
      return;
    }
    const slug = randomUUID().replaceAll('-','').slice(0,16);
    const testRole = 'lwc_rls_ci_' + slug;
    const customerA = randomUUID(), customerB = randomUUID();
    const tokenA='4'.repeat(64), tokenB='5'.repeat(64);
    const orgA = randomUUID(), orgB = randomUUID();
    const siteA = randomUUID(), siteB = randomUUID();

    await client.query('BEGIN');
    inTransaction = true;
    await client.query(
      'INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3),($4,$5,$6)',
      [customerA,'rls-a-'+slug+'@example.invalid','RLS Reader A',
       customerB,'rls-b-'+slug+'@example.invalid','RLS Reader B'],
    );
    await client.query(
      "INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES ($1,$2,now()+interval '2 days'),($3,$4,now()+interval '2 days')",
      [tokenA,customerA,tokenB,customerB],
    );
    await client.query(
      "INSERT INTO organizations(id,name,kind,status) VALUES ($1,$2,'partner','pending'),($3,$4,'partner','pending')",
      [orgA,'RLS Partner A '+slug,orgB,'RLS Partner B '+slug],
    );
    await client.query(
      "INSERT INTO organization_contacts(organization_id,contact_email) VALUES ($1,$2),($3,$4)",
      [orgA,'a-'+slug+'@example.invalid',orgB,'b-'+slug+'@example.invalid'],
    );
    await client.query(
      "INSERT INTO organization_memberships(organization_id,customer_id,role) VALUES ($1,$2,'partner_viewer'),($3,$4,'partner_viewer')",
      [orgA,customerA,orgB,customerB],
    );
    await client.query(
      'INSERT INTO sites(id,partner_organization_id,name,address_text,region) VALUES ($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)',
      [siteA,orgA,'RLS Site A','Accra test','Greater Accra',
       siteB,orgB,'RLS Site B','Kumasi test','Ashanti'],
    );
    await client.query(
      "INSERT INTO gateways(site_id,radius_nas_id) VALUES ($1,$2),($3,$4)",
      [siteA,'rls-nas-a-'+slug,siteB,'rls-nas-b-'+slug],
    );
    await client.query(
      "INSERT INTO partner_settlements(partner_organization_id,period_start,period_end,gross_pesewas,partner_due_pesewas) VALUES ($1,'2026-01-01','2026-01-31',1000,300),($2,'2026-01-01','2026-01-31',2000,600)",
      [orgA,orgB],
    );
    const gatewayA=(await client.query('SELECT id FROM gateways WHERE site_id=$1',[siteA])).rows[0].id;
    const gatewayB=(await client.query('SELECT id FROM gateways WHERE site_id=$1',[siteB])).rows[0].id;
    await client.query(
      `INSERT INTO gateway_field_check_events
       (gateway_id,site_id,organization_id,actor_id,check_key,reported_status,note,version)
       VALUES ($1,$2,$3,$4,'power_backup','reported_pass',$5,1),
              ($6,$7,$8,$9,'power_backup','reported_fail',$10,1)`,
      [gatewayA,siteA,orgA,customerA,'Partner A reports a test pass with backup power.',
       gatewayB,siteB,orgB,customerB,'Partner B reports a backup power failure.'],
    );

    await client.query('CREATE ROLE ' + testRole + ' NOLOGIN NOBYPASSRLS');
    await client.query(
      'GRANT SELECT ON organizations, organization_memberships, organization_contacts, sites, gateways, gateway_field_check_events, partner_settlements TO ' + testRole,
    );
    await client.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer() TO ' + testRole);
    await client.query('SET LOCAL ROLE ' + testRole);
    const currentRole = await client.query('SELECT current_user');
    assert.equal(currentRole.rows[0].current_user,testRole);

    const missingPrincipal = await client.query('SELECT id FROM organizations WHERE id=ANY($1::uuid[])',[ [orgA,orgB] ]);
    assert.equal(missingPrincipal.rowCount,0,'Missing tenant context must see zero rows.');

    await client.query("SELECT set_config('lwc.customer_id',$1,true)",[customerA]);
    assert.equal((await client.query('SELECT 1 FROM organizations')).rowCount,0);
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenA]);
    const tables = [
      ['organizations','id',orgA], ['organization_contacts','organization_id',orgA],
      ['organization_memberships','organization_id',orgA], ['sites','id',siteA],
      ['gateways','site_id',siteA], ['gateway_field_check_events','site_id',siteA],
      ['partner_settlements','partner_organization_id',orgA],
    ];
    for (const [table,column,expected] of tables) {
      const result = await client.query('SELECT '+column+' AS id FROM '+table);
      assert.equal(result.rowCount,1,table+' must include exactly one tenant row');
      assert.equal(result.rows[0].id,expected,table+' selected a foreign tenant');
    }
    await client.query("SELECT set_config('lwc.customer_id',$1,true)",[customerB]);
    assert.deepEqual((await client.query('SELECT id FROM organizations')).rows.map(r=>r.id),[orgA]);
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenB]);
    const other = await client.query('SELECT id FROM organizations');
    assert.deepEqual(other.rows.map(row=>row.id),[orgB]);
    const otherContacts = await client.query('SELECT organization_id FROM organization_contacts');
    assert.deepEqual(otherContacts.rows.map(row=>row.organization_id),[orgB]);
    const otherChecks=await client.query('SELECT site_id,reported_status FROM gateway_field_check_events');
    assert.deepEqual(otherChecks.rows,[{site_id:siteB,reported_status:'reported_fail'}]);

    // Suspending a membership immediately drops every partner-owned row.
    // Reset to table owner; a normal role cannot write under SELECT-only grants.
    await client.query('RESET ROLE');
    await client.query(
      "UPDATE organization_memberships SET status='suspended' WHERE organization_id=$1 AND customer_id=$2",
      [orgB,customerB],
    );
    await client.query('SET LOCAL ROLE ' + testRole);
    assert.equal((await client.query('SELECT id FROM organizations')).rowCount,0);
    assert.equal((await client.query('SELECT id FROM sites')).rowCount,0);
    assert.equal((await client.query('SELECT id FROM gateway_field_check_events')).rowCount,0);

    await client.query('SAVEPOINT writer_rejection');
    await assert.rejects(
      client.query("UPDATE organizations SET name='privilege-violation' WHERE id=$1",[orgB]),
      (err)=>err.code==='42501',
      'The restricted reader must not be permitted to update organizations.',
    );
    await client.query('ROLLBACK TO SAVEPOINT writer_rejection');
    await client.query('ROLLBACK');
    inTransaction = false;
  } finally {
    if (inTransaction) await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
