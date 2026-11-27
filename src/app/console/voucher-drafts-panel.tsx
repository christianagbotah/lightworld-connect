'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import VoucherReviewPanel from './voucher-review-panel';
import VoucherStockPanel from './voucher-stock-panel';
import {planVoucherBatch} from '@/lib/wifi-voucher-policy';
type Draft={id:string;quantity:number;unitPricePesewas:number;allowanceMiB:number;validityMinutes:number;commissionBps:number;grossPesewas:string;commissionPesewas:string;netPesewas:string;createdAt:string};
type Response={error?:string;drafts?:Draft[];developmentOnly?:boolean;paymentVerified?:boolean;voucherIssued?:boolean;networkActivated?:boolean};
const fields=[
 ['quantity','Quantity',1,1000],
 ['unitPricePesewas','Unit price (pesewas)',1,1000000],
 ['allowanceMiB','Allowance per voucher (MiB)',1,1048576],
 ['validityMinutes','Validity (minutes)',1,43200],
 ['commissionBps','Commission (basis points)',0,10000],
] as const;
type Key=typeof fields[number][0];
const money=(v:string|number)=>'₵'+(Number(v)/100).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
export default function VoucherDraftsPanel({organizationId,actorId,canCreate}:{organizationId:string;actorId:string;canCreate:boolean}){
 const [values,setValues]=useState<Record<Key,string>>({quantity:'50',unitPricePesewas:'500',allowanceMiB:'1024',validityMinutes:'1440',commissionBps:'1250'});
 const [drafts,setDrafts]=useState<Draft[]>([]);
 const [loading,setLoading]=useState(true);
 const [available,setAvailable]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [refresh,setRefresh]=useState(0);
 const retry=useRef<{fingerprint:string;requestId:string}|null>(null);
 const submitting=useRef(false);
 const endpoint='/api/console/organizations/'+encodeURIComponent(organizationId)+'/voucher-drafts';
 let plan:ReturnType<typeof planVoucherBatch>|null=null;
 try{
  if(fields.some(([k])=>!/^\d+$/.test(values[k])))throw new Error('Invalid');
  plan=planVoucherBatch({currency:'GHS',...Object.fromEntries(fields.map(([k])=>[k,Number(values[k])]))});
 }catch{}
 useEffect(()=>{
  const controller=new AbortController();
  setLoading(true);setError('');
  void (async()=>{
   try{
    const r=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
    const data=await r.json() as Response;
    if(controller.signal.aborted)return;
    if(!r.ok||data.developmentOnly!==true||data.voucherIssued!==false||data.paymentVerified!==false||data.networkActivated!==false||!Array.isArray(data.drafts))throw new Error(data.error||'Draft history unavailable.');
    setDrafts(data.drafts);setAvailable(true);
   }catch(e){
    if(!controller.signal.aborted){setDrafts([]);setAvailable(false);setError(e instanceof Error?e.message:'Draft history unavailable.');}
   }finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return()=>controller.abort();
 },[endpoint,refresh]);
 async function submit(event:FormEvent){
  event.preventDefault();
  if(!plan||!available||!canCreate||submitting.current)return;
  const payload={currency:'GHS',quantity:plan.quantity,unitPricePesewas:plan.unitPricePesewas,allowanceMiB:plan.allowanceMiB,validityMinutes:plan.validityMinutes,commissionBps:plan.commissionBps};
  const fingerprint=JSON.stringify(payload);
  if(!retry.current||retry.current.fingerprint!==fingerprint)retry.current={fingerprint,requestId:crypto.randomUUID()};
  const requestId=retry.current.requestId;
  submitting.current=true;setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,requestId})});
   const data=await r.json() as Response;
   if(!r.ok||data.developmentOnly!==true||data.voucherIssued!==false||data.networkActivated!==false||data.paymentVerified!==false)throw new Error(data.error||'Could not save estimate.');
   retry.current=null;setNotice('Draft saved. No voucher was issued and no payment or access was created.');setRefresh(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Could not save estimate. Retry the same values to reconcile.');}
  finally{submitting.current=false;setBusy(false);}
 }
 return <section aria-label="Wi-Fi voucher draft management">
  <div className="console-section-divider"/>
  <h3 className="console-section-heading">Wi-Fi voucher batch drafts</h3>
  <p className="console-pilot-note">Development estimates only. These are not issued vouchers, sales, invoices or network access. Latest 50 drafts for this organization.</p>
  <button type="button" className="console-small-button" disabled={loading||busy} onClick={()=>setRefresh(x=>x+1)}>Refresh voucher drafts</button>
  {loading&&<p role="status">Loading voucher drafts…</p>}
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {available&&!loading&&<><div className="console-pilot-list">
   {drafts.length===0&&<p className="console-empty">No voucher drafts yet.</p>}
   {drafts.map(d=><article key={d.id} className="console-pilot-note">
    <strong>{d.quantity} vouchers · {money(d.unitPricePesewas)} each</strong>
    <p>{d.allowanceMiB.toLocaleString()} MiB each · {d.validityMinutes} minutes · {d.commissionBps/100}% commission</p>
    <p>Gross {money(d.grossPesewas)} · Commission {money(d.commissionPesewas)} · Net {money(d.netPesewas)}</p>
    <small>{new Date(d.createdAt).toLocaleString()}</small>
    <VoucherReviewPanel organizationId={organizationId} draftId={d.id}/>
    <VoucherStockPanel actorId={actorId} organizationId={organizationId} draftId={d.id} canManage={canCreate}/>
   </article>)}
  </div>
  {canCreate?<form className="console-pilot-form" onSubmit={submit}>
   <h4>New draft estimate</h4>
   <div className="console-pilot-grid">{fields.map(([key,label,min,max])=><label key={key}>{label}<input required type="number" min={min} max={max} step={1} disabled={busy} value={values[key]} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/></label>)}</div>
   <p aria-live="polite">{plan?'Gross '+money(plan.grossPesewas)+' · Commission '+money(plan.commissionPesewas)+' · Net '+money(plan.netPesewas):'Enter valid whole numbers in the indicated ranges.'}</p>
   <button type="submit" className="console-small-button" disabled={!plan||busy}>{busy?'Saving…':'Save development estimate'}</button>
  </form>:<p>Read-only access. A recently authenticated organization administrator is required to save estimates.</p>}</>}
 </section>;
}
