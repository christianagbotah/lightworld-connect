import { InputError } from './auth-policy.ts';

/**
 * Preview only. These are decoded *attribute values*, never an authenticated
 * RADIUS packet. Actual RADIUS Accounting-Request authenticity, NAS identity,
 * retransmission behavior and session authorization must be implemented in a
 * separately isolated and audited gateway service.
 *
 * RFC 2869: counter = Gigawords * 2^32 + Octets. The RouterOS labels are
 * preserved verbatim: never guess client upload/download direction from names.
 */
const U32_MAX = 0xffff_ffffn;
const PG_I64_MAX = 0x7fff_ffff_ffff_ffffn;
const JS_SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);

export type RadiusAccountingStatus = 'start' | 'interim' | 'stop';
export type RadiusAccountingPreview = {
  previewOnly: true;
  authenticatedNas: false;
  gatewayPaired: false;
  sessionAuthorized: false;
  billed: false;
  requiresTrustedNasMapping: true;
  requiresTrustedSequenceAndEventId: true;
  nasIdentifier: string;
  sessionId: string;
  status: RadiusAccountingStatus;
  inputOctets: string;
  inputGigawords: string;
  outputOctets: string;
  outputGigawords: string;
  inputBytes: string;
  outputBytes: string;
  totalBytes: string;
  durationSeconds: string | null;
  fitsPostgresBigint: boolean;
  labCounterCompatible: boolean;
};

function u32(value: unknown, field: string, required: boolean): bigint {
  if (value === undefined && !required) return 0n;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new InputError(field + ' must be an unsigned 32-bit decimal integer.');
  }
  // JSON numeric tokens are safe here because this field is at most 2^32-1.
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new InputError(field + ' must be an unsigned 32-bit decimal integer.');
  }
  const str = String(value);
  if (!/^(0|[1-9][0-9]{0,9})$/.test(str)) {
    throw new InputError(field + ' must be an unsigned 32-bit decimal integer.');
  }
  const num = BigInt(str);
  if (num > U32_MAX) {
    throw new InputError(field + ' exceeds the unsigned 32-bit range.');
  }
  return num;
}

function accountingStatus(raw: unknown): RadiusAccountingStatus {
  if (raw === 'Start' || raw === 1) return 'start';
  if (raw === 'Interim-Update' || raw === 3) return 'interim';
  if (raw === 'Stop' || raw === 2) return 'stop';
  throw new InputError('Acct-Status-Type must be Start, Interim-Update or Stop.');
}

export function normalizeRadiusAccountingAttributes(input: Record<string, unknown>): RadiusAccountingPreview {
  const supported = new Set([
    'Acct-Status-Type','Acct-Session-Id','NAS-Identifier','Acct-Session-Time',
    'Acct-Input-Octets','Acct-Output-Octets','Acct-Input-Gigawords',
    'Acct-Output-Gigawords',
  ]);
  if (Object.keys(input).some((key) => !supported.has(key))) {
    throw new InputError('Unexpected attribute in the decoded RADIUS lab fixture.');
  }
  const sessionId = input['Acct-Session-Id'];
  const nasIdentifier = input['NAS-Identifier'];
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9._:-]{6,100}$/.test(sessionId)) {
    throw new InputError('A safe Acct-Session-Id is required.');
  }
  if (typeof nasIdentifier !== 'string' || !/^[A-Za-z0-9._:-]{3,80}$/.test(nasIdentifier)) {
    throw new InputError('A safe NAS-Identifier is required.');
  }
  const status = accountingStatus(input['Acct-Status-Type']);
  const isStart = status === 'start';
  const inputOctets = u32(input['Acct-Input-Octets'],'Acct-Input-Octets',!isStart);
  const outputOctets = u32(input['Acct-Output-Octets'],'Acct-Output-Octets',!isStart);
  if (input['Acct-Input-Gigawords'] !== undefined && input['Acct-Input-Octets'] === undefined
    || input['Acct-Output-Gigawords'] !== undefined && input['Acct-Output-Octets'] === undefined) {
    throw new InputError('Gigawords requires its matching Octets attribute.');
  }
  const inputGigawords = u32(input['Acct-Input-Gigawords'],'Acct-Input-Gigawords',false);
  const outputGigawords = u32(input['Acct-Output-Gigawords'],'Acct-Output-Gigawords',false);
  const durationSeconds = input['Acct-Session-Time'] === undefined ? null
    : u32(input['Acct-Session-Time'],'Acct-Session-Time',true);
  if (isStart && (inputOctets !== 0n || outputOctets !== 0n
    || inputGigawords !== 0n || outputGigawords !== 0n)) {
    throw new InputError('Start fixture must not claim previously consumed bytes.');
  }
  const inputBytes = (inputGigawords << 32n) + inputOctets;
  const outputBytes = (outputGigawords << 32n) + outputOctets;
  const totalBytes = inputBytes + outputBytes;
  return {
    previewOnly:true, authenticatedNas:false, gatewayPaired:false,
    sessionAuthorized:false,billed:false,
    requiresTrustedNasMapping:true,requiresTrustedSequenceAndEventId:true,
    nasIdentifier,sessionId,status,
    inputOctets:inputOctets.toString(),inputGigawords:inputGigawords.toString(),
    outputOctets:outputOctets.toString(),outputGigawords:outputGigawords.toString(),
    inputBytes:inputBytes.toString(),outputBytes:outputBytes.toString(),
    totalBytes:totalBytes.toString(),
    durationSeconds:durationSeconds?.toString() ?? null,
    fitsPostgresBigint:inputBytes <= PG_I64_MAX && outputBytes <= PG_I64_MAX
      && totalBytes <= PG_I64_MAX,
    labCounterCompatible:inputBytes <= JS_SAFE_MAX && outputBytes <= JS_SAFE_MAX
      && totalBytes <= JS_SAFE_MAX,
  };
}
