import { withTransaction } from './database';
import { InputError } from './auth-policy';
import { isUuid } from './console-policy';
import { validateSandboxTriageRequest, type SandboxTriageAction, type SandboxTriageReason } from './sandbox-esim-triage-policy';
import type { ConsolePrincipal } from './console-access';

export type SandboxTriageReview = {
  id: string;
  outboxId: string;
  version: number;
  action: SandboxTriageAction;
  reasonCode: SandboxTriageReason;
  recordedAt: string;
};

export type SandboxTriageResult = {
  review: SandboxTriageReview;
  replayed: boolean;
  sandboxOnly: true;
  externalProviderContacted: false;
  retryScheduled: false;
  entitlementIssued: false;
  paymentCaptured: false;
};

type TriageRow = {
  id: string;outbox_id:string;version:number;action:SandboxTriageAction;
  reason_code:SandboxTriageReason;created_at:Date;request_id:string;
};

function displayReview(row:TriageRow):SandboxTriageReview {
  return {
    id:row.id,outboxId:row.outbox_id,version:row.version,
    action:row.action,reasonCode:row.reason_code,
    recordedAt:row.created_at.toISOString(),
  };
}

export async function recordSandboxTriageReview(
  principal:ConsolePrincipal,
  outboxId:string,
  payload:Record<string,unknown>,
):Promise<SandboxTriageResult> {
  if (!principal.platformAdmin) throw new InputError('Only platform administrators can review these sandbox requests.',403);
  if (!isUuid(outboxId)) throw new InputError('Invalid sandbox queue identifier.');
  const input = validateSandboxTriageRequest(payload);

  return withTransaction(async (db) => {
    const queue = await db.query<{state:string;leased_until:Date|null}>(
      `SELECT m.state,m.leased_until FROM public.outbox_messages m
       JOIN public.provider_operations po ON po.id=m.aggregate_id
       WHERE m.id=$1 AND m.aggregate_type='provider_operation'
         AND m.event_type='esim.provision.requested'
         AND po.operation_kind='provision'
       FOR UPDATE OF m`,[outboxId],
    );
    const item=queue.rows[0];
    if(!item)throw new InputError('Sandbox request not found.',404);
    if(item.state!=='dead_letter' &&
       !(item.state==='leased' && item.leased_until && item.leased_until.getTime()<=Date.now())) {
      throw new InputError('Only dead letters and expired leases can be reviewed.',409);
    }

    // Revalidate at the DB boundary after the outbox row lock. No client
    // claims about staff roles are accepted.
    const stillAdmin = await db.query(
      `SELECT customer_id FROM public.platform_staff
       WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL
       FOR SHARE`,[principal.customerId],
    );
    if(stillAdmin.rowCount!==1)throw new InputError('Platform administrator access is no longer active.',403);

    const existing=await db.query<TriageRow>(
      `SELECT id,outbox_id,version,action,reason_code,created_at,request_id
       FROM public.sandbox_esim_triage_events
       WHERE outbox_id=$1 AND request_id=$2`,
      [outboxId,input.requestId],
    );
    const flags={
      sandboxOnly:true as const,
      externalProviderContacted:false as const,
      retryScheduled:false as const,
      entitlementIssued:false as const,
      paymentCaptured:false as const,
    };
    if(existing.rows[0]){
      const prior=existing.rows[0];
      if(prior.action!==input.action||prior.reason_code!==input.reasonCode ||
         prior.version!==input.expectedVersion+1) {
        throw new InputError('This review request identifier was already used with different details.',409);
      }
      return {review:displayReview(prior),replayed:true,...flags};
    }

    const versions=await db.query<{version:number}>(
      `SELECT COALESCE(MAX(version),0)::int AS version
       FROM public.sandbox_esim_triage_events WHERE outbox_id=$1`,
      [outboxId],
    );
    const currentVersion=versions.rows[0]?.version ?? 0;
    if(currentVersion!==input.expectedVersion){
      throw new InputError('The sandbox request has a newer review. Refresh before submitting.',409);
    }
    const inserted=await db.query<TriageRow>(
      `INSERT INTO public.sandbox_esim_triage_events
       (outbox_id,actor_id,request_id,version,action,reason_code)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id,outbox_id,version,action,reason_code,created_at,request_id`,
      [outboxId,principal.customerId,input.requestId,currentVersion+1,input.action,input.reasonCode],
    );
    const review=displayReview(inserted.rows[0]);
    await db.query(
      `INSERT INTO public.audit_events(actor_id,action,entity_type,entity_id,metadata)
       VALUES ($1,'sandbox.esim.triage.note','sandbox_esim_triage',$2,$3::jsonb)`,
      [principal.customerId,review.id,JSON.stringify({
        action:review.action,reasonCode:review.reasonCode,
        version:review.version,sandboxOnly:true,
      })],
    );
    return {review,replayed:false,...flags};
  });
}
