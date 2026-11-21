import { InputError } from './auth-policy.ts';
import {
  inspectOfflineRadiusAccountingTrace,
  type OfflineRadiusTraceIssue,
} from './radius-trace-lab.ts';
import {
  buildOfflineRadiusDisconnectRequest,
  inspectOfflineRadiusDisconnectResponse,
  type DisconnectLabRequestInput,
  type DisconnectLabResponse,
} from './radius-disconnect-lab.ts';

/**
 * Pure, OFFLINE-only quota/Disconnect rehearsal.
 * A decoded NAS identifier and valid legacy RADIUS checksum are not trusted
 * session or device identity; a synthetic ACK does not confirm a disconnection.
 *
 * Never connect this module to customer entitlements, payments, on-wire RADIUS
 * senders, or an actual router without a separately audited live architecture.
 */
export type OfflineQuotaRehearsalInput = {
  accountingPackets: readonly Buffer[];
  accountingLabSecret: Buffer;
  quotaBytes: string;
  disconnectFixture: DisconnectLabRequestInput;
  disconnectLabSecret: Buffer;
  syntheticResponse?: Buffer | null;
};
export type OfflineQuotaRehearsalOutcome =
  | 'review_accounting_evidence'
  | 'quota_remaining'
  | 'session_already_stopped'
  | 'quota_reached_response_missing'
  | 'quota_reached_synthetic_ack'
  | 'quota_reached_synthetic_nak';

export type OfflineQuotaRehearsal = {
  labOnly: true;
  productionSafe: false;
  trustedNas: false;
  sessionAuthorized: false;
  quotaEnforced: false;
  actualDisconnectConfirmed: false;
  customerAccessChanged: false;
  networkTrafficSent: false;
  billed: false;
  outcome: OfflineQuotaRehearsalOutcome;
  quotaBytes: string;
  observedBytes: string | null;
  remainingBytes: string | null;
  latestAccountingPacketSha256: string | null;
  inspectedPackets: number;
  possibleRetransmissions: number;
  anomalousPackets: number;
  evidenceIssues: string[];
  syntheticDisconnectRequestSha256: string | null;
  syntheticResponseOutcome: DisconnectLabResponse['outcome'] | null;
  syntheticNakErrorCause: number | null;
};

function parseQuota(raw: unknown): bigint {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,15}$/.test(raw)) {
    throw new InputError('Supply a positive decimal test quota as an exact string.');
  }
  const parsed=BigInt(raw);
  if (parsed>BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new InputError('The offline quota must fit the existing safe-integer lab model.');
  }
  return parsed;
}
const ISSUE_ORDER: OfflineRadiusTraceIssue[] = [
  'missing_start','repeated_start','after_stop','input_counter_regressed',
  'output_counter_regressed','duration_regressed','event_timestamp_regressed',
  'lab_counter_not_representable',
];

export function rehearseOfflineRadiusQuotaDisconnect(
  input: OfflineQuotaRehearsalInput,
): OfflineQuotaRehearsal {
  const quota=parseQuota(input.quotaBytes);
  if (input.syntheticResponse !== null && input.syntheticResponse !== undefined &&
    !Buffer.isBuffer(input.syntheticResponse)) {
    throw new InputError('The offline response must be a raw Buffer of synthetic RADIUS bytes.');
  }

  // Always validate builder restrictions, even when quota has not been reached:
  // a real subscriber, production NAS address or non-test session is never
  // permitted anywhere in this rehearsal interface.
  const request=buildOfflineRadiusDisconnectRequest(
    input.disconnectFixture,input.disconnectLabSecret,
  );
  const report=inspectOfflineRadiusAccountingTrace(
    input.accountingPackets,input.accountingLabSecret,
  );
  const mismatched=report.records.some(record=>
    record.unverifiedNasIdentifier!==input.disconnectFixture.nasIdentifier ||
    record.unverifiedSessionId!==input.disconnectFixture.sessionId);
  const anomalous=report.records.some(record=>record.classification==='anomaly');
  // A delayed retransmission may arrive *after* a Stop; do not mistake
  // the last packet in capture order for the current session state.
  const last=[...report.records].reverse().find(record=>
    record.classification==='observed') ?? report.records.at(-1);
  const observed=last?.totalBytes??null;
  const issues=[
    ...(mismatched?['unverified_session_or_nas_mismatch']:[]),
    ...ISSUE_ORDER.filter(issue=>report.records.some(record=>record.issues.includes(issue))),
  ];
  const remaining=observed===null?null:
    (BigInt(observed)>=quota?0n:quota-BigInt(observed)).toString();
  const base={
    labOnly:true as const,productionSafe:false as const,trustedNas:false as const,
    sessionAuthorized:false as const,quotaEnforced:false as const,
    actualDisconnectConfirmed:false as const,customerAccessChanged:false as const,
    networkTrafficSent:false as const,billed:false as const,
    quotaBytes:quota.toString(),observedBytes:observed,remainingBytes:remaining,
    latestAccountingPacketSha256:last?.packetSha256??null,
    inspectedPackets:report.inspected,
    possibleRetransmissions:report.possibleRetransmissions,
    anomalousPackets:report.anomalousRecords,
    evidenceIssues:issues,
    syntheticDisconnectRequestSha256:null as string|null,
    syntheticResponseOutcome:null as DisconnectLabResponse['outcome']|null,
    syntheticNakErrorCause:null as number|null,
  };
  // Do not infer quota enforcement from missing Start, out-of-order captures,
  // counterfeit NAS/session hints, counter regressions or impossible totals.
  // Any suspect evidence must be investigated in a REAL trusted NAS channel.
  if (mismatched || anomalous ||
    report.records[0]?.status!=='start' ||
    report.records.some(record=>record.status==='start' && record.index!==0)) {
    return {...base,outcome:'review_accounting_evidence'};
  }
  if (last?.status==='stop') {
    return {...base,outcome:'session_already_stopped'};
  }
  if (observed===null || BigInt(observed)<quota) {
    return {...base,outcome:'quota_remaining'};
  }
  if (!input.syntheticResponse) {
    return {...base,outcome:'quota_reached_response_missing',
      syntheticDisconnectRequestSha256:request.packetSha256};
  }
  const response=inspectOfflineRadiusDisconnectResponse(
    request.packet,input.syntheticResponse,input.disconnectLabSecret,
  );
  return {
    ...base,
    outcome:response.outcome==='synthetic_ack'
      ?'quota_reached_synthetic_ack':'quota_reached_synthetic_nak',
    syntheticDisconnectRequestSha256:request.packetSha256,
    syntheticResponseOutcome:response.outcome,
    syntheticNakErrorCause:response.errorCause,
  };
}
