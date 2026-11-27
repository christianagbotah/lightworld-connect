import { InputError } from './auth-policy.ts';
import { isUuid } from './console-policy.ts';

export type SignedSandboxReversal = {
  eventId: string;
  originalJournalId: string;
  amountPesewas: number;
  currency: 'GHS';
  reason: string;
};

export function validateSandboxReversal(payload: Record<string,unknown>): SignedSandboxReversal {
  if (!isUuid(payload.eventId) || !isUuid(payload.originalJournalId)) {
    throw new InputError('Valid synthetic reversal event and journal identifiers are required.');
  }
  if (typeof payload.amountPesewas !== 'number'
    || !Number.isSafeInteger(payload.amountPesewas) || payload.amountPesewas <= 0) {
    throw new InputError('Invalid synthetic reversal amount.');
  }
  if (payload.currency !== 'GHS') throw new InputError('Invalid synthetic reversal currency.');
  if (typeof payload.reason !== 'string'
    || payload.reason !== payload.reason.trim()
    || payload.reason.length < 12 || payload.reason.length > 240
    || /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(payload.reason)) {
    throw new InputError('A 12–240 character printable synthetic reversal reason is required.');
  }
  return {
    eventId:payload.eventId, originalJournalId:payload.originalJournalId,
    amountPesewas:payload.amountPesewas, currency:'GHS', reason:payload.reason,
  };
}
