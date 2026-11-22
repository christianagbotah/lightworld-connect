import { randomUUID } from 'node:crypto';
import { classifyOfflineProvisioningResolution, type OfflineProvisioningSimulation } from './sandbox-esim-resolution-policy.ts';
import type { PoolClient } from 'pg';

/**
 * CI-only rehearsal of durable eSIM provisioning. NO provider transport.
 *
 * Caller must own an open PostgreSQL transaction and roll it back after the
 * disposable fixture. This module is deliberately barred from public routes,
 * production databases and all commercial payment/entitlement workflows.
 */
function requireCiFixture(): void {
  let url: URL;
  try { url = new URL(process.env.TEST_DATABASE_URL || ''); }
  catch { throw new Error('Isolated CI provisioning fixture is unavailable.'); }
  if (process.env.CI !== 'true' ||
    process.env.LWC_ALLOW_CI_ESIM_OUTBOX !== 'yes' ||
    !['127.0.0.1','localhost'].includes(url.hostname) ||
    url.pathname !== '/lightworld_connect_ci') {
    throw new Error('Provisioning rehearsal is CI loopback-only and cannot activate eSIMs.');
  }
}

async function requireCiTransaction(db: PoolClient): Promise<void> {
  requireCiFixture();
  const check = await db.query<{
    database_name: string; login_name: string; transaction_id: string | null;
  }>(
    `SELECT current_database() AS database_name,
      session_user AS login_name,
      txid_current_if_assigned()::text AS transaction_id`,
  );
  const row = check.rows[0];
  // GitHub Actions PostgreSQL runs behind a Docker bridge, so the database's
  // own inet_server_addr() is not necessarily loopback even when the only
  // address used by this test client is 127.0.0.1.
  if (!row || row.database_name !== 'lightworld_connect_ci' ||
      row.login_name !== 'lwc_ci' || !row.transaction_id) {
    throw new Error('Offline provisioning requires an active transaction on CI loopback PostgreSQL.');
  }
}

type OperationRow = {
  id: string;
  order_id: string;
  supplier_id: string;
  idempotency_key: string;
};

export type SandboxProvisioningQueueResult = {
  operationId: string;
  outboxId: string;
  replayed: boolean;
  labOnly: true;
  providerRequestSent: false;
  activated: false;
  billed: false;
};

export async function enqueueOfflineEsimProvisioning(
  db: PoolClient,
  orderId: string,
  supplierId: string,
  idempotencyKey: string,
): Promise<SandboxProvisioningQueueResult> {
  await requireCiTransaction(db);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(supplierId) ||
    !/^lwc-ci-[a-zA-Z0-9_-]{16,100}$/.test(idempotencyKey)) {
    throw new TypeError('Invalid offline provisioning fixture identity.');
  }
  // Important: lock the commercial order and supplier evidence before writing
  // an operation. A paid flag alone never proves a verified payment.
  const accepted = await db.query(
    `SELECT o.id
     FROM public.orders o
     JOIN public.plans p ON p.id=o.plan_id
     JOIN public.suppliers s ON s.id=p.supplier_id
     WHERE o.id=$1 AND p.supplier_id=$2 AND o.status='paid'
       AND o.quantity=1 AND o.total_pesewas=o.price_snapshot_pesewas
       AND public.lwc_ci_esim_payment_evidence_complete(o.id)
       AND p.channel='esim' AND s.supplier_kind='esim' AND s.status='sandbox'
     FOR SHARE OF o,p,s`,
    [orderId,supplierId],
  );
  if (accepted.rowCount !== 1) {
    throw new Error('No matching paid-order sandbox eSIM entitlement source.');
  }
  const inserted = await db.query<OperationRow>(
    `INSERT INTO public.provider_operations
      (order_id,supplier_id,operation_kind,idempotency_key)
     VALUES ($1,$2,'provision',$3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id,order_id,supplier_id,idempotency_key`,
    [orderId,supplierId,idempotencyKey],
  );
  let operation = inserted.rows[0];
  if (!operation) {
    const reused = await db.query<OperationRow>(
      `SELECT id,order_id,supplier_id,idempotency_key
       FROM public.provider_operations WHERE idempotency_key=$1`,
      [idempotencyKey],
    );
    operation = reused.rows[0];
    if (!operation || operation.order_id !== orderId || operation.supplier_id !== supplierId) {
      throw new Error('Offline provisioning idempotency key belongs to another request.');
    }
  }
  const outbox = await db.query<{ id: string }>(
    `INSERT INTO public.outbox_messages
      (aggregate_type,aggregate_id,event_type,payload)
     VALUES ('provider_operation',$1,'esim.provision.requested','{}'::jsonb)
     ON CONFLICT DO NOTHING RETURNING id`,
    [operation.id],
  );
  const found = outbox.rows[0] || (await db.query<{ id: string }>(
    `SELECT id FROM public.outbox_messages
       WHERE aggregate_type='provider_operation' AND aggregate_id=$1
         AND event_type='esim.provision.requested'`,
    [operation.id],
  )).rows[0];
  if (!found) throw new Error('Offline provisioning outbox record could not be found.');
  return {
    operationId: operation.id,
    outboxId: found.id,
    replayed: !inserted.rows[0],
    labOnly: true,
    providerRequestSent: false,
    activated: false,
    billed: false,
  };
}

