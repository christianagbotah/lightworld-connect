import { InputError } from './auth-policy.ts';
import { isUuid } from './console-policy.ts';

export type LabWifiAccountingEvent = {
  eventId: string;
  gatewayId: string;
  sessionKey: string;
  sequence: number;
  kind: 'start' | 'interim' | 'stop';
  inputOctets: number;
  outputOctets: number;
  quotaBytes?: number; // Optional at the first synthetic START only.
};
export type LabWifiSnapshot = {
  sequence: number; state: 'active' | 'stopped';
  inputOctets: number; outputOctets: number;
  quotaBytes?: number | null;
  quotaReached?: boolean;
  totalOctets?: string;
  remainingOctets?: string | null;
};
export type LabWifiDecision =
  'applied' | 'ignored_old' | 'ignored_final' | 'rejected_counter' | 'invalid_transition';

export function validateLabWifiEvent(input: Record<string,unknown>): LabWifiAccountingEvent {
  if (!isUuid(input.eventId) || !isUuid(input.gatewayId)) {
    throw new InputError('Invalid lab event or gateway identifier.');
  }
  if (typeof input.sessionKey !== 'string' ||
    !/^[A-Za-z0-9._:-]{6,100}$/.test(input.sessionKey)) {
    throw new InputError('Invalid lab session key.');
  }
  if (!Number.isSafeInteger(input.sequence) || (input.sequence as number) < 1 ||
      (input.sequence as number) > 1000000000) {
    throw new InputError('Invalid accounting sequence.');
  }
  if (input.kind !== 'start' && input.kind !== 'interim' && input.kind !== 'stop') {
    throw new InputError('Invalid accounting event kind.');
  }
  for (const name of ['inputOctets','outputOctets'] as const) {
    if (typeof input[name] !== 'number' || !Number.isSafeInteger(input[name]) ||
      (input[name] as number) < 0) {
      throw new InputError('Accounting counters must be nonnegative safe integers.');
    }
  }
  if (input.quotaBytes !== undefined && (
    input.kind !== 'start' || typeof input.quotaBytes !== 'number'
    || !Number.isSafeInteger(input.quotaBytes) || input.quotaBytes < 1
  )) {
    throw new InputError('A positive safe-integer lab quota is permitted only on start events.');
  }
  return {
    eventId: input.eventId, gatewayId: input.gatewayId,
    sessionKey: input.sessionKey, sequence: input.sequence as number,
    kind: input.kind,
    inputOctets: input.inputOctets as number, outputOctets: input.outputOctets as number,
    ...(input.quotaBytes !== undefined ? { quotaBytes: input.quotaBytes as number } : {}),
  };
}

export function decideLabWifiEvent(
  current: LabWifiSnapshot | null, event: LabWifiAccountingEvent,
): LabWifiDecision {
  if (!current) {
    return event.kind === 'start' && event.sequence === 1 &&
      event.inputOctets === 0 && event.outputOctets === 0
      ? 'applied' : 'invalid_transition';
  }
  if (event.sequence <= current.sequence) return 'ignored_old';
  if (current.state === 'stopped') return 'ignored_final';
  if (event.kind === 'start') return 'invalid_transition';
  if (event.inputOctets < current.inputOctets ||
      event.outputOctets < current.outputOctets) return 'rejected_counter';
  return 'applied';
}
