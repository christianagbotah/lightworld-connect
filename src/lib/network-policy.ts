import { InputError } from './auth-policy.ts';

function printable(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new InputError(label + ' is required.');
  // Check raw input first: trim()/whitespace folding can erase control characters.
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) {
    throw new InputError(label + ' must contain ' + min + ' to ' + max + ' printable characters.');
  }
  const text = value.trim().replace(/\s+/g,' ');
  if (text.length < min || text.length > max) {
    throw new InputError(label + ' must contain ' + min + ' to ' + max + ' printable characters.');
  }
  return text;
}

function coordinate(value: unknown, label: string, limit: number): number | null {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new InputError('Enter a valid ' + label + '.');
  }
  return Math.round(value * 1e7) / 1e7;
}

export function validatePilotSite(input: Record<string,unknown>) {
  const name = printable(input.name,'Site name',3,120);
  const addressText = printable(input.addressText,'Site address',8,500);
  const region = printable(input.region,'Region or province',2,100);
  const countryCode = input.countryCode === undefined || input.countryCode === ''
    ? 'GH' : input.countryCode;
  if (typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode)) {
    throw new InputError('Use a two-letter uppercase country code.');
  }
  const latitude = coordinate(input.latitude,'latitude',90);
  const longitude = coordinate(input.longitude,'longitude',180);
  if ((latitude === null) !== (longitude === null)) {
    throw new InputError('Provide both latitude and longitude, or leave both blank.');
  }
  return { name, addressText, region, countryCode, latitude, longitude };
}


export type PilotSiteReviewState = 'pending' | 'approved' | 'suspended';

export function validatePilotSiteReview(input: Record<string,unknown>): {
  expectedStatus: PilotSiteReviewState; status: PilotSiteReviewState; note: string;
} {
  const allowed: PilotSiteReviewState[] = ['pending','approved','suspended'];
  if (!allowed.includes(input.expectedStatus as PilotSiteReviewState)
      || !allowed.includes(input.status as PilotSiteReviewState)) {
    throw new InputError('Choose an existing site status and a valid review decision.');
  }
  const note = printable(input.note,'Site review note',12,500);
  const expectedStatus = input.expectedStatus as PilotSiteReviewState;
  const status = input.status as PilotSiteReviewState;
  if (status !== expectedStatus) {
    const valid = (expectedStatus === 'pending' && (status === 'approved' || status === 'suspended'))
      || (expectedStatus === 'approved' && status === 'suspended')
      || (expectedStatus === 'suspended' && status === 'pending');
    if (!valid) throw new InputError('Invalid review transition. Suspended locations must return to pending before approval.',409);
  }
  return { expectedStatus,status,note };
}

export function validateProposedGateway(input: Record<string,unknown>) {
  const nasId = typeof input.nasId === 'string' ? input.nasId.trim() : '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{4,79}$/.test(nasId)) {
    throw new InputError('Gateway NAS ID must contain 5–80 letters, numbers, dots, dashes, underscores or colons.');
  }
  const publicLabel = input.publicLabel === undefined || input.publicLabel === ''
    ? null : printable(input.publicLabel,'Gateway label',2,120);
  if (input.gatewayType !== undefined && input.gatewayType !== 'mikrotik') {
    throw new InputError('Only MikroTik pilot gateways are supported at this stage.');
  }
  return { nasId, publicLabel, gatewayType: 'mikrotik' as const };
}

export const SITE_KINDS = ['unspecified','rural_community','market','school','health_facility','worship','event','business','transit','other'] as const;
export const BACKHAUL_KINDS = ['unknown','satellite','fibre','fixed_wireless','mobile','hybrid'] as const;
export const POWER_KINDS = ['unknown','grid','solar_battery','grid_battery','hybrid'] as const;

function proposalChoice<T extends string>(raw:unknown,choices:readonly T[],fallback:T,label:string):T {
  if(raw===undefined)return fallback;
  if(typeof raw!=='string'||!choices.includes(raw as T))throw new InputError('Choose a valid '+label+'.');
  return raw as T;
}
export function validateSiteFeasibility(input:Record<string,unknown>){
  const peak=input.estimatedPeakUsers;
  if(peak!==undefined&&peak!==null&&(typeof peak!=='number'||!Number.isSafeInteger(peak)||peak<1||peak>10000))
    throw new InputError('Estimated peak users must be a whole number from 1 to 10000.');
  return {
    siteKind:proposalChoice(input.siteKind,SITE_KINDS,'unspecified','site type'),
    proposedBackhaul:proposalChoice(input.proposedBackhaul,BACKHAUL_KINDS,'unknown','backhaul'),
    proposedPower:proposalChoice(input.proposedPower,POWER_KINDS,'unknown','power source'),
    estimatedPeakUsers:typeof peak==='number'?peak:null,
  };
}
