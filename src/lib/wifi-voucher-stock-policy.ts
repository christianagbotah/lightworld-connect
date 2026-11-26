// Pure noncommercial stock rehearsal. Inputs must be trusted server snapshots.
type State='reserved'|'uncertain'|'delivered'|'released'|'retired';
type Allocation={id:string;agentId:string;quantity:number;state:State};
type Batch={organizationId:string;batchId:string;quantity:number;reviewState:'approved';version:number;allocations:readonly Allocation[]};
type Agent={id:string;organizationId:string;status:'registered'|'suspended'};
type Action={kind:'reserve';id:string;quantity:number;agent:Agent}|{kind:'release'|'mark_uncertain'|'confirm_delivery'|'retire';id:string};
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const quantity=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=1&&n<=1000;
const states=['reserved','uncertain','delivered','released','retired'];
export function stockSummary(batch:Batch){
 if(!batch||!uuid(batch.organizationId)||!uuid(batch.batchId)||!quantity(batch.quantity)||batch.reviewState!=='approved'||!Number.isSafeInteger(batch.version)||batch.version<0||batch.version>=Number.MAX_SAFE_INTEGER||!Array.isArray(batch.allocations)||batch.allocations.length>1000)throw new Error('Invalid approved stock snapshot.');
 const ids=new Set<string>();
 const counts={reserved:0,uncertain:0,delivered:0,released:0,retired:0};
 for(const a of batch.allocations){
  if(!a||!uuid(a.id)||!uuid(a.agentId)||!quantity(a.quantity)||!states.includes(a.state)||ids.has(a.id))throw new Error('Invalid stock allocation snapshot.');
  ids.add(a.id);
  counts[a.state as State]+=a.quantity;
 }
 const committed=counts.reserved+counts.uncertain+counts.delivered+counts.retired;
 if(committed>batch.quantity)throw new Error('Stock capacity exceeded.');
 return {...counts,available:batch.quantity-committed,committed};
}
export function rehearseStockTransition(batch:Batch,action:Action,expectedVersion:number){
 const before=stockSummary(batch);
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion!==batch.version)throw new Error('Stock version changed.');
 if(!action||!uuid(action.id))throw new Error('Invalid allocation identifier.');
 const rows=batch.allocations.map(a=>({...a}));
 const found=rows.find(a=>a.id===action.id);
 if(action.kind==='reserve'){
  if(found||rows.length>=1000||!quantity(action.quantity)||action.quantity>before.available)throw new Error('Reservation exceeds available stock or duplicates allocation.');
  if(!action.agent||!uuid(action.agent.id)||action.agent.organizationId!==batch.organizationId||action.agent.status!=='registered')throw new Error('Registered organization agent required.');
  rows.push({id:action.id,agentId:action.agent.id,quantity:action.quantity,state:'reserved'});
 }else{
  if(!found)throw new Error('Allocation unavailable.');
  if(action.kind==='release'&&found.state==='reserved')found.state='released';
  else if(action.kind==='mark_uncertain'&&found.state==='reserved')found.state='uncertain';
  else if(action.kind==='confirm_delivery'&&(found.state==='reserved'||found.state==='uncertain'))found.state='delivered';
  else if(action.kind==='retire'&&(found.state==='uncertain'||found.state==='delivered'))found.state='retired';
  else throw new Error('Stock transition not permitted.');
 }
 const next:Batch={...batch,version:batch.version+1,allocations:rows};
 return {batch:next,summary:stockSummary(next),developmentOnly:true as const,stockIsRehearsal:true as const,voucherIssued:false as const,deliveryPerformed:false as const,paymentVerified:false as const,networkActivated:false as const};
}
