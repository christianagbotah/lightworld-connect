'use client';
import {useState} from 'react';
import {planVoucherBatch,rehearseVoucherRedemption,type VoucherRehearsalState} from '@/lib/wifi-voucher-policy';

const fields=[
 {key:'quantity',label:'Voucher quantity',min:1,max:1000,initial:'50'},
 {key:'unitPricePesewas',label:'Unit price (pesewas)',min:1,max:1000000,initial:'500'},
 {key:'allowanceMiB',label:'Data allowance per voucher (MiB)',min:1,max:1048576,initial:'1024'},
 {key:'validityMinutes',label:'Validity per voucher (minutes)',min:1,max:43200,initial:'1440'},
 {key:'commissionBps',label:'Agent commission (basis points; 100 = 1%)',min:0,max:10000,initial:'1250'},
] as const;
type Key=typeof fields[number]['key'];
const money=(pesewas:number)=>'₵'+(pesewas/100).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
export default function VoucherPlanner(){
 const [values,setValues]=useState<Record<Key,string>>({quantity:'50',unitPricePesewas:'500',allowanceMiB:'1024',validityMinutes:'1440',commissionBps:'1250'});
 const [state,setState]=useState<VoucherRehearsalState>('available');
 const [elapsed,setElapsed]=useState('0');
 let plan:ReturnType<typeof planVoucherBatch>|null=null;
 let outcome:ReturnType<typeof rehearseVoucherRedemption>|null=null;
 try{
  if(fields.some(f=>!/^\d+$/.test(values[f.key])))throw new Error('Invalid input');
  plan=planVoucherBatch({currency:'GHS',...Object.fromEntries(fields.map(f=>[f.key,Number(values[f.key])]))});
 }catch{}
 if(plan&&/^\d+$/.test(elapsed)&&Number(elapsed)<=86400){
  try{outcome=rehearseVoucherRedemption({state,issuedAtMs:0,expiresAtMs:plan.validityMinutes*60000,nowMs:Number(elapsed)*60000});}catch{}
 }
 const descriptions={eligible_for_simulation:'Eligible for simulation only',expired:'Expired in simulation',already_redeemed:'Already used in simulation',revoked:'Revoked in simulation'};
 return <section aria-labelledby="voucher-title" style={{marginTop:40}}>
  <h2 id="voucher-title">Wi-Fi voucher batch planner</h2>
  <p>Development-only estimate. No payment, voucher code, redemption or network access is created. 100 pesewas = ₵1.00.</p>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:16,marginBlock:24}}>
   {fields.map(f=><label key={f.key} style={{display:'grid',gap:8}}><span>{f.label}</span>
    <input className="field-select" type="number" min={f.min} max={f.max} step={1} value={values[f.key]} onChange={e=>setValues(v=>({...v,[f.key]:e.target.value}))}/>
   </label>)}
  </div>
  <div aria-live="polite" style={{padding:20,border:'1px solid #385369',borderRadius:16,background:'#102133'}}>
   {plan?<dl><dt>Estimated gross</dt><dd>{money(plan.grossPesewas)}</dd><dt>Estimated agent commission</dt><dd>{money(plan.commissionPesewas)}</dd><dt>Estimated net before taxes and costs</dt><dd>{money(plan.netPesewas)}</dd></dl>:<p>Enter valid whole numbers within the indicated ranges.</p>}
  </div>
  <h3 style={{marginTop:24}}>Redemption rehearsal</h3>
  <p>Choose a fictional state and elapsed time. This does not redeem anything.</p>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:16,marginBlock:16}}>
   <label style={{display:'grid',gap:8}}>Simulated voucher state<select className="field-select" value={state} onChange={e=>setState(e.target.value as VoucherRehearsalState)}><option value="available">Available</option><option value="redeemed">Already used</option><option value="revoked">Revoked</option></select></label>
   <label style={{display:'grid',gap:8}}>Elapsed minutes since simulated issuance<input className="field-select" type="number" min={0} max={86400} step={1} value={elapsed} onChange={e=>setElapsed(e.target.value)}/></label>
  </div>
  <p role="status">{outcome?descriptions[outcome.outcome]:'Enter valid batch and elapsed time assumptions.'}</p>
  <p>Commercial pricing, tax, commission and actual access require approved partners and verified payment and network controls.</p>
 </section>;
}
