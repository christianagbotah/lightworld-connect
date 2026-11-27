import { InputError } from './auth-policy.ts';
import { isUuid } from './console-policy.ts';

export type SandboxTriageAction = 'investigating' | 'escalated' | 'on_hold';
export type SandboxTriageReason =
  | 'CI_STALE_LEASE' | 'CI_MOCK_OUTCOME' | 'CI_UNCONFIRMED' | 'CI_OPERATOR_FOLLOWUP';

export function validateSandboxTriageRequest(payload: Record<string, unknown>): {
  action: SandboxTriageAction;
  reasonCode: SandboxTriageReason;
  expectedVersion: number;
  requestId: string;
} {
  const actions = ['investigating','escalated','on_hold'] as const;
  const reasons = ['CI_STALE_LEASE','CI_MOCK_OUTCOME','CI_UNCONFIRMED','CI_OPERATOR_FOLLOWUP'] as const;
  if (!actions.some((action) => action === payload.action)) {
    throw new InputError('Select a supported non-operational review action.');
  }
  if (!reasons.some((reason) => reason === payload.reasonCode)) {
    throw new InputError('Select an approved sandbox review reason.');
  }
  if (!Number.isSafeInteger(payload.expectedVersion) ||
      (payload.expectedVersion as number) < 0 ||
      (payload.expectedVersion as number) >= 10000) {
    throw new InputError('Provide the current review version.');
  }
  if (!isUuid(payload.requestId)) {
    throw new InputError('A unique review request identifier is required.');
  }
  // Do not accept free text, provider credentials, financial evidence or
  // arbitrary JSON that might leak into append-only audit history.
  if (Object.keys(payload).some((key) => ![
    'action','reasonCode','expectedVersion','requestId',
  ].includes(key))) {
    throw new InputError('Review accepts only approved structured fields.');
  }
  return {
    action: payload.action as SandboxTriageAction,
    reasonCode: payload.reasonCode as SandboxTriageReason,
    expectedVersion: payload.expectedVersion as number,
    requestId: payload.requestId as string,
  };
}
