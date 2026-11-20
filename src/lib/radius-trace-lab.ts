import { createHash } from "node:crypto";
import { InputError } from "./auth-policy.ts";
import { inspectOfflineRadiusAccountingRequest } from "./radius-packet-lab.ts";

/**
 * An OFFLINE, ORDERED CAPTURE diagnostic, not a RADIUS receiver.
 *
 * A replay candidate is not proof of a retransmission: without an
 * authenticated NAS, transport/session binding or event identity, two
 * legitimate periodic reports can have identical accounting values.
 * Captures may also arrive out of order; anomalies are clues, not decisions
 * to reject an entitled subscriber or alter billing.
 */
const MAX_TRACE_PACKETS = 200;
export type OfflineRadiusTraceIssue =
  | "missing_start" | "repeated_start" | "after_stop"
  | "input_counter_regressed" | "output_counter_regressed"
  | "duration_regressed" | "event_timestamp_regressed"
  | "lab_counter_not_representable";

export type OfflineRadiusTraceRecord = {
  index: number;
  packetSha256: string;
  unverifiedNasIdentifier: string;
  unverifiedSessionId: string;
  status: "start" | "interim" | "stop";
  totalBytes: string;
  classification: "observed" | "possible_retransmission" | "anomaly";
  issues: OfflineRadiusTraceIssue[];
};

type Session = {
  stopped: boolean;
  inputBytes: bigint;
  outputBytes: bigint;
  duration: bigint | null;
  eventTime: bigint | null;
  fingerprints: Set<string>;
};

export type OfflineRadiusTraceReport = {
  offlineFixtureOnly: true;
  productionSafe: false;
  nasIdentityVerified: false;
  replayProtectionVerified: false;
  sessionAuthorized: false;
  networkActivated: false;
  billed: false;
  inspected: number;
  possibleRetransmissions: number;
  anomalousRecords: number;
  records: OfflineRadiusTraceRecord[];
};

export function inspectOfflineRadiusAccountingTrace(
  packets: readonly Buffer[], sharedSecret: Buffer,
): OfflineRadiusTraceReport {
  if (!Array.isArray(packets) || packets.length < 1 || packets.length > MAX_TRACE_PACKETS) {
    throw new InputError("Offline trace requires 1–200 accounting packets.");
  }
  const sessions = new Map<string,Session>();
  const records: OfflineRadiusTraceRecord[] = [];
  let possibleRetransmissions = 0, anomalousRecords = 0;
  for (const [index,packet] of packets.entries()) {
    // All packets must verify individually; never silently skip a bad checksum.
    const inspected = inspectOfflineRadiusAccountingRequest(packet,sharedSecret);
    const a = inspected.accounting;
    const hints = inspected.untrustedTransportHints;
    const key = JSON.stringify([a.nasIdentifier,a.sessionId]);
    // Ignore packet Identifier and Acct-Delay-Time: RFC 2866 may change both
    // on a retransmission. This is a candidate only, not an idempotency key.
    const fingerprint = createHash("sha256").update(JSON.stringify([
      a.status,a.inputBytes,a.outputBytes,a.durationSeconds,
      hints.eventTimestampSeconds,hints.nasIpv4Address,
    ])).digest("hex");
    const previous = sessions.get(key);
    const issues: OfflineRadiusTraceIssue[] = [];
    let classification: OfflineRadiusTraceRecord["classification"] = "observed";
    if (previous?.fingerprints.has(fingerprint)) {
      classification = "possible_retransmission";
      possibleRetransmissions++;
    } else {
      const input = BigInt(a.inputBytes), output = BigInt(a.outputBytes);
      const duration = a.durationSeconds === null ? null : BigInt(a.durationSeconds);
      const eventTime = hints.eventTimestampSeconds === null
        ? null : BigInt(hints.eventTimestampSeconds);
      if (!previous && a.status !== "start") issues.push("missing_start");
      if (previous?.stopped) issues.push("after_stop");
      else if (previous && a.status === "start") issues.push("repeated_start");
      if (previous && input < previous.inputBytes) issues.push("input_counter_regressed");
      if (previous && output < previous.outputBytes) issues.push("output_counter_regressed");
      if (previous?.duration !== null && previous?.duration !== undefined
          && duration !== null && duration < previous.duration) {
        issues.push("duration_regressed");
      }
      if (previous?.eventTime !== null && previous?.eventTime !== undefined
          && eventTime !== null && eventTime < previous.eventTime) {
        issues.push("event_timestamp_regressed");
      }
      if (!a.labCounterCompatible || !a.fitsPostgresBigint) {
        issues.push("lab_counter_not_representable");
      }
      if (issues.length) {
        classification = "anomaly";
        anomalousRecords++;
      }
      // Keep the last non-anomalous state. A strange capture must never
      // rewrite the comparison baseline for the next diagnostic record.
      if (!previous) sessions.set(key,{
        stopped:a.status==="stop",inputBytes:input,outputBytes:output,
        duration,eventTime,fingerprints:new Set([fingerprint]),
      });
      else {
        previous.fingerprints.add(fingerprint);
        if (!issues.length) {
          previous.stopped = a.status === "stop";
          previous.inputBytes = input;
          previous.outputBytes = output;
          previous.duration = duration;
          previous.eventTime = eventTime;
        }
      }
    }
    records.push({
      index,packetSha256:inspected.packetSha256,
      unverifiedNasIdentifier:a.nasIdentifier,unverifiedSessionId:a.sessionId,
      status:a.status,totalBytes:a.totalBytes,classification,issues,
    });
  }
  return {
    offlineFixtureOnly:true,productionSafe:false,nasIdentityVerified:false,
    replayProtectionVerified:false,sessionAuthorized:false,
    networkActivated:false,billed:false,
    inspected:records.length,possibleRetransmissions,anomalousRecords,records,
  };
}
