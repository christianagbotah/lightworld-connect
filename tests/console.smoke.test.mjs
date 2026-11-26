import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID, generateKeyPairSync, sign as ed25519Sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { addAllCiPaymentStages } from './ci-esim-payment-evidence.fixture.mjs';
import { totpAt } from '../src/lib/mfa-crypto.ts';

const base = process.env.SMOKE_BASE_URL;
const database = process.env.TEST_DATABASE_URL;

test('console roles prevent self-escalation, cross-partner access and live activation', {
  skip: !base || !database,
  timeout: 120_000,
}, async () => {
  const origin = new URL(base).origin;
  const dbUrl = new URL(database);
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
      || !['localhost','127.0.0.1'].includes(dbUrl.hostname)) {
    throw new Error('Privileged role tests require isolated loopback-only services.');
  }
  const pool = new pg.Pool({ connectionString: database, max: 1 });
  const password = 'Isolated Console Suite Passphrase 2026!';
  const suffix = randomUUID();

  async function request(path, { method = 'GET', cookie, data, includeOrigin = true } = {}) {
    const headers = {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (includeOrigin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(new URL(path, origin), {
      method, headers, cache: 'no-store',
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  async function register(label) {
    const email = 'console-' + label + '-' + suffix + '@example.invalid';
    const response = await request('/api/auth/register', {
      method: 'POST',
      data: { email, password, displayName: label + ' Console Test' },
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.account.emailVerified, false);
    assert.equal(response.body.account.identityStatus, 'unverified');
    return { id: response.body.account.id, email, cookie: response.cookie };
  }

  try {
    const unauthed = await request('/api/console/self');
    assert.equal(unauthed.status, 401);
    assert.equal((await request('/api/console/organizations')).status, 401);
    assert.equal((await request('/api/console/provisioning-diagnostics')).status, 401);

    const admin = await register('platform');
    const manager = await register('manager');
    const viewer = await register('viewer');
    const outsider = await register('outsider');

    assert.equal((await request('/api/console/self', { cookie: admin.cookie })).status, 403);
    assert.equal((await request('/api/console/organizations', {
      method: 'POST', cookie: outsider.cookie,
      data: { name: 'Unauthorized Organization', kind: 'partner', contactEmail: outsider.email, platformAdmin: true },
    })).status, 403);

    // Isolated test fixture ONLY: verified email ownership and staff role are inserted
    // directly into the disposable CI DB; there is intentionally no public role API.
    await pool.query(
      'UPDATE customers SET email_verified_at=now() WHERE id = ANY($1::uuid[])',
      [[admin.id,manager.id,viewer.id,outsider.id]],
    );
    const beginMfa = async (account) => {
      const start = await request('/api/auth/mfa/setup', {
        method: 'POST', cookie: account.cookie, data: { currentPassword: password },
      });
      assert.equal(start.status, 200, JSON.stringify(start.body));
      const secret = start.body.setup.secret;
      const code = totpAt(secret, Math.floor(Date.now() / 30_000));
      const confirmation = await request('/api/auth/mfa/confirm', {
        method: 'POST', cookie: account.cookie, data: { code },
      });
      assert.equal(confirmation.status, 200, JSON.stringify(confirmation.body));
      assert.equal(confirmation.body.enabled, true);
      assert.equal(confirmation.body.recoveryCodes.length, 8);
      return { secret, recoveryCodes: confirmation.body.recoveryCodes };
    };
    // A privileged role cannot be bootstrapped before MFA is configured.
    const deniedBootstrap = spawnSync(process.execPath, ['scripts/bootstrap-platform-admin.mjs'], {
      encoding: 'utf8', timeout: 10000,
      env: {
        ...process.env, DATABASE_URL: database,
        LWC_ADMIN_EMAIL: admin.email,
        LWC_ALLOW_ADMIN_BOOTSTRAP: 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS',
      },
    });
    assert.equal(deniedBootstrap.status, 1);

    const adminMfa = await beginMfa(admin);
    await beginMfa(manager);
    await beginMfa(viewer);
    const outsiderMfa = await beginMfa(outsider);
    assert.equal((await request('/api/auth/mfa/status', { cookie: admin.cookie })).body.mfa.enabled, true);
    assert.equal((await request('/api/auth/login', {
      method: 'POST', data: { email: outsider.email, password },
    })).status, 401);
    const recoveryLogin = await request('/api/auth/login', {
      method: 'POST', data: { email: outsider.email, password, recoveryCode: outsiderMfa.recoveryCodes[0] },
    });
    assert.equal(recoveryLogin.status, 200, JSON.stringify(recoveryLogin.body));
    assert.equal((await request('/api/auth/login', {
      method: 'POST', data: { email: outsider.email, password, recoveryCode: outsiderMfa.recoveryCodes[0] },
    })).status, 401);
    assert.equal((await request('/api/auth/logout', {
      method: 'POST', cookie: recoveryLogin.cookie,
    })).status, 200);

    const bootstrap = spawnSync(process.execPath, ['scripts/bootstrap-platform-admin.mjs'], {
      encoding: 'utf8', timeout: 10000,
      env: {
        ...process.env,
        DATABASE_URL: database,
        LWC_ADMIN_EMAIL: admin.email,
        LWC_ALLOW_ADMIN_BOOTSTRAP: 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS',
      },
    });
    assert.equal(bootstrap.status, 0, bootstrap.stderr);
    const adminSelf = await request('/api/console/self', { cookie: admin.cookie });
    assert.equal(adminSelf.status, 200);
    assert.equal(adminSelf.body.principal.platformAdmin, true);
    assert.equal(adminSelf.body.principal.recentlyAuthenticated, true);
    const outsiderSelf = await request('/api/console/self', { cookie: outsider.cookie });
    assert.equal(outsiderSelf.status, 403);

    const createInput = {
      name: 'Partner Network ' + suffix, kind: 'partner',
      contactEmail: 'office@example.invalid', websiteUrl: 'https://example.com',
      supportPhone: '+233 24 555 1111', addressText: 'Accra, Ghana',
      status: 'active', platformAdmin: true,
    };
    assert.equal((await request('/api/console/organizations', {
      method: 'POST', cookie: admin.cookie, data: createInput, includeOrigin: false,
    })).status, 403);
    const created = await request('/api/console/organizations', {
      method: 'POST', cookie: admin.cookie, data: createInput,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.organization.status, 'pending');
    assert.equal(created.body.organization.contactEmail, 'office@example.invalid');
    const orgOne = created.body.organization.id;

    // Recent sign-in is required before all privileged mutations.
    const sessionHash = createHash('sha256').update(admin.cookie.split('=')[1]).digest('hex');
    await pool.query("UPDATE customer_sessions SET created_at=now()-interval '31 minutes' WHERE token_hash=$1", [sessionHash]);
    assert.equal((await request('/api/console/self', { cookie: admin.cookie })).status, 200);
    assert.equal((await request('/api/console/organizations', {
      method: 'POST', cookie: admin.cookie, data: createInput,
    })).status, 403);
    await pool.query('UPDATE customer_sessions SET created_at=now() WHERE token_hash=$1', [sessionHash]);

    const second = await request('/api/console/organizations', {
      method: 'POST', cookie: admin.cookie,
      data: { name: 'Another Partner ' + suffix, kind: 'enterprise', contactEmail: 'other@example.invalid' },
    });
    assert.equal(second.status, 201);
    const orgTwo = second.body.organization.id;

    const memberPath = (id) => '/api/console/organizations/' + id + '/members';
    const setMember = async (cookie, orgId, email, role) => await request(memberPath(orgId), {
      method: 'POST', cookie, data: { email, role },
    });
    const makeManager = await setMember(admin.cookie, orgOne, manager.email, 'partner_admin');
    const makeViewer = await setMember(admin.cookie, orgOne, viewer.email, 'partner_viewer');
    assert.equal(makeManager.status, 200, JSON.stringify(makeManager.body));
    assert.equal(makeViewer.status, 200);
    assert.equal((await request('/api/console/self', { cookie: manager.cookie })).body.principal.platformAdmin, false);
    assert.equal((await request('/api/console/self', { cookie: manager.cookie })).body.principal.memberships.length, 1);

    // Restricted writer creates estimates only. Concurrent HTTP retries share one draft.
    if(process.env.LWC_VOUCHER_DRAFT_ENABLED==='yes'){
      const path='/api/console/organizations/'+orgOne+'/voucher-drafts';
      const data={requestId:randomUUID(),currency:'GHS',quantity:3,unitPricePesewas:101,allowanceMiB:1024,validityMinutes:1440,commissionBps:1000};
      const submit=(cookie,payload=data,includeOrigin=true)=>request(path,{method:'POST',cookie,data:payload,includeOrigin});
      assert.equal((await submit(undefined)).status,401);
      assert.equal((await submit(viewer.cookie)).status,403);
      assert.equal((await submit(outsider.cookie)).status,403);
      assert.equal((await submit(manager.cookie,data,false)).status,403);
      assert.equal((await request('/api/console/organizations/'+orgTwo+'/voucher-drafts',{method:'POST',cookie:manager.cookie,data})).status,403);
      const responses=await Promise.all([submit(manager.cookie),submit(manager.cookie)]);
      assert.deepEqual(responses.map(r=>r.status).sort(),[200,201],JSON.stringify(responses));
      assert.equal(responses[0].body.id,responses[1].body.id);
      for(const {body} of responses){
        assert.equal(body.grossPesewas,'303');
        assert.equal(body.commissionPesewas,'30');
        assert.equal(body.netPesewas,'273');
        assert.equal(body.developmentOnly,true);
        assert.equal(body.paymentVerified,false);
        assert.equal(body.voucherIssued,false);
        assert.equal(body.networkActivated,false);
      }
      assert.equal((await submit(manager.cookie,{...data,quantity:4})).status,409);
      assert.equal((await submit(manager.cookie,{...data,requestId:randomUUID(),quantity:0})).status,400);
      assert.equal((await submit(manager.cookie,{...data,activationCode:'fixture'})).status,400);
      const draftAudit=await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='console.voucher.draft.create'",[responses[0].body.id]);
      assert.equal(draftAudit.rows[0].n,1);
      const review=path+'/'+responses[0].body.id+'/review';
      const submitReview={requestId:randomUUID(),action:'submit',expectedVersion:0};
      const act=(cookie,data,includeOrigin=true)=>request(review,{method:'POST',cookie,data,includeOrigin});
      const initialReview=await request(review,{cookie:manager.cookie});
      assert.equal(initialReview.status,200,JSON.stringify(initialReview.body));
      assert.equal(initialReview.body.state,'draft');
      assert.equal(initialReview.body.canSubmit,true);
      assert.equal(initialReview.body.issuanceAuthorized,false);
      assert.equal((await act(viewer.cookie,submitReview)).status,403);
      assert.equal((await act(admin.cookie,submitReview)).status,403);
      assert.equal((await act(manager.cookie,submitReview,false)).status,403);
      const submissions=await Promise.all([act(manager.cookie,submitReview),act(manager.cookie,submitReview)]);
      assert.deepEqual(submissions.map(r=>r.status).sort(),[200,201],JSON.stringify(submissions));
      assert.equal(submissions[0].body.reviewId,submissions[1].body.reviewId);
      const approve={requestId:randomUUID(),action:'approve',expectedVersion:1};
      assert.equal((await act(manager.cookie,approve)).status,403);
      assert.equal((await act(admin.cookie,{...approve,expectedVersion:0})).status,409);
      const checkerView=await request(review,{cookie:admin.cookie});
      assert.equal(checkerView.body.canReview,true);
      const approved=await act(admin.cookie,approve);
      assert.equal(approved.status,201,JSON.stringify(approved.body));
      assert.equal(approved.body.state,'approved');
      assert.equal(approved.body.version,2);
      for(const flag of ['issuanceAuthorized','voucherIssued','paymentVerified','networkActivated'])assert.equal(approved.body[flag],false);
      assert.equal((await act(admin.cookie,approve)).status,200);
      assert.equal((await act(admin.cookie,{...approve,action:'reject'})).status,409);
      assert.equal((await act(manager.cookie,{requestId:randomUUID(),action:'cancel',expectedVersion:1})).status,409);
      const readOnly=await request(review,{cookie:viewer.cookie});
      assert.equal(readOnly.body.state,'approved');
      assert.equal(readOnly.body.canReview,false);
      assert.equal(readOnly.body.canCancel,false);
      assert.equal((await request(review,{cookie:outsider.cookie})).status,403);
      assert.equal((await request('/api/console/organizations/'+orgTwo+'/voucher-drafts/'+responses[0].body.id+'/review',{cookie:admin.cookie})).status,403);
      const reviewAudit=await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action LIKE 'console.voucher.review.%'",[responses[0].body.id]);
      assert.equal(reviewAudit.rows[0].n,2);
      await assert.rejects(pool.query("UPDATE wifi_voucher_draft_reviews SET state='rejected' WHERE id=$1",[approved.body.reviewId]),e=>e.code==='23514');

      assert.equal((await request(path)).status,401);
      assert.equal((await request(path,{cookie:outsider.cookie})).status,403);
      assert.equal((await request('/api/console/organizations/'+orgTwo+'/voucher-drafts',{cookie:manager.cookie})).status,403);
      for(const account of [manager,viewer,admin]){
        const history=await request(path,{cookie:account.cookie});
        assert.equal(history.status,200,JSON.stringify(history.body));
        assert.equal(history.body.limit,50);
        assert.equal(history.body.developmentOnly,true);
        assert.equal(history.body.voucherIssued,false);
        assert.equal(history.body.paymentVerified,false);
        assert.equal(history.body.networkActivated,false);
        assert.equal(history.body.drafts.length,1);
        assert.equal(history.body.drafts[0].id,responses[0].body.id);
        assert.equal(history.body.drafts[0].grossPesewas,'303');
        assert.doesNotMatch(JSON.stringify(history.body),/requestId|actorId|sessionHash|tokenHash|activationCode/);
      }
      const empty=await request('/api/console/organizations/'+orgTwo+'/voucher-drafts',{cookie:admin.cookie});
      assert.equal(empty.status,200);
      assert.deepEqual(empty.body.drafts,[]);
      const agents='/api/console/organizations/'+orgOne+'/voucher-agents';
      const registration={requestId:randomUUID(),code:'ACCRA-001',label:'Accra market kiosk',action:'register',expectedVersion:0};
      const send=(cookie,data=registration,includeOrigin=true)=>request(agents,{method:'POST',cookie,data,includeOrigin});
      assert.equal((await send(undefined)).status,401);
      assert.equal((await send(viewer.cookie)).status,403);
      assert.equal((await send(manager.cookie,registration,false)).status,403);
      assert.equal((await request('/api/console/organizations/'+orgTwo+'/voucher-agents',{method:'POST',cookie:manager.cookie,data:registration})).status,403);
      const both=await Promise.all([send(manager.cookie),send(manager.cookie)]);
      assert.deepEqual(both.map(r=>r.status).sort(),[200,201],JSON.stringify(both));
      assert.equal(both[0].body.agent.id,both[1].body.agent.id);
      assert.equal(both[0].body.agent.status,'registered');
      assert.equal(both[0].body.agent.version,1);
      assert.equal(both[0].body.commercialSalesEnabled,false);
      assert.equal(both[0].body.payoutEnabled,false);
      assert.equal(both[0].body.networkActivated,false);
      assert.equal((await send(manager.cookie,{...registration,label:'Changed label'})).status,409);
      assert.equal((await send(manager.cookie,{...registration,requestId:randomUUID()})).status,409);
      const suspend={requestId:randomUUID(),code:registration.code,action:'suspend',expectedVersion:1};
      const suspended=await send(manager.cookie,suspend);
      assert.equal(suspended.status,201,JSON.stringify(suspended.body));
      assert.equal(suspended.body.agent.status,'suspended');
      assert.equal(suspended.body.agent.version,2);
      assert.equal((await send(manager.cookie,suspend)).status,200);
      const reinstate={requestId:randomUUID(),code:registration.code,action:'reinstate',expectedVersion:2};
      assert.equal((await send(manager.cookie,{...reinstate,expectedVersion:1})).status,409);
      const restored=await send(manager.cookie,reinstate);
      assert.equal(restored.status,201,JSON.stringify(restored.body));
      assert.equal(restored.body.agent.status,'registered');
      assert.equal(restored.body.agent.version,3);
      const listed=await request(agents,{cookie:viewer.cookie});
      assert.equal(listed.status,200,JSON.stringify(listed.body));
      assert.equal(listed.body.agents.length,1);
      assert.equal(listed.body.agents[0].version,3);
      assert.doesNotMatch(JSON.stringify(listed.body),/actorId|requestId|tokenHash|sessionHash/);
      assert.equal((await request('/api/console/organizations/'+orgTwo+'/voucher-agents',{cookie:manager.cookie})).status,403);
      assert.equal((await request(agents,{cookie:outsider.cookie})).status,403);
      const events=await pool.query("SELECT count(*)::int AS n FROM wifi_voucher_agent_events WHERE agent_id=$1",[restored.body.agent.id]);
      assert.equal(events.rows[0].n,3);
      const audited=await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action LIKE 'console.voucher.agent.%'",[restored.body.agent.id]);
      assert.equal(audited.rows[0].n,3);
      await assert.rejects(pool.query("UPDATE wifi_voucher_agents SET display_label='Altered' WHERE id=$1",[restored.body.agent.id]),e=>e.code==='23514');
      const stock=path+'/'+responses[0].body.id+'/stock';
      const reserve={requestId:randomUUID(),allocationId:randomUUID(),action:'reserve',expectedVersion:0,agentId:restored.body.agent.id,quantity:2};
      const stockAct=(cookie,data,includeOrigin=true)=>request(stock,{method:'POST',cookie,data,includeOrigin});
      assert.equal((await stockAct(viewer.cookie,reserve)).status,403);
      assert.equal((await stockAct(manager.cookie,reserve,false)).status,403);
      const competing={...reserve,requestId:randomUUID(),allocationId:randomUUID()};
      const reservations=await Promise.all([stockAct(manager.cookie,reserve),stockAct(manager.cookie,competing)]);
      assert.deepEqual(reservations.map(r=>r.status).sort(),[201,409],JSON.stringify(reservations));
      const winner=reservations[0].status===201?reserve:competing;
      const retryStock=await stockAct(manager.cookie,winner);
      assert.equal(retryStock.status,200);
      assert.equal(retryStock.body.replayed,true);
      const over={...reserve,requestId:randomUUID(),allocationId:randomUUID(),expectedVersion:1};
      assert.equal((await stockAct(manager.cookie,over)).status,409);
      const mark={requestId:randomUUID(),allocationId:winner.allocationId,action:'mark_uncertain',expectedVersion:1};
      const uncertainStock=await stockAct(manager.cookie,mark);
      assert.equal(uncertainStock.status,201,JSON.stringify(uncertainStock.body));
      assert.equal(uncertainStock.body.state,'uncertain');
      assert.equal((await stockAct(manager.cookie,{...mark,requestId:randomUUID(),action:'release',expectedVersion:2})).status,409);
      const retirement=await stockAct(manager.cookie,{...mark,requestId:randomUUID(),action:'retire',expectedVersion:2});
      assert.equal(retirement.status,201,JSON.stringify(retirement.body));
      const summary=await request(stock,{cookie:viewer.cookie});
      assert.equal(summary.status,200,JSON.stringify(summary.body));
      assert.equal(summary.body.approvedQuantity,3);
      assert.equal(summary.body.available,1);
      assert.equal(summary.body.retired,2);
      assert.equal(summary.body.version,3);
      assert.equal(summary.body.allocationCount,1);
      assert.equal(summary.body.historyLimit,50);
      assert.equal(summary.body.agentLimit,50);
      assert.deepEqual(summary.body.allocations,[{id:winner.allocationId,quantity:2,agentCode:'ACCRA-001',agentLabel:'Accra market kiosk',state:'retired',latestVersion:3}]);
      assert.ok(summary.body.eligibleAgents.some(agent=>agent.id===restored.body.agent.id));
      assert.deepEqual(Object.keys(summary.body.allocations[0]).sort(),['agentCode','agentLabel','id','latestVersion','quantity','state'].sort());
      assert.ok(summary.body.eligibleAgents.every(agent=>Object.keys(agent).sort().join(',')==='code,id,label'));

      for(const flag of ['voucherIssued','deliveryPerformed','paymentVerified','networkActivated'])assert.equal(summary.body[flag],false);
      assert.equal((await request(stock,{cookie:outsider.cookie})).status,403);
      const stockAudit=await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action LIKE 'console.voucher.stock.%'",[winner.allocationId]);
      assert.equal(stockAudit.rows[0].n,3);
      await assert.rejects(pool.query('DELETE FROM wifi_voucher_stock_events WHERE allocation_id=$1',[winner.allocationId]),e=>e.code==='23514');



    }

    // Administrator-only, non-mutating observation of the disposable
    // provisioning outbox. Partner managers and viewers must not see it.
    const diagnosticPath = '/api/console/provisioning-diagnostics';
    assert.equal((await request(diagnosticPath, { cookie: manager.cookie })).status, 403);
    assert.equal((await request(diagnosticPath, { cookie: viewer.cookie })).status, 403);
    assert.equal((await request(diagnosticPath, { cookie: outsider.cookie })).status, 403);
    const initialDiagnostic = await request(diagnosticPath, { cookie: admin.cookie });
    assert.equal(initialDiagnostic.status, 200, JSON.stringify(initialDiagnostic.body));
    assert.equal(initialDiagnostic.body.testOnly, true);
    assert.equal(initialDiagnostic.body.readOnly, true);
    assert.equal(initialDiagnostic.body.commercialActivationEnabled, false);
    assert.equal(initialDiagnostic.body.limit, 40);

    // Disposable database fixtures only. Neither paid status nor mock ACK
    // is evidence of real payment or eSIM activation.
    const diagnosticSupplierId = randomUUID();
    const diagnosticPlanId = randomUUID();
    const diagnosticSuffix = randomUUID().replaceAll('-', '');
    await pool.query(
      `INSERT INTO suppliers(id,supplier_kind,display_name,status)
       VALUES($1,'esim',$2,'sandbox')`,
      [diagnosticSupplierId,'CI diagnostics '+diagnosticSuffix],
    );
    await pool.query(
      `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
       VALUES ($1,$2,'Internal diagnostics fixture','esim',100,3600,$3)`,
      [diagnosticPlanId,'diagnostic-'+diagnosticSuffix,diagnosticSupplierId],
    );
    const diagnosticOutboxes = [];
    for (const suffixLabel of ['stale','review']) {
      const orderId = randomUUID();
      const operationId = randomUUID();
      const outboxId = randomUUID();
      await pool.query(
        `INSERT INTO orders(id,customer_id,plan_id,idempotency_key,status,
           price_snapshot_pesewas,total_pesewas)
         VALUES ($1,$2,$3,$4,'paid',100,100)`,
        [orderId,admin.id,diagnosticPlanId,'diag-'+suffixLabel+'-'+diagnosticSuffix],
      );
      await addAllCiPaymentStages(pool,orderId);
      await pool.query(
        `INSERT INTO provider_operations(id,order_id,supplier_id,operation_kind,idempotency_key)
         VALUES ($1,$2,$3,'provision',$4)`,
        [operationId,orderId,diagnosticSupplierId,'diag-op-'+suffixLabel+'-'+diagnosticSuffix],
      );
      await pool.query(
        `INSERT INTO outbox_messages(id,aggregate_type,aggregate_id,event_type,payload)
         VALUES ($1,'provider_operation',$2,'esim.provision.requested','{}'::jsonb)`,
        [outboxId,operationId],
      );
      diagnosticOutboxes.push({outboxId,operationId,orderId});
    }
    const staleLeaseToken = randomUUID();
    await pool.query(
      `UPDATE outbox_messages SET state='leased',lease_token=$2,
        leased_until=now()-interval '60 seconds',delivery_attempts=1 WHERE id=$1`,
      [diagnosticOutboxes[0].outboxId,staleLeaseToken],
    );
    const reviewLeaseToken = randomUUID();
    await pool.query(
      `UPDATE outbox_messages SET state='leased',lease_token=$2,
        leased_until=now()+interval '90 seconds',delivery_attempts=1 WHERE id=$1`,
      [diagnosticOutboxes[1].outboxId,reviewLeaseToken],
    );
    await pool.query(
      `INSERT INTO sandbox_esim_resolution_events
         (outbox_id,operation_id,lease_token,simulation_result,reason_code)
       VALUES ($1,$2,$3,'mock_ack','CI_MOCK_ACK')`,
      [diagnosticOutboxes[1].outboxId,diagnosticOutboxes[1].operationId,reviewLeaseToken],
    );
    await pool.query(
      `UPDATE outbox_messages SET state='dead_letter',lease_token=NULL,
         leased_until=NULL,last_error_code='CI_MOCK_ACK' WHERE id=$1`,
      [diagnosticOutboxes[1].outboxId],
    );
    await pool.query(
      `UPDATE provider_operations SET state='ambiguous' WHERE id=$1`,
      [diagnosticOutboxes[1].operationId],
    );

    const diagnostic = await request(diagnosticPath, { cookie: admin.cookie });
    assert.equal(diagnostic.status, 200, JSON.stringify(diagnostic.body));
    assert.ok(diagnostic.body.summary.expiredLeases >= 1);
    assert.ok(diagnostic.body.summary.deadLetter >= 1);
    assert.ok(diagnostic.body.summary.ambiguous >= 1);
    const staleRecord = diagnostic.body.records.find(
      record => record.outboxId === diagnosticOutboxes[0].outboxId);
    const reviewRecord = diagnostic.body.records.find(
      record => record.outboxId === diagnosticOutboxes[1].outboxId);
    assert.equal(staleRecord.attention,'stale_lease');
    assert.equal(reviewRecord.attention,'manual_review');
    assert.equal(reviewRecord.simulationResult,'mock_ack');
    assert.equal(reviewRecord.reasonCode,'CI_MOCK_ACK');
    const serializedDiagnostic = JSON.stringify(diagnostic.body);
    assert.doesNotMatch(serializedDiagnostic,
      /supplier_reference|encrypted_activation_data|lease_token|token_hash|activationCode|idempotencyKey|customerId|orderId/i);
    // The endpoint deliberately exposes GET only: no dispatch or retry action.
    const unsupportedMutation = await fetch(new URL(diagnosticPath,origin), {
      method:'POST',
      headers:{
        Origin:origin, Cookie:admin.cookie, 'Content-Type':'application/json',
      },
      body:JSON.stringify({action:'retry',outboxId:reviewRecord.outboxId}),
    });
    assert.equal(unsupportedMutation.status,405);

    // Platform-admin-only, append-only human triage: no remote calls,
    // no external status confirmation and no automatic retries.
    const triagePath = diagnosticPath + '/' + staleRecord.outboxId + '/reviews';
    const triagePayload = {
      action:'investigating', reasonCode:'CI_STALE_LEASE',
      expectedVersion:0, requestId:randomUUID(),
    };
    assert.equal((await request(triagePath,{
      method:'POST',cookie:manager.cookie,data:triagePayload,
    })).status,403);
    assert.equal((await request(triagePath,{
      method:'POST',cookie:viewer.cookie,data:triagePayload,
    })).status,403);
    assert.equal((await request(triagePath,{
      method:'POST',cookie:admin.cookie,data:triagePayload,includeOrigin:false,
    })).status,403);
    const secretPayload = await request(triagePath,{
      method:'POST',cookie:admin.cookie,
      data:{...triagePayload,activationCode:'DO_NOT_SAVE'},
    });
    assert.equal(secretPayload.status,400);

    const firstTriage = await request(triagePath,{
      method:'POST',cookie:admin.cookie,data:triagePayload,
    });
    assert.equal(firstTriage.status,201,JSON.stringify(firstTriage.body));
    assert.equal(firstTriage.body.review.version,1);
    assert.equal(firstTriage.body.review.action,'investigating');
    assert.equal(firstTriage.body.review.reasonCode,'CI_STALE_LEASE');
    assert.equal(firstTriage.body.replayed,false);
    assert.equal(firstTriage.body.externalProviderContacted,false);
    assert.equal(firstTriage.body.retryScheduled,false);
    assert.equal(firstTriage.body.entitlementIssued,false);
    assert.equal(firstTriage.body.paymentCaptured,false);

    const replayTriage = await request(triagePath,{
      method:'POST',cookie:admin.cookie,data:triagePayload,
    });
    assert.equal(replayTriage.status,200);
    assert.equal(replayTriage.body.replayed,true);
    assert.equal(replayTriage.body.review.id,firstTriage.body.review.id);
    assert.equal((await request(triagePath,{
      method:'POST',cookie:admin.cookie,
      data:{...triagePayload,action:'escalated'},
    })).status,409);
    assert.equal((await request(triagePath,{
      method:'POST',cookie:admin.cookie,
      data:{...triagePayload,requestId:randomUUID()},
    })).status,409);

    const secondTriage=await request(triagePath,{
      method:'POST',cookie:admin.cookie,data:{
        action:'escalated',reasonCode:'CI_UNCONFIRMED',
        expectedVersion:1,requestId:randomUUID(),
      },
    });
    assert.equal(secondTriage.status,201,JSON.stringify(secondTriage.body));
    assert.equal(secondTriage.body.review.version,2);
    const recentTriage=await request(diagnosticPath,{cookie:admin.cookie});
    const triaged=recentTriage.body.records.find(
      row=>row.outboxId===staleRecord.outboxId);
    assert.equal(triaged.triageAction,'escalated');
    assert.equal(triaged.triageReason,'CI_UNCONFIRMED');
    assert.equal(triaged.triageVersion,2);
    assert.match(triaged.triageRecordedAt,/^20\d{2}-/);

    // The database independently refuses unauthorized actors and any
    // retroactive rewrite/deletion of prior investigation decisions.
    await assert.rejects(pool.query(
      `INSERT INTO sandbox_esim_triage_events
        (outbox_id,actor_id,request_id,version,action,reason_code)
       VALUES ($1,$2,$3,3,'on_hold','CI_OPERATOR_FOLLOWUP')`,
      [staleRecord.outboxId,manager.id,randomUUID()],
    ),error=>error.code==='23514');
    await assert.rejects(pool.query(
      "UPDATE sandbox_esim_triage_events SET action='on_hold' WHERE id=$1",
      [firstTriage.body.review.id],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      'DELETE FROM sandbox_esim_triage_events WHERE id=$1',
      [firstTriage.body.review.id],
    ),error=>error.code==='55000');
    const triageReviewCount=await pool.query(
      'SELECT count(*)::int AS count FROM sandbox_esim_triage_events WHERE outbox_id=$1',
      [staleRecord.outboxId],
    );
    assert.equal(triageReviewCount.rows[0].count,2);
    const queueUnchanged=await pool.query(
      'SELECT state,delivery_attempts FROM outbox_messages WHERE id=$1',
      [staleRecord.outboxId],
    );
    assert.equal(queueUnchanged.rows[0].state,'leased');
    assert.equal(queueUnchanged.rows[0].delivery_attempts,1);
    const noIssuedEntitlements=await pool.query(
      'SELECT count(*)::int AS count FROM entitlements WHERE order_id=ANY($1::uuid[])',
      [diagnosticOutboxes.map((row)=>row.orderId)],
    );
    assert.equal(noIssuedEntitlements.rows[0].count,0);

    const managerOrganizations = await request('/api/console/organizations', { cookie: manager.cookie });
    assert.equal(managerOrganizations.status, 200);
    assert.deepEqual(managerOrganizations.body.organizations.map((o) => o.id), [orgOne]);
    assert.equal(managerOrganizations.body.organizations[0].role, 'partner_admin');
    const viewerOrganizations = await request('/api/console/organizations', { cookie: viewer.cookie });
    assert.deepEqual(viewerOrganizations.body.organizations.map((o) => o.id), [orgOne]);
    assert.equal(viewerOrganizations.body.organizations[0].role, 'partner_viewer');

    assert.equal((await request(memberPath(orgOne), { cookie: viewer.cookie })).status, 403);
    assert.equal((await request(memberPath(orgTwo), { cookie: manager.cookie })).status, 403);
    assert.equal((await setMember(manager.cookie, orgTwo, outsider.email, 'partner_viewer')).status, 403);
    assert.equal((await setMember(manager.cookie, orgOne, outsider.email, 'partner_admin')).status, 403);
    assert.equal((await setMember(manager.cookie, orgOne, manager.email, 'partner_viewer')).status, 403);
    assert.equal((await setMember(viewer.cookie, orgOne, outsider.email, 'partner_viewer')).status, 403);
    assert.equal((await setMember(admin.cookie, orgOne, outsider.email, 'platform_admin')).status, 400);
    assert.equal((await request('/api/console/organizations', {
      method: 'POST', cookie: manager.cookie, data: createInput,
    })).status, 403);

    const limitedViewer = await setMember(manager.cookie, orgOne, outsider.email, 'partner_viewer');
    assert.equal(limitedViewer.status, 200);
    assert.equal(limitedViewer.body.member.role, 'partner_viewer');
    const outsiderOrganizations = await request('/api/console/organizations', { cookie: outsider.cookie });
    assert.deepEqual(outsiderOrganizations.body.organizations.map((o) => o.id), [orgOne]);
    const members = await request(memberPath(orgOne), { cookie: manager.cookie });
    assert.equal(members.status, 200);
    assert.equal(members.body.members.length, 3);

    const revokeMember = async (cookie, orgId, memberId, includeOrigin = true) =>
      await request(memberPath(orgId)+'/'+memberId, {
        method: 'DELETE', cookie, includeOrigin,
      });

    assert.equal((await revokeMember(viewer.cookie,orgOne,manager.id)).status,403);
    assert.equal((await revokeMember(manager.cookie,orgTwo,viewer.id)).status,403);
    assert.equal((await revokeMember(manager.cookie,orgOne,manager.id)).status,403);
    assert.equal((await revokeMember(manager.cookie,orgOne,viewer.id,false)).status,403);
    const revokedViewer = await revokeMember(manager.cookie,orgOne,viewer.id);
    assert.equal(revokedViewer.status,200,JSON.stringify(revokedViewer.body));
    assert.equal(revokedViewer.body.member.status,'suspended');
    assert.equal(revokedViewer.body.member.alreadyRevoked,false);
    assert.equal((await revokeMember(manager.cookie,orgOne,viewer.id)).body.member.alreadyRevoked,true,
      'A repeat revocation must be idempotent, not create a second audit action.');
    assert.equal((await request('/api/console/self',{cookie:viewer.cookie})).status,403);
    assert.equal((await request('/api/console/organizations',{cookie:viewer.cookie})).status,403);
    const suspendedRoster = await request(memberPath(orgOne),{cookie:manager.cookie});
    assert.equal(suspendedRoster.body.members.find(m=>m.customerId===viewer.id).status,'suspended');

    const restoredViewer = await setMember(admin.cookie,orgOne,viewer.email,'partner_viewer');
    assert.equal(restoredViewer.status,200);
    assert.equal((await request('/api/console/self',{cookie:viewer.cookie})).status,200);
    assert.equal((await request('/api/console/organizations',{cookie:viewer.cookie})).body.organizations.length,1);

    const removedManager = await revokeMember(admin.cookie,orgOne,manager.id);
    assert.equal(removedManager.status,200);
    assert.equal(removedManager.body.member.role,'partner_admin');
    assert.equal((await request('/api/console/self',{cookie:manager.cookie})).status,403);
    assert.equal((await setMember(manager.cookie,orgOne,outsider.email,'partner_viewer')).status,403);
    assert.equal((await request(memberPath(orgOne),{cookie:manager.cookie})).status,403);
    assert.equal((await setMember(admin.cookie,orgOne,manager.email,'partner_admin')).status,200);
    assert.equal((await request('/api/console/self',{cookie:manager.cookie})).status,200);
    assert.equal((await revokeMember(manager.cookie,orgOne,randomUUID())).status,404);
    assert.equal((await revokeMember(admin.cookie,orgOne,randomUUID())).status,404);
    assert.equal((await revokeMember(manager.cookie,orgOne,admin.id)).status,404);

    const revokedAudit = await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='console.member.revoke'",
      [orgOne],
    );
    assert.equal(revokedAudit.rows[0].count,2);

    const noPrivilege = await pool.query('SELECT count(*)::int AS value FROM platform_staff WHERE customer_id=$1', [manager.id]);
    assert.equal(noPrivilege.rows[0].value, 0);
    const orgState = await pool.query('SELECT status FROM organizations WHERE id = ANY($1::uuid[])', [[orgOne,orgTwo]]);
    assert.deepEqual(orgState.rows.map((r) => r.status), ['pending','pending']);
    const siteRows = await pool.query('SELECT count(*)::int AS value FROM sites WHERE partner_organization_id=$1', [orgOne]);
    assert.equal(siteRows.rows[0].value, 0);

    // Protected Wi-Fi pilot inventory: partner viewers may only read their own
    // organization's records; administrators may only create pending/proposed.
    const sitesPath = (orgId) => '/api/console/organizations/' + orgId + '/sites';
    const gatewayPath = (orgId,siteId) => sitesPath(orgId)+'/'+siteId+'/gateways';
    const firstSiteData = {
      name:'Accra Central Pilot '+suffix.slice(0,8),
      addressText:'23 Independence Avenue, Accra, Ghana',
      region:'Greater Accra',countryCode:'GH',
      latitude:5.5571001,longitude:-0.1922001,
      siteKind:'market',proposedBackhaul:'fibre',proposedPower:'grid_battery',estimatedPeakUsers:250,
      approvalStatus:'approved',status:'active',networkActivated:true,
    };
    assert.equal((await request(sitesPath(orgOne))).status,401);
    assert.equal((await request(sitesPath(orgTwo),{cookie:manager.cookie})).status,403);
    assert.equal((await request(sitesPath(orgTwo),{cookie:viewer.cookie})).status,403);
    assert.equal((await request(sitesPath(orgOne),{
      method:'POST',cookie:viewer.cookie,data:firstSiteData,
    })).status,403);
    assert.equal((await request(sitesPath(orgTwo),{
      method:'POST',cookie:manager.cookie,data:firstSiteData,
    })).status,403);
    assert.equal((await request(sitesPath(orgOne),{
      method:'POST',cookie:manager.cookie,data:firstSiteData,includeOrigin:false,
    })).status,403);
    assert.equal((await request(sitesPath(orgOne),{
      method:'POST',cookie:manager.cookie,data:{...firstSiteData,latitude:91},
    })).status,400);
    assert.equal((await request(sitesPath(orgOne),{
      method:'POST',cookie:manager.cookie,data:{...firstSiteData,longitude:null},
    })).status,400);

    const siteCreated = await request(sitesPath(orgOne),{
      method:'POST',cookie:admin.cookie,data:firstSiteData,
    });
    assert.equal(siteCreated.status,201,JSON.stringify(siteCreated.body));
    assert.equal(siteCreated.body.site.approvalStatus,'pending');
    assert.equal(siteCreated.body.site.organizationId,orgOne);
    assert.equal(siteCreated.body.site.latitude,firstSiteData.latitude);
    assert.deepEqual(siteCreated.body.site.feasibility,{siteKind:'market',proposedBackhaul:'fibre',proposedPower:'grid_battery',estimatedPeakUsers:250});
    assert.equal(siteCreated.body.live,false);
    assert.equal(siteCreated.body.networkActivated,false);
    const siteOne=siteCreated.body.site.id;
    const anotherSite=await request(sitesPath(orgOne),{
      method:'POST',cookie:manager.cookie,data:{
        name:'Kumasi Proposed Pilot',addressText:'Adum New Market, Kumasi, Ghana',
        region:'Ashanti',countryCode:'GH',
      },
    });
    assert.equal(anotherSite.status,201,JSON.stringify(anotherSite.body));
    assert.equal(anotherSite.body.site.approvalStatus,'pending');

    const listViewer=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(listViewer.status,200,JSON.stringify(listViewer.body));
    assert.equal(listViewer.body.sites.length,2);
    assert.equal(listViewer.body.sites.every(s=>s.organizationId===orgOne),true);
    assert.equal(listViewer.body.sites.every(s=>s.approvalStatus==='pending'),true);
    assert.deepEqual(listViewer.body.sites.find(s=>s.id===siteOne).feasibility,siteCreated.body.site.feasibility);
    assert.equal(anotherSite.body.site.feasibility.estimatedPeakUsers,null);
    assert.equal(listViewer.body.live,false);
    const surveyPath=sitesPath(orgOne)+'/'+siteOne+'/survey';
    const surveyObservation={checkKey:'backhaul_feasibility',finding:'reported_suitable',expectedVersion:0,note:'Fibre backhaul proposed; contract not verified.'};
    assert.equal((await request(surveyPath,{method:'POST',cookie:viewer.cookie,data:surveyObservation})).status,403);
    const surveyCreated=await request(surveyPath,{method:'POST',cookie:manager.cookie,data:surveyObservation});
    assert.equal(surveyCreated.status,201,JSON.stringify(surveyCreated.body));
    assert.equal(surveyCreated.body.networkActivated,false);
    assert.equal((await request(surveyPath,{method:'POST',cookie:manager.cookie,data:surveyObservation})).status,409);
    const surveyList=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(surveyList.status,200);
    assert.equal(surveyList.body.sites.find(s=>s.id===siteOne).surveys[0].version,1);
    const emptyOtherOrg=await request(sitesPath(orgTwo),{cookie:admin.cookie});
    assert.equal(emptyOtherOrg.status,200);
    assert.equal(emptyOtherOrg.body.sites.length,0);

    const gatewayData={
      nasId:'lwc-acc-'+suffix,publicLabel:'Accra pilot router',
      gatewayType:'mikrotik',status:'active',credentialsIssued:true,
    };
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:viewer.cookie,data:gatewayData,
    })).status,403);
    assert.equal((await request(gatewayPath(orgTwo,siteOne),{
      method:'POST',cookie:manager.cookie,data:gatewayData,
    })).status,403);
    assert.equal((await request(gatewayPath(orgOne,randomUUID()),{
      method:'POST',cookie:manager.cookie,data:gatewayData,
    })).status,404);
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:manager.cookie,data:gatewayData,includeOrigin:false,
    })).status,403);
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:manager.cookie,data:{...gatewayData,nasId:'a b'},
    })).status,400);
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:manager.cookie,data:{...gatewayData,gatewayType:'cisco'},
    })).status,400);
    const gatewayCreated=await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:manager.cookie,data:gatewayData,
    });
    assert.equal(gatewayCreated.status,201,JSON.stringify(gatewayCreated.body));
    assert.equal(gatewayCreated.body.gateway.status,'proposed');
    assert.equal(gatewayCreated.body.gateway.gatewayType,'mikrotik');
    assert.equal(gatewayCreated.body.live,false);
    assert.equal(gatewayCreated.body.networkActivated,false);
    assert.equal(gatewayCreated.body.credentialsIssued,false);
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:admin.cookie,data:gatewayData,
    })).status,409,'Duplicate NAS IDs must be rejected.');

    const gatewayViewer=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(gatewayViewer.status,200,JSON.stringify(gatewayViewer.body));
    assert.equal(gatewayViewer.body.sites.find(s=>s.id===siteOne).gateways.length,1);
    assert.equal(gatewayViewer.body.sites.find(s=>s.id===siteOne).gateways[0].status,'proposed');
    const gatewayId=gatewayCreated.body.gateway.id;
    const hardwarePath=(orgId,sid,gid)=>gatewayPath(orgId,sid)+'/'+gid+'/hardware';
    const hardwareRecord=hardwarePath(orgOne,siteOne,gatewayId);
    const serial='RB'+suffix.replaceAll('-','').slice(0,14).toUpperCase();
    const hardwareLabel={
      model:'hAP ax3',serialNumber:serial,baseMac:'00:0c:42:00:be:4a',
      source:'device_label',expectedVersion:0,
      note:'Field technician copied the RouterBOARD serial and physical MAC from the sticker.',
    };
    const hardware=(cookie,data=hardwareLabel,path=hardwareRecord,includeOrigin=true)=>
      request(path,{method:'POST',cookie,data,includeOrigin});
    assert.equal((await hardware(undefined)).status,401);
    assert.equal((await hardware(viewer.cookie)).status,403);
    assert.equal((await hardware(outsider.cookie)).status,403);
    assert.equal((await hardware(manager.cookie,hardwareLabel,
      hardwarePath(orgTwo,siteOne,gatewayId))).status,403);
    assert.equal((await hardware(admin.cookie,hardwareLabel,
      hardwarePath(orgTwo,siteOne,gatewayId))).status,404);
    assert.equal((await hardware(manager.cookie,hardwareLabel,
      hardwarePath(orgOne,randomUUID(),gatewayId))).status,404);
    assert.equal((await hardware(manager.cookie,hardwareLabel,
      hardwarePath(orgOne,siteOne,randomUUID()))).status,404);
    assert.equal((await hardware(manager.cookie,hardwareLabel,hardwareRecord,false)).status,403);
    assert.equal((await hardware(manager.cookie,{...hardwareLabel,baseMac:'01:00:5e:00:00:01'})).status,400);
    assert.equal((await hardware(manager.cookie,{...hardwareLabel,
      note:'password: do-not-enter'})).status,400);
    assert.equal((await hardware(manager.cookie,{...hardwareLabel,expectedVersion:2})).status,409);
    const savedHardware=await hardware(manager.cookie);
    assert.equal(savedHardware.status,201,JSON.stringify(savedHardware.body));
    assert.equal(savedHardware.body.hardware.version,1);
    assert.equal(savedHardware.body.hardware.serialNumber,serial);
    assert.equal(savedHardware.body.hardware.baseMac,'00:0C:42:00:BE:4A');
    assert.equal(savedHardware.body.hardware.reportedOnly,true);
    assert.equal(savedHardware.body.hardware.identityVerified,false);
    assert.equal(savedHardware.body.gatewayPaired,false);
    assert.equal(savedHardware.body.credentialsIssued,false);
    assert.equal(savedHardware.body.networkActivated,false);
    assert.equal((await hardware(manager.cookie)).status,409);
    const sameHardware=await hardware(manager.cookie,{...hardwareLabel,expectedVersion:1});
    assert.equal(sameHardware.status,200);
    assert.equal(sameHardware.body.unchanged,true);
    const corrected=await hardware(manager.cookie,{...hardwareLabel,expectedVersion:1,
      model:'hAP ax2',source:'routerboard_screen',
      note:'Operator retested and corrected the hardware model from the RouterOS screen.'});
    assert.equal(corrected.status,201,JSON.stringify(corrected.body));
    assert.equal(corrected.body.hardware.version,2);
    assert.equal(corrected.body.hardware.model,'hAP ax2');
    const visibleHardware=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(visibleHardware.status,200);
    const gatewayHardware=visibleHardware.body.sites.find(s=>s.id===siteOne).gateways[0];
    assert.equal(gatewayHardware.hardware.version,2);
    assert.equal(gatewayHardware.hardware.identityVerified,false);
    assert.equal(gatewayHardware.status,'proposed');
    assert.equal((await request(sitesPath(orgTwo),{cookie:admin.cookie})).body.sites.length,0);
    const hardwareAudit=await pool.query(
      'SELECT count(*)::int AS n FROM gateway_hardware_inventory_events WHERE gateway_id=$1',
      [gatewayId]);
    assert.equal(hardwareAudit.rows[0].n,2);
    await assert.rejects(pool.query(
      'DELETE FROM gateway_hardware_inventory_events WHERE gateway_id=$1',[gatewayId]),
      e=>e.code==='55000');
    await assert.rejects(pool.query(
      "UPDATE gateway_hardware_inventory_events SET model='test' WHERE gateway_id=$1",
      [gatewayId]),e=>e.code==='55000');

    // Global UNIQUE constraints prevent a second proposed gateway from
    // claiming the same serial or interface MAC, even across organizations.
    const anotherGateway=await pool.query(
      "INSERT INTO gateways(site_id,gateway_type,radius_nas_id,public_label,status) VALUES ($1,'mikrotik',$2,'Duplicate hardware fixture','proposed') RETURNING id",
      [anotherSite.body.site.id,'test-unique-'+randomUUID()]);
    const fixtureGatewayId=anotherGateway.rows[0].id;
    for(const conflict of [
      {serial_number:serial,base_mac:'00:0C:42:00:BE:4B'},
      {serial_number:'OTHER'+suffix.replaceAll('-','').slice(0,10).toUpperCase(),
       base_mac:'00:0C:42:00:BE:4A'},
    ]){
      await assert.rejects(pool.query(
        `INSERT INTO gateway_hardware_inventory
          (gateway_id,site_id,organization_id,model,serial_number,base_mac,version,reported_by)
         VALUES($1,$2,$3,'hAP ax3',$4,$5,1,$6)`,
        [fixtureGatewayId,anotherSite.body.site.id,orgOne,
          conflict.serial_number,conflict.base_mac,manager.id]),
        e=>e.code==='23505');
    }

    const fieldPath=(orgId,sid,gid)=>gatewayPath(orgId,sid)+'/'+gid+'/field-checks';
    const checkedField=fieldPath(orgOne,siteOne,gatewayId);
    const observation={
      checkKey:'guest_isolation',reportedStatus:'reported_pass',expectedVersion:0,
      note:'Guest isolation was reported as passed by the installation technician in a lab observation.',
    };
    const report=(cookie, data=observation, path=checkedField,includeOrigin=true)=>
      request(path,{method:'POST',cookie,data,includeOrigin});
    assert.equal((await report(undefined)).status,401);
    assert.equal((await report(viewer.cookie)).status,403);
    assert.equal((await report(outsider.cookie)).status,403);
    assert.equal((await report(manager.cookie,observation,fieldPath(orgTwo,siteOne,gatewayId))).status,403);
    assert.equal((await report(admin.cookie,observation,fieldPath(orgTwo,siteOne,gatewayId))).status,404);
    assert.equal((await report(manager.cookie,observation,fieldPath(orgOne,randomUUID(),gatewayId))).status,404);
    assert.equal((await report(manager.cookie,observation,fieldPath(orgOne,siteOne,randomUUID()))).status,404);
    assert.equal((await report(manager.cookie,observation,checkedField,false)).status,403);
    assert.equal((await report(manager.cookie,{...observation,reportedStatus:'certified'})).status,400);
    assert.equal((await report(manager.cookie,{...observation,expectedVersion:3})).status,409);
    assert.equal((await report(manager.cookie,{...observation,checkKey:'router_activation'})).status,400);
    assert.equal((await report(manager.cookie,{...observation,note:'password: do-not-store-credentials'})).status,400);
    const firstField=await report(manager.cookie);
    assert.equal(firstField.status,201,JSON.stringify(firstField.body));
    assert.equal(firstField.body.check.version,1);
    assert.equal(firstField.body.check.reportedStatus,'reported_pass');
    assert.equal(firstField.body.live,false);
    assert.equal(firstField.body.gatewayPaired,false);
    assert.equal(firstField.body.validatedByPlatform,false);
    assert.equal((await report(manager.cookie)).status,409,'Stale version must not create another event.');
    const sameField=await report(manager.cookie,{...observation,expectedVersion:1});
    assert.equal(sameField.status,200);
    assert.equal(sameField.body.unchanged,true);
    assert.equal(sameField.body.check.version,1);
    const updated=await report(manager.cookie,{...observation,expectedVersion:1,
      reportedStatus:'reported_fail',
      note:'The technician retested guest isolation and reported a failed connectivity boundary.'});
    assert.equal(updated.status,201);
    assert.equal(updated.body.check.version,2);
    assert.equal(updated.body.check.reportedStatus,'reported_fail');
    const afterField=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    const fieldGateway=afterField.body.sites.find(s=>s.id===siteOne).gateways[0];
    assert.equal(fieldGateway.fieldChecks.length,1);
    assert.equal(fieldGateway.fieldChecks[0].version,2);
    assert.equal(fieldGateway.fieldChecks[0].reportedStatus,'reported_fail');
    assert.equal(fieldGateway.status,'proposed');
    const foreignField=await request(sitesPath(orgTwo),{cookie:admin.cookie});
    assert.equal(foreignField.body.sites.length,0);
    const eventHistory=await pool.query(
      'SELECT count(*)::int AS count FROM gateway_field_check_events WHERE gateway_id=$1',[gatewayId]);
    assert.equal(eventHistory.rows[0].count,2);
    await assert.rejects(pool.query(
      'DELETE FROM gateway_field_check_events WHERE gateway_id=$1',[gatewayId]),
      error=>error.code==='55000');
    await assert.rejects(pool.query(
      "UPDATE gateway_field_check_events SET reported_status='not_tested' WHERE gateway_id=$1",
      [gatewayId]),error=>error.code==='55000');
    const fieldAudits=await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='console.gateway.field_report'",
      [orgOne]);
    assert.equal(fieldAudits.rows[0].count,2);
    // Platform-only field-survey review; approval is documentation-only.
    // It MUST NOT activate an unpaired MikroTik gateway or issue credentials.
    const reviewPath=(orgId,sid)=>sitesPath(orgId)+'/'+sid+'/review';
    const reviewNote='Physical location, power and installation access checked by platform team.';
    const review=(cookie,orgId,sid,expectedStatus,status,note=reviewNote,includeOrigin=true)=>
      request(reviewPath(orgId,sid),{
        method:'PATCH',cookie,data:{expectedStatus,status,note},includeOrigin,
      });
    assert.equal((await review(undefined,orgOne,siteOne,'pending','approved')).status,401);
    assert.equal((await review(viewer.cookie,orgOne,siteOne,'pending','approved')).status,403);
    assert.equal((await review(manager.cookie,orgOne,siteOne,'pending','approved')).status,403);
    assert.equal((await review(admin.cookie,orgTwo,siteOne,'pending','approved')).status,404);
    assert.equal((await review(admin.cookie,orgOne,siteOne,'pending','approved',reviewNote,false)).status,403);
    assert.equal((await review(admin.cookie,orgOne,siteOne,'pending','approved','short')).status,400);
    assert.equal((await review(admin.cookie,orgOne,siteOne,'suspended','approved')).status,409);
    assert.equal((await review(admin.cookie,orgOne,siteOne,'pending','active')).status,400);

    const approvedReview=await review(admin.cookie,orgOne,siteOne,'pending','approved');
    assert.equal(approvedReview.status,200,JSON.stringify(approvedReview.body));
    assert.equal(approvedReview.body.site.approvalStatus,'approved');
    assert.equal(approvedReview.body.site.reviewVersion,1);
    assert.equal(approvedReview.body.site.reviewNote,reviewNote);
    assert.equal(approvedReview.body.documentationOnly,true);
    assert.equal(approvedReview.body.live,false);
    assert.equal(approvedReview.body.gatewayPaired,false);
    assert.equal(approvedReview.body.networkActivated,false);
    assert.equal(approvedReview.body.entitlementIssued,false);
    assert.equal((await review(admin.cookie,orgOne,siteOne,'pending','suspended')).status,409);
    const duplicateReview=await review(admin.cookie,orgOne,siteOne,'approved','approved');
    assert.equal(duplicateReview.status,200);
    assert.equal(duplicateReview.body.unchanged,true);
    assert.equal(duplicateReview.body.site.reviewVersion,1);

    const afterApproval=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(afterApproval.status,200,JSON.stringify(afterApproval.body));
    const approvedSite=afterApproval.body.sites.find(site=>site.id===siteOne);
    assert.equal(approvedSite.approvalStatus,'approved');
    assert.equal(approvedSite.reviewHistory.length,1);
    assert.equal(approvedSite.reviewHistory[0].newStatus,'approved');
    assert.equal(approvedSite.gateways[0].status,'proposed');

    // Only the platform can review a versioned snapshot of the five
    // self-reported checks. This NEVER pairs or authorizes the gateway.
    const checklistPath=(orgId,sid,gid)=>fieldPath(orgId,sid,gid).replace('/field-checks','/checklist-review');
    const gateReviewPath=checklistPath(orgOne,siteOne,gatewayId);
    const checklistNote='Platform reviewer assessed reported pilot installation records; no physical device was authenticated.';
    const checklist=(cookie,data,path=gateReviewPath,includeOrigin=true)=>request(path,{
      method:'POST',cookie,includeOrigin,data,
    });
    const reviewInput={decision:'accepted',expectedVersion:0,note:checklistNote};
    assert.equal((await checklist(undefined,reviewInput)).status,401);
    assert.equal((await checklist(viewer.cookie,reviewInput)).status,403);
    assert.equal((await checklist(manager.cookie,reviewInput)).status,403);
    assert.equal((await checklist(admin.cookie,reviewInput,checklistPath(orgTwo,siteOne,gatewayId))).status,404);
    assert.equal((await checklist(admin.cookie,reviewInput,gateReviewPath,false)).status,403);
    assert.equal((await checklist(admin.cookie,{...reviewInput,decision:'certified'})).status,400);
    assert.equal((await checklist(admin.cookie,{...reviewInput,note:'short'})).status,400);
    assert.equal((await checklist(admin.cookie,reviewInput)).status,409,
      'Incomplete or failed checklist reports must not be accepted.');

    const rejectedChecklist=await checklist(admin.cookie,{...reviewInput,
      decision:'rejected',note:'Missing or unsuccessful self-reported evidence prevents document approval.'});
    assert.equal(rejectedChecklist.status,201,JSON.stringify(rejectedChecklist.body));
    assert.equal(rejectedChecklist.body.review.version,1);
    assert.equal(rejectedChecklist.body.documentationOnly,true);
    assert.equal(rejectedChecklist.body.hardwareVerified,false);
    assert.equal(rejectedChecklist.body.gatewayPaired,false);
    assert.equal(rejectedChecklist.body.networkActivated,false);
    assert.equal(rejectedChecklist.body.credentialsIssued,false);
    assert.equal((await checklist(admin.cookie,{...reviewInput,
      decision:'rejected',note:'Missing or unsuccessful self-reported evidence prevents document approval.',
      expectedVersion:1})).body.unchanged,true);
    assert.equal((await checklist(admin.cookie,{...reviewInput,expectedVersion:0})).status,409);

    for (const checkKey of ['physical_installation','power_backup','guest_isolation',
      'radius_lab','traffic_lab']) {
      const expectedVersion=checkKey==='guest_isolation'?2:0;
      const result=await report(manager.cookie,{checkKey,reportedStatus:'reported_pass',
        expectedVersion,note:'Technician reported the '+checkKey.replaceAll('_',' ')+' check as passed in the laboratory.'});
      assert.equal(result.status,201,JSON.stringify(result.body));
    }
    const acceptance=await checklist(admin.cookie,{...reviewInput,expectedVersion:1});
    assert.equal(acceptance.status,201,JSON.stringify(acceptance.body));
    assert.equal(acceptance.body.review.decision,'accepted');
    assert.equal(acceptance.body.review.version,2);
    assert.equal(acceptance.body.review.current,true);
    assert.equal(acceptance.body.review.hardwareVerified,false);
    assert.equal(acceptance.body.gatewayPaired,false);
    const repeatedAcceptance=await checklist(admin.cookie,{...reviewInput,expectedVersion:2});
    assert.equal(repeatedAcceptance.status,200);
    assert.equal(repeatedAcceptance.body.unchanged,true);

    // LAB-ONLY key proof: cryptographic possession of a software private key,
    // not proof that the actual MikroTik router owns the private key.
    const keyPair=generateKeyPairSync('ed25519');
    const badKeyPair=generateKeyPairSync('ed25519');
    const publicKeySpkiBase64=keyPair.publicKey.export({
      format:'der',type:'spki',
    }).toString('base64');
    const challengeRoute=(orgId,sid,gid)=>gatewayPath(orgId,sid)
      +'/'+gid+'/lab-key-challenge';
    const proofRoute=(orgId,sid,gid)=>gatewayPath(orgId,sid)
      +'/'+gid+'/lab-key-proof';
    const keyIssuePayload={publicKeySpkiBase64,
      expectedHardwareVersion:2,expectedChecklistVersion:2};
    const issue=(cookie,data=keyIssuePayload,
      path=challengeRoute(orgOne,siteOne,gatewayId),includeOrigin=true)=>request(path,{
        method:'POST',cookie,data,includeOrigin,
      });
    assert.equal((await issue(undefined)).status,401);
    assert.equal((await issue(viewer.cookie)).status,403);
    assert.equal((await issue(manager.cookie)).status,403);
    assert.equal((await issue(admin.cookie,keyIssuePayload,
      challengeRoute(orgTwo,siteOne,gatewayId))).status,404);
    assert.equal((await issue(admin.cookie,keyIssuePayload,
      challengeRoute(orgOne,randomUUID(),gatewayId))).status,404);
    assert.equal((await issue(admin.cookie,keyIssuePayload,
      challengeRoute(orgOne,siteOne,gatewayId),false)).status,403);
    assert.equal((await issue(admin.cookie,{...keyIssuePayload,
      publicKeySpkiBase64:'not a public key'})).status,400);
    assert.equal((await issue(admin.cookie,{...keyIssuePayload,
      expectedHardwareVersion:1})).status,409);
    const labIssue=await issue(admin.cookie);
    assert.equal(labIssue.status,201,JSON.stringify(labIssue.body));
    assert.equal(labIssue.body.labOnly,true);
    assert.equal(labIssue.body.deviceVerified,false);
    assert.equal(labIssue.body.gatewayPaired,false);
    assert.equal(labIssue.body.networkActivated,false);
    assert.match(labIssue.body.challengeText,/^LWC-LAB-KEY-POSSESSION-V1\|/);
    assert.equal((await issue(admin.cookie)).status,409,
      'Only one unexpired key challenge should exist per proposed gateway.');
    const payloadSigned={
      challengeId:labIssue.body.challengeId,
      challengeText:labIssue.body.challengeText,
      signatureBase64:ed25519Sign(null,Buffer.from(labIssue.body.challengeText),
        keyPair.privateKey).toString('base64'),
    };
    const prove=(cookie,data=payloadSigned,
      path=proofRoute(orgOne,siteOne,gatewayId),includeOrigin=true)=>request(path,{
        method:'POST',cookie,data,includeOrigin,
      });
    assert.equal((await prove(undefined)).status,401);
    assert.equal((await prove(viewer.cookie)).status,403);
    assert.equal((await prove(outsider.cookie)).status,403);
    assert.equal((await prove(admin.cookie)).status,403,
      'The challenge issuer may not attest their own software-key proof.');
    assert.equal((await prove(manager.cookie,payloadSigned,
      proofRoute(orgTwo,siteOne,gatewayId))).status,403);
    assert.equal((await prove(manager.cookie,payloadSigned,
      proofRoute(orgOne,siteOne,gatewayId),false)).status,403);
    assert.equal((await prove(manager.cookie,{...payloadSigned,
      challengeText:payloadSigned.challengeText+'\n'})).status,400);
    const falseSignature={
      ...payloadSigned,
      signatureBase64:ed25519Sign(null,Buffer.from(payloadSigned.challengeText),
        badKeyPair.privateKey).toString('base64'),
    };
    const rejectedProof=await prove(manager.cookie,falseSignature);
    assert.equal(rejectedProof.status,401,JSON.stringify(rejectedProof.body));
    assert.equal(rejectedProof.body.accepted,false);
    const failedAttempts=await pool.query(
      'SELECT failed_attempts FROM gateway_lab_key_challenges WHERE id=$1',
      [labIssue.body.challengeId]);
    assert.equal(failedAttempts.rows[0].failed_attempts,1);
    const validProof=await prove(manager.cookie);
    assert.equal(validProof.status,201,JSON.stringify(validProof.body));
    assert.equal(validProof.body.accepted,true);
    assert.equal(validProof.body.labOnly,true);
    assert.equal(validProof.body.softwareKeyPossessionOnly,true);
    assert.equal(validProof.body.deviceVerified,false);
    assert.equal(validProof.body.gatewayPaired,false);
    assert.equal(validProof.body.networkActivated,false);
    assert.equal((await prove(manager.cookie)).status,409,
      'A consumed challenge must never accept a second identical signature.');
    const afterLabProof=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    const labGateway=afterLabProof.body.sites.find(s=>s.id===siteOne).gateways[0];
    assert.equal(labGateway.labKeyProof.current,true);
    assert.equal(labGateway.labKeyProof.labOnly,true);
    assert.equal(labGateway.labKeyProof.deviceVerified,false);
    assert.equal(labGateway.status,'proposed');
    assert.equal((await request(sitesPath(orgTwo),{cookie:admin.cookie})).body.sites.length,0);
    const proofEvents=await pool.query(
      'SELECT count(*)::int AS count FROM gateway_lab_key_proof_events WHERE gateway_id=$1',
      [gatewayId]);
    assert.equal(proofEvents.rows[0].count,1);
    await assert.rejects(pool.query(
      'DELETE FROM gateway_lab_key_proof_events WHERE gateway_id=$1',
      [gatewayId]),e=>e.code==='55000');
    const challengeSecrets=await pool.query(
      'SELECT key_sha256,challenge_sha256,public_key_spki_base64 FROM gateway_lab_key_challenges WHERE id=$1',
      [labIssue.body.challengeId]);
    assert.match(challengeSecrets.rows[0].challenge_sha256,/^[a-f0-9]{64}$/);
    assert.equal(challengeSecrets.rows[0].public_key_spki_base64,publicKeySpkiBase64);

    const afterChecklist=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(afterChecklist.status,200,JSON.stringify(afterChecklist.body));
    const partnerGateway=afterChecklist.body.sites.find(s=>s.id===siteOne).gateways[0];
    assert.equal(partnerGateway.checklistReview.decision,'accepted');
    assert.equal(partnerGateway.checklistReview.current,true);
    assert.equal(partnerGateway.checklistReview.hardwareVerified,false);
    assert.equal(partnerGateway.status,'proposed');
    const wrongPartner=await request(sitesPath(orgTwo),{cookie:admin.cookie});
    assert.equal(wrongPartner.body.sites.length,0);
    const reviewCount=await pool.query(
      'SELECT count(*)::int AS n FROM gateway_checklist_review_events WHERE gateway_id=$1',[gatewayId]);
    assert.equal(reviewCount.rows[0].n,2);
    await assert.rejects(pool.query(
      "UPDATE gateway_checklist_review_events SET decision='accepted' WHERE gateway_id=$1",
      [gatewayId]),e=>e.code==='55000');
    await assert.rejects(pool.query(
      'DELETE FROM gateway_checklist_review_events WHERE gateway_id=$1',[gatewayId]),
      e=>e.code==='55000');

    // A new field observation must immediately invalidate the recorded
    // acceptance, even when the new observation also says "passed".
    const staleReport=await report(manager.cookie,{
      checkKey:'traffic_lab',reportedStatus:'reported_pass',expectedVersion:1,
      note:'A second traffic lab test was reported passed after the platform documentation review.'});
    assert.equal(staleReport.status,201);
    const staleList=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    assert.equal(staleList.body.sites.find(s=>s.id===siteOne).gateways[0]
      .checklistReview.current,false);
    assert.equal(staleList.body.sites.find(s=>s.id===siteOne).gateways[0]
      .labKeyProof.current,false,
      'A new observation invalidates previously valid lab key proof status.');
    const newAcceptance=await checklist(admin.cookie,{...reviewInput,expectedVersion:2,
      note:'Updated field evidence reviewed again after the new traffic laboratory observation.'});
    assert.equal(newAcceptance.status,201);
    assert.equal(newAcceptance.body.review.version,3);
    assert.equal(newAcceptance.body.review.current,true);

    const suspendedReview=await review(admin.cookie,orgOne,siteOne,'approved','suspended');
    assert.equal(suspendedReview.status,200);
    assert.equal(suspendedReview.body.site.approvalStatus,'suspended');
    const suspendedGateway=(await request(sitesPath(orgOne),{cookie:viewer.cookie})).body
      .sites.find(s=>s.id===siteOne).gateways[0];
    assert.equal(suspendedGateway.checklistReview.current,false,
      'Changing site approval must invalidate earlier checklist acceptance.');
    assert.equal((await checklist(admin.cookie,{...reviewInput,expectedVersion:3})).status,409);
    assert.equal((await report(manager.cookie,{...observation,expectedVersion:2})).status,403,
      'Suspended pilot sites must not accept new field reports.');
    assert.equal(suspendedReview.body.site.reviewVersion,2);
    assert.equal((await request(gatewayPath(orgOne,siteOne),{
      method:'POST',cookie:manager.cookie,data:{
        nasId:'new-nas-'+randomUUID(),publicLabel:'Blocked on suspended site',
      },
    })).status,403,'Suspended sites may not receive further gateway proposals.');
    assert.equal((await review(admin.cookie,orgOne,siteOne,'suspended','approved')).status,409);
    const reopenedReview=await review(admin.cookie,orgOne,siteOne,'suspended','pending');
    assert.equal(reopenedReview.status,200);
    assert.equal(reopenedReview.body.site.approvalStatus,'pending');
    assert.equal(reopenedReview.body.site.reviewVersion,3);

    const reviewHistory=await request(sitesPath(orgOne),{cookie:viewer.cookie});
    const reviewedSite=reviewHistory.body.sites.find(site=>site.id===siteOne);
    assert.deepEqual(reviewedSite.reviewHistory.map(entry=>entry.newStatus),
      ['pending','suspended','approved']);
    assert.equal((await request(sitesPath(orgTwo),{cookie:admin.cookie})).body.sites.length,0);
    const reviewAudit=await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='console.site.review'",
      [orgOne],
    );
    assert.equal(reviewAudit.rows[0].count,3);
    const reviewEventCount=await pool.query(
      'SELECT count(*)::int AS count FROM pilot_site_review_events WHERE site_id=$1',[siteOne],
    );
    assert.equal(reviewEventCount.rows[0].count,3);
    const neverActivated=await pool.query(
      "SELECT count(*)::int AS count FROM gateways WHERE site_id=$1 AND status<>'proposed'",[siteOne],
    );
    assert.equal(neverActivated.rows[0].count,0);

    const siteAudit=await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='console.site.propose'",
      [orgOne],
    );
    const gatewayAudit=await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='console.gateway.propose'",
      [orgOne],
    );
    assert.equal(siteAudit.rows[0].count,2);
    assert.equal(gatewayAudit.rows[0].count,1);
    const realAccess=await pool.query(
      "SELECT count(*)::int AS count FROM gateways WHERE site_id=$1 AND status<>'proposed'",
      [siteOne],
    );
    assert.equal(realAccess.rows[0].count,0,'Pilot proposals must never activate real gateways.');

    const auditRows = await pool.query(
      "SELECT count(*)::int AS value FROM audit_events WHERE organization_id=$1 AND action IN ('console.organization.create','console.member.assign')",
      [orgOne],
    );
    assert.ok(auditRows.rows[0].value >= 4);
    assert.equal((await request('/api/auth/logout', { method: 'POST', cookie: admin.cookie })).status, 200);
    assert.equal((await request('/api/console/self', { cookie: admin.cookie })).status, 401);

    const spare = await register('spare-platform');
    await pool.query('UPDATE customers SET email_verified_at=now() WHERE id=$1',[spare.id]);
    await beginMfa(spare);
    const bootstrapSpare = spawnSync(process.execPath,['scripts/bootstrap-platform-admin.mjs'],{
      encoding:'utf8',timeout:10000,
      env:{...process.env,DATABASE_URL:database,LWC_ADMIN_EMAIL:spare.email,
        LWC_ALLOW_ADMIN_BOOTSTRAP:'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS'},
    });
    assert.equal(bootstrapSpare.status,0,bootstrapSpare.stderr);
    const resumedAdmin = await request('/api/auth/login',{
      method:'POST',data:{email:admin.email,password,recoveryCode:adminMfa.recoveryCodes[0]},
    });
    assert.equal(resumedAdmin.status,200,JSON.stringify(resumedAdmin.body));
    assert.equal((await request('/api/console/self',{cookie:resumedAdmin.cookie})).status,200);

    const revokedPlatform = spawnSync(process.execPath,['scripts/revoke-platform-admin.mjs'],{
      encoding:'utf8',timeout:10000,
      env:{...process.env,DATABASE_URL:database,LWC_ADMIN_EMAIL:admin.email,
        LWC_REVOKE_BY_EMAIL:spare.email,
        LWC_ALLOW_ADMIN_REVOKE:'I_UNDERSTAND_THIS_REVOKES_PLATFORM_ACCESS'},
    });
    assert.equal(revokedPlatform.status,0,revokedPlatform.stderr);
    assert.equal((await request('/api/account',{cookie:resumedAdmin.cookie})).status,401);
    assert.equal((await request('/api/console/self',{cookie:resumedAdmin.cookie})).status,401);
    assert.equal((await request('/api/console/self',{cookie:spare.cookie})).status,200);
    const platformRevocation = await pool.query(
      'SELECT revoked_at FROM platform_staff WHERE customer_id=$1',[admin.id],
    );
    assert.ok(platformRevocation.rows[0]?.revoked_at);
    const revocationAudit = await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE action='platform.staff.revoke' AND entity_id=$1",
      [admin.id],
    );
    assert.equal(revocationAudit.rows[0].count,1);
  } finally {
    await pool.end();
  }
});
