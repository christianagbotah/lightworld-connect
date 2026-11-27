// Tab-scoped recovery of synthetic stock requests, never credentials or payment data.
export type StockAction='reserve'|'release'|'mark_uncertain'|'confirm_delivery'|'retire';
export type StockRequest={requestId:string;allocationId:string;action:StockAction;expectedVersion:number;agentId?:string;quantity?:number};
export type StockScope={actorId:string;organizationId:string;draftId:string};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const actions=['reserve','release','mark_uncertain','confirm_delivery','retire'];
export function stockRecoveryKey(s:StockScope):string{
 if(!uuid(s.actorId)||!uuid(s.organizationId)||!uuid(s.draftId))throw new Error('Invalid stock recovery scope.');
 return 'lwc:stock-recovery:v1:'+s.actorId+':'+s.organizationId+':'+s.draftId;
}
function checkedBody(value:unknown):StockRequest{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid saved stock request.');
 const b=value as Record<string,unknown>;
 const allowed=['requestId','allocationId','action','expectedVersion','agentId','quantity'];
 if(Object.keys(b).some(k=>!allowed.includes(k))||!uuid(b.requestId)||!uuid(b.allocationId)||typeof b.action!=='string'||!actions.includes(b.action)||typeof b.expectedVersion!=='number'||!Number.isInteger(b.expectedVersion)||b.expectedVersion<0||b.expectedVersion>3999)throw new Error('Invalid saved stock request.');
 const base={requestId:b.requestId,allocationId:b.allocationId,action:b.action as StockAction,expectedVersion:b.expectedVersion};
 if(b.action==='reserve'){
  if(!uuid(b.agentId)||typeof b.quantity!=='number'||!Number.isInteger(b.quantity)||b.quantity<1||b.quantity>1000)throw new Error('Invalid saved reservation.');
  return {...base,agentId:b.agentId,quantity:b.quantity};
 }
 if(b.agentId!==undefined||b.quantity!==undefined)throw new Error('Unexpected saved stock fields.');
 return base;
}
export function encodeStockRecovery(s:StockScope,body:StockRequest):string{
 return JSON.stringify({scope:stockRecoveryKey(s),body:checkedBody(body)});
}
export function decodeStockRecovery(s:StockScope,raw:string):StockRequest{
 if(typeof raw!=='string'||raw.length>2048)throw new Error('Invalid saved stock record.');
 const value:unknown=JSON.parse(raw);
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid saved stock record.');
 const r=value as Record<string,unknown>;
 if(Object.keys(r).length!==2||r.scope!==stockRecoveryKey(s))throw new Error('Saved stock scope mismatch.');
 return checkedBody(r.body);
}
