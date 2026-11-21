/**
 * CI-only resolution classification. No result represents a real provider
 * response. Mock ACK must remain AMBIGUOUS, never "succeeded" or activated.
 */
export type OfflineProvisioningSimulation =
  | 'not_sent' | 'mock_ack' | 'mock_nak' | 'unknown';
export type OfflineProvisioningResolution = {
  simulationResult:OfflineProvisioningSimulation;
  reasonCode:'CI_NOT_SENT'|'CI_MOCK_ACK'|'CI_MOCK_NAK'|'CI_UNKNOWN';
  operationState:'failed'|'ambiguous';
};
const RULES={
  not_sent:{reasonCode:'CI_NOT_SENT',operationState:'failed'},
  mock_ack:{reasonCode:'CI_MOCK_ACK',operationState:'ambiguous'},
  mock_nak:{reasonCode:'CI_MOCK_NAK',operationState:'failed'},
  unknown:{reasonCode:'CI_UNKNOWN',operationState:'ambiguous'},
} as const;
export function classifyOfflineProvisioningResolution(input:unknown):
OfflineProvisioningResolution {
  if(typeof input!=='string' || !Object.hasOwn(RULES,input)) {
    throw new TypeError('Expected one of four non-operational CI provisioning outcomes.');
  }
  const result=input as OfflineProvisioningSimulation;
  return {simulationResult:result,...RULES[result]};
}
