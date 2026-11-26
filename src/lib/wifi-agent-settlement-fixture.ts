// Pure projection of synthetic, reconciled sale evidence; no ledger or payout writes.
export type Sale={id:string;voucherId:string;agentId:string;organizationId:string;batchId:string;currency:'GHS';grossPesewas:number;paymentJournalId:string;refund?:{journalId:string;amountPesewas:number}};
export type Batch={organizationId:string;batchId:string;quantity:number;unitPricePesewas:number;commissionBps:number};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const int=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const flags={developmentOnly:true,settlementIsRehearsal:true,paymentVerified:false,payoutAuthorized:false,payoutPerformed:false,ledgerPosted:false} as const;
export function projectAgentSettlement(batch:Batch,agentId:string,sales:readonly Sale[],previousCommissionPesewas:number){
 if(!batch||!uuid(batch.organizationId)||!uuid(batch.batchId)||!uuid(agentId)||!int(batch.quantity,1,1000)||!int(batch.unitPricePesewas,1,1000000)||!int(batch.commissionBps,0,10000)||!Array.isArray(sales)||sales.length>batch.quantity||!int(previousCommissionPesewas,0,1000000000))throw new Error('Invalid settlement fixture.');
 const ids=new Set<string>(),vouchers=new Set<string>(),journals=new Set<string>();
 let gross=0n,refund=0n;
 for(const s of sales){
  if(!s||![s.id,s.voucherId,s.paymentJournalId].every(uuid)||s.organizationId!==batch.organizationId||s.batchId!==batch.batchId||s.agentId!==agentId||s.currency!=='GHS'||s.grossPesewas!==batch.unitPricePesewas||ids.has(s.id)||vouchers.has(s.voucherId)||journals.has(s.paymentJournalId))throw new Error('Invalid or duplicate sale evidence.');
  ids.add(s.id);vouchers.add(s.voucherId);journals.add(s.paymentJournalId);gross+=BigInt(s.grossPesewas);
  if(s.refund!==undefined){
   // Existing sandbox ledger supports full reversals only. Do not invent partial refund evidence.
   if(!s.refund||!uuid(s.refund.journalId)||journals.has(s.refund.journalId)||s.refund.amountPesewas!==s.grossPesewas)throw new Error('Invalid or duplicate full reversal evidence.');
   journals.add(s.refund.journalId);refund+=BigInt(s.refund.amountPesewas);
  }
 }
 const net=gross-refund;
 // Round once for the agent/batch cumulative retained sales, not once per voucher.
 const earned=net*BigInt(batch.commissionBps)/10000n;
 const maxEarned=BigInt(batch.quantity)*BigInt(batch.unitPricePesewas)*BigInt(batch.commissionBps)/10000n;
 const prior=BigInt(previousCommissionPesewas);
 if(prior>maxEarned)throw new Error('Prior commission exceeds batch ceiling.');
 const delta=earned-prior;
 return {...flags,currency:'GHS' as const,organizationId:batch.organizationId,batchId:batch.batchId,agentId,saleCount:sales.length,grossPesewas:gross.toString(),refundedPesewas:refund.toString(),netSalesPesewas:net.toString(),commissionPesewas:earned.toString(),operatorNetPesewas:(net-earned).toString(),previousCommissionPesewas:prior.toString(),commissionAdjustmentPesewas:delta.toString(),reviewRecoveryPesewas:(delta<0n?-delta:0n).toString(),reviewPayablePesewas:(delta>0n?delta:0n).toString()};
}
