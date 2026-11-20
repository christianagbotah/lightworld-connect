import { InputError } from './auth-policy.ts';

export const gatewayFieldCheckKeys = [
  'physical_installation','power_backup','guest_isolation',
  'radius_lab','traffic_lab',
] as const;
export type GatewayFieldCheckKey = typeof gatewayFieldCheckKeys[number];
export type GatewayFieldReportedStatus = 'not_tested'|'reported_pass'|'reported_fail';

export function validateGatewayFieldReport(raw:Record<string,unknown>):{
  checkKey:GatewayFieldCheckKey;
  reportedStatus:GatewayFieldReportedStatus;
  expectedVersion:number;
  note:string;
} {
  const key=raw.checkKey;
  if(typeof key!=='string' ||
    !gatewayFieldCheckKeys.includes(key as GatewayFieldCheckKey)) {
    throw new InputError('Choose a supported gateway field check.');
  }
  if(raw.reportedStatus!=='not_tested'
    && raw.reportedStatus!=='reported_pass'
    && raw.reportedStatus!=='reported_fail') {
    throw new InputError('Choose a self-reported field finding.');
  }
  if(typeof raw.expectedVersion!=='number'
    || !Number.isSafeInteger(raw.expectedVersion)
    || raw.expectedVersion<0 || raw.expectedVersion>=1000000) {
    throw new InputError('Refresh the gateway checklist before submitting.',409);
  }
  if(typeof raw.note!=='string'
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw.note)
    || raw.note!==raw.note.trim()
    || raw.note.length<15 || raw.note.length>600) {
    throw new InputError('Provide a single-line field note of 15–600 printable characters.');
  }
  // Passwords, router secrets, OTPs and credentials must never be captured
  // by the plain-text field evidence workflow.
  if(/(?:password|secret|api\s*key|token|private\s*key)\s*[:=]/i.test(raw.note)) {
    throw new InputError('Do not enter credentials, secrets or access tokens in field notes.');
  }
  return {checkKey:key as GatewayFieldCheckKey,
    reportedStatus:raw.reportedStatus,expectedVersion:raw.expectedVersion,
    note:raw.note};
}
