import { createHmac, timingSafeEqual } from 'node:crypto';
// Keep this pure policy directly testable with Node, without an application loader.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid=(raw:unknown):raw is string=>typeof raw==='string'&&UUID.test(raw);

const VERSION='order-page-v1';
const ISO_MICROSECONDS=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const TOKEN_PATTERN=/^[A-Za-z0-9_-]{35,220}\.[A-Za-z0-9_-]{43}$/;
export const CUSTOMER_ORDER_PAGE_SIZE=20;

export type CustomerOrderPagePosition={at:string;id:string};

export class InvalidOrderCursor extends Error {
  constructor() { super('Invalid order history cursor.'); }
}

function validPosition(input:unknown):input is CustomerOrderPagePosition {
  if(!input||typeof input!=='object'||Array.isArray(input))return false;
  const p=input as Record<string,unknown>;
  if(Object.keys(p).length!==2||!ISO_MICROSECONDS.test(String(p.at))||
      !isUuid(p.id)) return false;
  const date=new Date((p.at as string).slice(0,-4)+'Z');
  if(!Number.isFinite(date.getTime()))return false;
  return date.toISOString()===(p.at as string).slice(0,-4)+'Z';
}

function key(customerId:string,sessionTokenHash:string):Buffer {
  if(!isUuid(customerId)||!/^[a-f0-9]{64}$/.test(sessionTokenHash)) {
    throw new InvalidOrderCursor();
  }
  return createHmac('sha256',Buffer.from(sessionTokenHash,'hex'))
    .update(VERSION).update(':').update(customerId).digest();
}

function digest(payload:string,customerId:string,sessionTokenHash:string):string {
  return createHmac('sha256',key(customerId,sessionTokenHash))
    .update(payload).digest('base64url');
}

/**
 * Opaque, tamper-evident cursor bound to the currently authenticated customer
 * AND current session. It contains only the most recent returned page's
 * oldest order creation time and ID; never payment, supplier or secret data.
 *
 * This does not confer authorization: the reader still enforces session
 * validity, exact tenant isolation and PostgreSQL RLS on every page.
 */
export function issueCustomerOrderCursor(
  position:CustomerOrderPagePosition,customerId:string,sessionTokenHash:string,
):string {
  if(!validPosition(position))throw new InvalidOrderCursor();
  const payload=Buffer.from(JSON.stringify({at:position.at,id:position.id})).toString('base64url');
  return payload+'.'+digest(payload,customerId,sessionTokenHash);
}

export function readCustomerOrderCursor(
  raw:string,customerId:string,sessionTokenHash:string,
):CustomerOrderPagePosition {
  if(typeof raw!=='string'||!TOKEN_PATTERN.test(raw))throw new InvalidOrderCursor();
  const [payload,tag]=raw.split('.');
  if(Buffer.from(tag,'base64url').toString('base64url')!==tag) {
    throw new InvalidOrderCursor();
  }
  const calculated=digest(payload,customerId,sessionTokenHash);
  if(!timingSafeEqual(Buffer.from(tag,'base64url'),Buffer.from(calculated,'base64url'))) {
    throw new InvalidOrderCursor();
  }
  let decoded:unknown;
  try {
    const source=Buffer.from(payload,'base64url');
    if(source.toString('base64url')!==payload)throw new InvalidOrderCursor();
    decoded=JSON.parse(source.toString('utf8'));
  } catch { throw new InvalidOrderCursor(); }
  if(!validPosition(decoded))throw new InvalidOrderCursor();
  return decoded;
}
