// Development-only rules for prepaid Wi-Fi voucher planning and rehearsal.
// This module does not generate redeemable codes, accept payments or authorize access.
import { InputError } from './auth-policy.ts';

function integer(value:unknown, min:number, max:number, name:string):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)
    throw new InputError(name+' must be a whole number between '+min+' and '+max+'.');
  return value;
}

export function planVoucherBatch(input:Record<string,unknown>) {
  if(input.currency!=='GHS') throw new InputError('Ghana pilot voucher planning uses GHS.');
  const quantity=integer(input.quantity,1,1000,'Quantity');
  const unitPricePesewas=integer(input.unitPricePesewas,1,1000000,'Unit price in pesewas');
  const allowanceMiB=integer(input.allowanceMiB,1,1048576,'Data allowance in MiB');
  const validityMinutes=integer(input.validityMinutes,1,43200,'Validity in minutes');
  const commissionBps=integer(input.commissionBps,0,10000,'Commission in basis points');
  const grossPesewas=quantity*unitPricePesewas;
  // Round once per proposed batch; no per-voucher rounding drift.
  const commissionPesewas=Math.floor(grossPesewas*commissionBps/10000);
  return {currency:'GHS' as const,quantity,unitPricePesewas,allowanceMiB,validityMinutes,commissionBps,
    grossPesewas,commissionPesewas,netPesewas:grossPesewas-commissionPesewas,
    developmentOnly:true as const, paymentVerified:false as const,
    voucherIssued:false as const, networkActivated:false as const};
}

export type VoucherRehearsalState='available'|'redeemed'|'revoked';
export function rehearseVoucherRedemption(input:Record<string,unknown>) {
  if(input.state!=='available'&&input.state!=='redeemed'&&input.state!=='revoked')
    throw new InputError('Unsupported simulated voucher state.');
  const issuedAt=integer(input.issuedAtMs,0,8640000000000000,'Issue time');
  const expiresAt=integer(input.expiresAtMs,1,8640000000000000,'Expiry time');
  const now=integer(input.nowMs,0,8640000000000000,'Rehearsal time');
  if(expiresAt<=issuedAt||now<issuedAt)throw new InputError('Invalid simulated voucher timeline.');
  const outcome:'revoked'|'already_redeemed'|'expired'|'eligible_for_simulation'=input.state==='revoked'?'revoked':input.state==='redeemed'?'already_redeemed':
    now>=expiresAt?'expired':'eligible_for_simulation';
  return {outcome,developmentOnly:true as const,redeemed:false as const,
    paymentVerified:false as const,networkActivated:false as const};
}