export type SandboxLeasePreview = {
  outboxId: string;
  operationId: string;
  leaseToken: string;
  attempt: number;
  labOnly: true;
  providerRequestSent: false;
};

/**
 * Claims a *single* pending sandbox operation. There is deliberately no
 * automatic reclaim of expired or ambiguous leases: real providers may have
 * accepted the first request. Human reconciliation is required instead.
 */
export async function leaseOfflineEsimProvisioning(
  db: PoolClient,
): Promise<SandboxLeasePreview | null> {
  await requireCiTransaction(db);
  const leaseToken = randomUUID();
  const claimed = await db.query<{
    id: string; aggregate_id: string; delivery_attempts: number;
  }>(
    `WITH candidate AS (
      SELECT m.id
      FROM public.outbox_messages m
      JOIN public.provider_operations po ON po.id=m.aggregate_id
      JOIN public.orders o ON o.id=po.order_id
      JOIN public.plans p ON p.id=o.plan_id
      JOIN public.suppliers s ON s.id=po.supplier_id
      WHERE m.aggregate_type='provider_operation'
        AND m.event_type='esim.provision.requested'
        AND m.state='pending'
        AND m.available_at<=now()
        AND m.delivery_attempts<5
        AND po.state='queued'
        AND po.operation_kind='provision'
        AND o.status='paid'
        AND o.quantity=1
        AND o.total_pesewas=o.price_snapshot_pesewas
        AND public.lwc_ci_esim_payment_evidence_complete(o.id)
        AND p.channel='esim'
        AND p.supplier_id=po.supplier_id
        AND s.supplier_kind='esim'
        AND s.status='sandbox'
      ORDER BY m.available_at,m.created_at,m.id
      FOR UPDATE OF m SKIP LOCKED
      LIMIT 1
    )
    UPDATE public.outbox_messages m
    SET state='leased', lease_token=$1::uuid,
      leased_until=now()+interval '60 seconds',
      delivery_attempts=m.delivery_attempts+1
    FROM candidate
    WHERE m.id=candidate.id
    RETURNING m.id,m.aggregate_id,m.delivery_attempts`,
    [leaseToken],
  );
  const row = claimed.rows[0];
  if (!row) return null;
  return {
    outboxId:row.id,
    operationId:row.aggregate_id,
    leaseToken,
    attempt:row.delivery_attempts,
    labOnly:true,
    providerRequestSent:false,
  };
}

export type SandboxProvisioningResolutionResult = {
  operationId:string;outboxId:string;
  simulationResult:OfflineProvisioningSimulation;
  operationState:'failed'|'ambiguous';
  outboxState:'dead_letter';
  replayed:boolean;
  labOnly:true;providerRequestSent:false;activated:false;billed:false;
  entitlementCreated:false;retryScheduled:false;
};

