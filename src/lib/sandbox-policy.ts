import { InputError } from './auth-policy.ts';
import { isUuid } from './console-policy.ts';

export type VerifiedSandboxEvent = {
  eventId: string;
  intentId: string;
  result: 'confirmed' | 'rejected';
  amountPesewas: number;
  currency: string;
  providerReference: string;
};

export function validateSandboxEvent(data: Record<string, unknown>): VerifiedSandboxEvent {
  if (!isUuid(data.eventId) || !isUuid(data.intentId)) {
    throw new InputError('Invalid sandbox event identifiers.');
  }
  if (data.result !== 'confirmed' && data.result !== 'rejected') {
    throw new InputError('Invalid sandbox event result.');
  }
  if (typeof data.amountPesewas !== 'number' || !Number.isSafeInteger(data.amountPesewas) || data.amountPesewas < 0) {
    throw new InputError('Invalid sandbox amount.');
  }
  if (typeof data.currency !== 'string' || !/^[A-Z]{3}$/.test(data.currency)) {
    throw new InputError('Invalid sandbox currency.');
  }
  if (typeof data.providerReference !== 'string' || !/^[a-zA-Z0-9_-]{8,120}$/.test(data.providerReference)) {
    throw new InputError('Invalid sandbox reference.');
  }
  return {
    eventId: data.eventId, intentId: data.intentId,
    result: data.result, amountPesewas: data.amountPesewas,
    currency: data.currency, providerReference: data.providerReference,
  };
}
