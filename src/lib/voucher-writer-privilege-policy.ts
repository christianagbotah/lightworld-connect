// Fail closed if any required privilege probe is missing or unexpected.
export function isRestrictedVoucherWriter(status:unknown,role:string):boolean {
 if(!status||typeof status!=='object'||! /^[a-z_][a-z0-9_]{0,62}$/.test(role))return false;
 const s=status as Record<string,unknown>;
 return s.actual===role&&s.login===role&&s.elevated===false&&s.unsafe===false&&
  s.role_membership===false&&s.schema_create===false&&s.sequence_access===false&&
  s.row_security==='on'&&s.permitted===true;
}