/**
 * CI-only resolution of one current lease. Every outcome terminates the queue
 * item WITHOUT a supplier request or entitlement. Mock ACK is "ambiguous",
 * not operational success. Expired leases cannot be resolved or reclaimed.
 */
export async function resolveOfflineEsimProvisioning(
  db:PoolClient,
  outboxId:string,
  operationId:string,
  leaseToken:string,
  simulationResult:OfflineProvisioningSimulation,
):Promise<SandboxProvisioningResolutionResult>{
  await requireCiTransaction(db);
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!uuid.test(outboxId)||!uuid.test(operationId)||!uuid.test(leaseToken)){
    throw new TypeError('Invalid disposable outbox lease identifiers.');
  }
  const decision=classifyOfflineProvisioningResolution(simulationResult);
  const selected=await db.query<{
    id:string;aggregate_id:string;state:string;lease_token:string|null;
    leased_until:Date|null;last_error_code:string|null;
    operation_state:string;
  }>(
    `SELECT m.id,m.aggregate_id,m.state,m.lease_token,m.leased_until,
       m.last_error_code,po.state AS operation_state
     FROM public.outbox_messages m
     JOIN public.provider_operations po ON po.id=m.aggregate_id
     WHERE m.id=$1 AND m.aggregate_id=$2
       AND m.aggregate_type='provider_operation'
       AND m.event_type='esim.provision.requested'
       AND po.operation_kind='provision'
     FOR UPDATE OF m,po`,
    [outboxId,operationId],
  );
  const row=selected.rows[0];
  if(!row)throw new Error('No matching CI provisioning lease.');
  const existing=await db.query<{
    simulation_result:OfflineProvisioningSimulation;lease_token:string;
  }>(
    'SELECT simulation_result,lease_token FROM public.sandbox_esim_resolution_events WHERE outbox_id=$1',
    [outboxId],
  );
  const prior=existing.rows[0];
  const flags={labOnly:true as const,providerRequestSent:false as const,
    activated:false as const,billed:false as const,
    entitlementCreated:false as const,retryScheduled:false as const};
  const common={operationId,outboxId,simulationResult:decision.simulationResult,
    operationState:decision.operationState,outboxState:'dead_letter' as const};
  if(prior){
    if(prior.lease_token!==leaseToken||prior.simulation_result!==decision.simulationResult
      ||row.state!=='dead_letter'||row.last_error_code!==decision.reasonCode
      ||row.operation_state!==decision.operationState){
      throw new Error('A CI provisioning resolution already exists for a different lease/outcome.');
    }
    return {...common,replayed:true,...flags};
  }
  if(row.state!=='leased'||row.lease_token!==leaseToken||
    !row.leased_until||row.leased_until.getTime()<=Date.now()||
    row.operation_state!=='queued'){
    throw new Error('Stale, expired or already resolved CI provisioning lease.');
  }
  // DB insert trigger independently enforces matching sandbox supplier,
  // single paid eSIM unit and a currently valid lease under row locks.
  await db.query(
    `INSERT INTO public.sandbox_esim_resolution_events
       (outbox_id,operation_id,lease_token,simulation_result,reason_code)
     VALUES($1,$2,$3,$4,$5)`,
    [outboxId,operationId,leaseToken,decision.simulationResult,decision.reasonCode],
  );
  const outbox=await db.query(
    `UPDATE public.outbox_messages
     SET state='dead_letter',lease_token=NULL,leased_until=NULL,
       last_error_code=$2
     WHERE id=$1 AND state='leased' AND lease_token=$3
     RETURNING id`,
    [outboxId,decision.reasonCode,leaseToken],
  );
  const operation=await db.query(
    `UPDATE public.provider_operations
     SET state=$2,updated_at=now()
     WHERE id=$1 AND state='queued' RETURNING id`,
    [operationId,decision.operationState],
  );
  if(!outbox.rowCount||!operation.rowCount){
    throw new Error('CI provisioning resolution changed concurrently; roll back the transaction.');
  }
  return {...common,replayed:false,...flags};
}
