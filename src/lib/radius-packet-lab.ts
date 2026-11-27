import { createHash, timingSafeEqual } from 'node:crypto';
import { InputError } from './auth-policy.ts';
import { normalizeRadiusAccountingAttributes, type RadiusAccountingPreview } from './radius-accounting-normalizer.ts';

/**
 * RFC 2866 legacy Accounting-Request authenticator, for OFFLINE LAB CAPTURES ONLY.
 *
 * MD5 + a shared secret is a legacy RADIUS requirement, NOT sufficient NAS
 * identity, replay protection or modern production transport security.
 * NAS-IP-Address, Acct-Delay-Time and Event-Timestamp are displayed only as
 * untrusted, unverified metadata. RFC 2866 retry delays change the packet
 * authenticator and identifier; this parser makes NO deduplication claim.
 * No UDP socket, RADIUS response, network write or database operation here.
 */
const MAX_PACKET_BYTES = 4096;
const MIN_PACKET_BYTES = 20;
const TYPES: Readonly<Record<number, string>> = {
  4:'NAS-IP-Address',
  32:'NAS-Identifier',
  40:'Acct-Status-Type',
  41:'Acct-Delay-Time',
  42:'Acct-Input-Octets',
  43:'Acct-Output-Octets',
  44:'Acct-Session-Id',
  46:'Acct-Session-Time',
  52:'Acct-Input-Gigawords',
  53:'Acct-Output-Gigawords',
  55:'Event-Timestamp',
};
const TEXT_TYPES = new Set([32,44]);

export type OfflineRadiusAccountingInspection = {
  offlineFixtureOnly: true;
  productionSafe: false;
  nasIdentityVerified: false;
  replayProtectionVerified: false;
  radiusTransportTrusted: false;
  legacyRequestAuthenticatorMatched: true;
  packetIdentifier: number;
  packetSha256: string;
  /** Unauthenticated on-wire values. Never use for NAS pairing, entitlement or replay decisions. */
  untrustedTransportHints: {
    nasIpv4Address: string | null;
    acctDelaySeconds: string | null;
    eventTimestampSeconds: string | null;
  };
  accounting: RadiusAccountingPreview;
};

function labSecret(secret: Buffer): void {
  if (!Buffer.isBuffer(secret) || secret.length < 16 || secret.length > 128) {
    throw new InputError('Offline RADIUS fixture requires a 16–128 byte lab-only shared secret.');
  }
}

export function inspectOfflineRadiusAccountingRequest(
  packet: Buffer, sharedSecret: Buffer,
): OfflineRadiusAccountingInspection {
  labSecret(sharedSecret);
  if (!Buffer.isBuffer(packet) || packet.length < MIN_PACKET_BYTES
      || packet.length > MAX_PACKET_BYTES) {
    throw new InputError('Invalid RADIUS accounting packet length.');
  }
  if (packet[0] !== 4) {
    throw new InputError('Only RADIUS Accounting-Request (Code 4) is supported.');
  }
  const declaredLength = packet.readUInt16BE(2);
  // RFC permits trailing UDP padding. The offline fixture intentionally
  // refuses it, so only the exact authenticated bytes are accepted.
  if (declaredLength !== packet.length) {
    throw new InputError('Offline RADIUS packet length must match the encoded length exactly.');
  }
  const header = packet.subarray(0,4);
  const attributes = packet.subarray(20);
  const actualAuthenticator = packet.subarray(4,20);
  const expectedAuthenticator = createHash('md5')
    .update(header).update(Buffer.alloc(16)).update(attributes)
    .update(sharedSecret).digest();
  if (!timingSafeEqual(actualAuthenticator,expectedAuthenticator)) {
    throw new InputError('RADIUS accounting request authenticator mismatch.',401);
  }

  const decoded: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const seen = new Set<number>();
  const untrustedTransportHints: OfflineRadiusAccountingInspection['untrustedTransportHints'] = {
    nasIpv4Address:null,acctDelaySeconds:null,eventTimestampSeconds:null,
  };
  let offset = 20;
  while(offset < packet.length) {
    if (packet.length - offset < 2) {
      throw new InputError('Truncated RADIUS attribute header.');
    }
    const type = packet[offset], length = packet[offset+1];
    if (length < 2 || offset + length > packet.length) {
      throw new InputError('Invalid or truncated RADIUS attribute length.');
    }
    const attributeName = TYPES[type];
    // No pass-through of vendor attributes or unexpected identity fields.
    // Real MikroTik has more attributes: do not interpret this as full NAS
    // compatibility or silently discard data affecting trust decisions.
    if (!attributeName) {
      throw new InputError('Unsupported RADIUS accounting lab attribute type ' + type + '.');
    }
    if (seen.has(type)) {
      throw new InputError('Duplicate RADIUS accounting attribute type ' + type + '.');
    }
    seen.add(type);
    const value = packet.subarray(offset+2,offset+length);
    if (type === 4) {
      if (value.length !== 4) {
        throw new InputError('NAS-IP-Address must contain exactly four IPv4 octets.');
      }
      untrustedTransportHints.nasIpv4Address = Array.from(value).join('.');
    } else if (type === 41 || type === 55) {
      if (value.length !== 4) {
        throw new InputError(attributeName + ' must be a four-octet integer.');
      }
      const valueString = value.readUInt32BE(0).toString();
      if (type === 41) untrustedTransportHints.acctDelaySeconds = valueString;
      else untrustedTransportHints.eventTimestampSeconds = valueString;
    } else if (TEXT_TYPES.has(type)) {
      if (value.length < 1 || value.length > 100) {
        throw new InputError('Invalid RADIUS fixture identifier length.');
      }
      // The strict ASCII format is rechecked in the normalizer.
      const decodedString = value.toString('ascii');
      if (!value.equals(Buffer.from(decodedString,'ascii'))) {
        throw new InputError('RADIUS fixture identifiers must contain safe ASCII.');
      }
      decoded[attributeName] = decodedString;
    } else {
      if (value.length !== 4) {
        throw new InputError(attributeName + ' must be a four-octet integer.');
      }
      decoded[attributeName] = value.readUInt32BE(0);
    }
    offset += length;
  }
  if (!seen.has(32) || !seen.has(40) || !seen.has(44)) {
    throw new InputError('RADIUS lab fixture requires NAS-Identifier, Acct-Status-Type and Acct-Session-Id.');
  }
  const accounting = normalizeRadiusAccountingAttributes(decoded);
  return {
    offlineFixtureOnly:true,
    productionSafe:false,
    nasIdentityVerified:false,
    replayProtectionVerified:false,
    radiusTransportTrusted:false,
    legacyRequestAuthenticatorMatched:true,
    packetIdentifier:packet[1],
    packetSha256:createHash('sha256').update(packet).digest('hex'),
    untrustedTransportHints,
    accounting,
  };
}
