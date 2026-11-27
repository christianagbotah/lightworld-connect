import { getDatabase } from './database';
import { InputError } from './auth-policy';
import type { ConsolePrincipal } from './console-access';

// Internal administrative observation of the CI-only sandbox eSIM queue.
// No mutation, retries, supplier traffic, activation data, customer PII,
// payment references or provider idempotency keys are exposed here.
export type SandboxProvisioningSummary = {
  total: number;
  pending: number;
  leased: number;
  expiredLeases: number;
  deadLetter: number;
  processed: number;
  ambiguous: number;
};

export type SandboxProvisioningDiagnostic = {
  outboxId: string;
  operationId: string;
  outboxState: 'pending' | 'leased' | 'processed' | 'dead_letter';
  operationState: 'queued' | 'processing' | 'succeeded' | 'failed' | 'ambiguous';
  deliveryAttempts: number;
  createdAt: string;
  availableAt: string;
  leaseExpiresAt: string | null;
  reasonCode: string | null;
  simulationResult: 'not_sent' | 'mock_ack' | 'mock_nak' | 'unknown' | null;
  resolvedAt: string | null;
  triageAction: 'investigating' | 'escalated' | 'on_hold' | null;
  triageReason: string | null;
  triageVersion: number;
  triageRecordedAt: string | null;
  attention: 'pending' | 'leased' | 'stale_lease' | 'manual_review' | 'processed';
};

export type SandboxProvisioningDiagnostics = {
  testOnly: true;
  readOnly: true;
  commercialActivationEnabled: false;
  limit: 40;
  summary: SandboxProvisioningSummary;
  records: SandboxProvisioningDiagnostic[];
};

type SummaryRow = {
  total: string;
  pending: string;
  leased: string;
  expired_leases: string;
  dead_letter: string;
  processed: string;
  ambiguous: string;
};

type DiagnosticRow = {
  id: string;
  operation_id: string;
  outbox_state: SandboxProvisioningDiagnostic['outboxState'];
  operation_state: SandboxProvisioningDiagnostic['operationState'];
  delivery_attempts: number;
  created_at: Date;
  available_at: Date;
  leased_until: Date | null;
  last_error_code: string | null;
  simulation_result: SandboxProvisioningDiagnostic['simulationResult'];
  resolved_at: Date | null;
  triage_action: SandboxProvisioningDiagnostic['triageAction'];
  triage_reason: string | null;
  triage_version: number;
  triage_recorded_at: Date | null;
  expired_lease: boolean;
};

function count(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Unsafe diagnostic record count.');
  return parsed;
}

export async function listSandboxProvisioningDiagnostics(
  principal: ConsolePrincipal,
): Promise<SandboxProvisioningDiagnostics> {
  if (!principal.platformAdmin) {
    throw new InputError('Only platform administrators can inspect provisioning diagnostics.', 403);
  }

  // The same transaction prevents the report mixing different DB snapshots.
  // It also revalidates the staff role against the database, not a client flag.
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const access = await client.query(
      `SELECT 1 FROM public.platform_staff
       WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL LIMIT 1`,
      [principal.customerId],
    );
    if (access.rowCount !== 1) {
      throw new InputError('Platform administrator access is no longer active.', 403);
    }

    const where = `m.aggregate_type='provider_operation'
      AND m.event_type='esim.provision.requested'`;
    const totals = await client.query<SummaryRow>(
      `SELECT count(*)::text AS total,
        count(*) FILTER (WHERE m.state='pending')::text AS pending,
        count(*) FILTER (WHERE m.state='leased')::text AS leased,
        count(*) FILTER (WHERE m.state='leased' AND m.leased_until <= now())::text AS expired_leases,
        count(*) FILTER (WHERE m.state='dead_letter')::text AS dead_letter,
        count(*) FILTER (WHERE m.state='processed')::text AS processed,
        count(*) FILTER (WHERE po.state='ambiguous')::text AS ambiguous
       FROM public.outbox_messages m
       JOIN public.provider_operations po ON po.id=m.aggregate_id
       WHERE ${where}`,
    );
    const recent = await client.query<DiagnosticRow>(
      `SELECT m.id, m.aggregate_id AS operation_id, m.state AS outbox_state,
        po.state AS operation_state, m.delivery_attempts, m.created_at,
        m.available_at, m.leased_until, m.last_error_code,
        r.simulation_result, r.recorded_at AS resolved_at,
        t.action AS triage_action,t.reason_code AS triage_reason,
        COALESCE(t.version,0)::int AS triage_version,
        t.created_at AS triage_recorded_at,
        (m.state='leased' AND m.leased_until <= now()) AS expired_lease
       FROM public.outbox_messages m
       JOIN public.provider_operations po ON po.id=m.aggregate_id
       LEFT JOIN public.sandbox_esim_resolution_events r ON r.outbox_id=m.id
       LEFT JOIN LATERAL (
         SELECT action,reason_code,version,created_at
         FROM public.sandbox_esim_triage_events
         WHERE outbox_id=m.id ORDER BY version DESC LIMIT 1
       ) t ON true
       WHERE ${where}
       ORDER BY m.created_at DESC,m.id DESC
       LIMIT 40`,
    );
    await client.query('COMMIT');
    const sum = totals.rows[0];
    if (!sum) throw new Error('Sandbox diagnostics were not available.');
    return {
      testOnly: true,
      readOnly: true,
      commercialActivationEnabled: false,
      limit: 40,
      summary: {
        total: count(sum.total),
        pending: count(sum.pending),
        leased: count(sum.leased),
        expiredLeases: count(sum.expired_leases),
        deadLetter: count(sum.dead_letter),
        processed: count(sum.processed),
        ambiguous: count(sum.ambiguous),
      },
      records: recent.rows.map((row) => ({
        outboxId: row.id,
        operationId: row.operation_id,
        outboxState: row.outbox_state,
        operationState: row.operation_state,
        deliveryAttempts: row.delivery_attempts,
        createdAt: row.created_at.toISOString(),
        availableAt: row.available_at.toISOString(),
        leaseExpiresAt: row.leased_until?.toISOString() ?? null,
        reasonCode: row.last_error_code,
        simulationResult: row.simulation_result,
        resolvedAt: row.resolved_at?.toISOString() ?? null,
        triageAction: row.triage_action,
        triageReason: row.triage_reason,
        triageVersion: row.triage_version,
        triageRecordedAt: row.triage_recorded_at?.toISOString() ?? null,
        attention: row.expired_lease ? 'stale_lease'
          : row.outbox_state === 'dead_letter' ? 'manual_review'
            : row.outbox_state === 'leased' ? 'leased'
              : row.outbox_state === 'processed' ? 'processed' : 'pending',
      })),
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
    throw error;
  } finally {
    client.release();
  }
}
