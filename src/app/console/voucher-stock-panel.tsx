'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AlertTriangle,Package,RefreshCcw} from 'lucide-react';
type State='reserved'|'released'|'uncertain'|'delivered'|'retired';
type Action='reserve'|'release'|'mark_uncertain'|'confirm_delivery'|'retire';
type Allocation={id:string;quantity:number;agentCode:string;agentLabel:string;state:State;latestVersion:number};
type Agent={id:string;code:string;label:string};
type Snapshot={version:number;approvedQuantity:number;available:number;reserved:number;uncertain:number;delivered:number;released:number;retired:number;allocationCount:number;allocations:Allocation[];eligibleAgents:Agent[];historyLimit:number;agentLimit:number};
type Safety={developmentOnly?:boolean;stockIsRehearsal?:boolean;voucherIssued?:boolean;deliveryPerformed?:boolean;paymentVerified?:boolean;networkActivated?:boolean;error?:string};
type Payload={action:Action;allocationId?:string;agentId?:string;quantity?:number;expectedVersion:number};
const safe=(x:Safety)=>x.developmentOnly===true&&x.stockIsRehearsal===true&&x.voucherIssued===false&&x.deliveryPerformed===false&&x.paymentVerified===false&&x.networkActivated===false;
const labels:Record<State,string>={reserved:'Reserved',released:'Released',uncertain:'Uncertain',delivered:'Delivered (test)',retired:'Retired'};
const actions:Record<State,Action[]>={reserved:['release','mark_uncertain','confirm_delivery'],uncertain:['confirm_delivery','retire'],delivered:['retire'],released:[],retired:[]};
const actionLabels:Record<Action,string>={reserve:'Reserve stock',release:'Release',mark_uncertain:'Mark uncertain',confirm_delivery:'Confirm test delivery',retire:'Retire'};
const valid=(s:Snapshot)=>Number.isInteger(s.version)&&s.version>=0&&[s.approvedQuantity,s.available,s.reserved,s.uncertain,s.delivered,s.released,s.retired,s.allocationCount].every(n=>Number.isSafeInteger(n)&&n>=0)&&s.approvedQuantity===s.available+s.reserved+s.uncertain+s.delivered+s.retired&&s.historyLimit===50&&s.agentLimit===50&&Array.isArray(s.allocations)&&s.allocations.length<=50&&Array.isArray(s.eligibleAgents)&&s.eligibleAgents.length<=50;
export default function VoucherStockPanel({organizationId,draftId,canManage}:{organizationId:string;draftId:string;canManage:boolean}){
 const endpoint='/api/console/organizations/'+encodeURIComponent(organizationId)+'/voucher-drafts/'+encodeURIComponent(draftId)+'/stock';
 const [open,setOpen]=useState(false);
 const [data,setData]=useState<Snapshot|null>(null);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState(false);
 const [hasPending,setHasPending]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [refresh,setRefresh]=useState(0);
 const [agent,setAgent]=useState('');
 const [quantity,setQuantity]=useState('1');
 const locked=useRef(false);
 const retry=useRef<{fingerprint:string;body:Payload&{requestId:string;allocationId:string}}|null>(null);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  setLoading(true);setError('');setData(null);
  void (async()=>{
   try{
    const response=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
    const body=await response.json() as Snapshot&Safety;
    if(!response.ok||!safe(body)||!valid(body))throw new Error(body.error||'Stock rehearsal unavailable.');
    if(!controller.signal.aborted){setData(body);setAgent(previous=>body.eligibleAgents.some(a=>a.id===previous)?previous:'');}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Stock rehearsal unavailable.');}
   finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return()=>controller.abort();
 },[endpoint,open,refresh]);
 async function sendPending(){
  if(!canManage||!retry.current||locked.current)return;
  const pending=retry.current;
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending.body)});
   const body=await response.json() as Safety&{allocationId?:string;eventId?:string;version?:number;replayed?:boolean};
   if(!response.ok||!safe(body)){
    // Do not discard a possibly committed request after any HTTP failure:
    // authorization may have changed since the original submission.
    throw new Error(body.error||'Stock request could not be verified.');
   }
   if(body.allocationId!==pending.body.allocationId||typeof body.eventId!=='string'||!body.eventId||
      body.version!==pending.body.expectedVersion+1||typeof body.replayed!=='boolean')
    throw new Error('Stock response does not match the pending request.');
   retry.current=null;setHasPending(false);setNotice('Stock rehearsal recorded.');setRefresh(n=>n+1);
  }catch(e){setError(e instanceof Error?e.message:'Stock request could not be verified.');}
  finally{locked.current=false;setBusy(false);}
 }
 async function record(payload:Payload){
  if(!canManage||!data||loading||locked.current||payload.expectedVersion!==data.version)return;
  const fingerprint=JSON.stringify(payload);
  if(retry.current){
   if(retry.current.fingerprint!==fingerprint){setError('Retry or reconcile the pending request before choosing a different action.');return;}
  }else{
   if(!window.confirm(actionLabels[payload.action]+' in development inventory? No real voucher or delivery will be created.'))return;
   retry.current={fingerprint,body:{...payload,allocationId:payload.allocationId??crypto.randomUUID(),requestId:crypto.randomUUID()}};
   setHasPending(true);
  }
  await sendPending();
 }
 const n=Number(quantity);
 const canReserve=Boolean(data&&data.eligibleAgents.some(a=>a.id===agent)&&Number.isSafeInteger(n)&&n>=1&&n<=data.available);
 function reserve(event:FormEvent){event.preventDefault();if(data&&canReserve)void record({action:'reserve',agentId:agent,quantity:n,expectedVersion:data.version});}
 function refreshStock(){setNotice('');setRefresh(n=>n+1);}
 function reconcilePending(){
  if(!retry.current||busy||loading||!data)return;
  if(!window.confirm('I have independently reconciled the pending request and understand that clearing it permits a new request. Clear the local retry record?'))return;
  retry.current=null;setHasPending(false);setError('');setNotice('Local pending request cleared by operator after reconciliation.');
 }
 return <section className="voucher-stock-panel" aria-label="Voucher stock rehearsal">
  <button type="button" className="console-small-button voucher-stock-toggle" aria-expanded={open} disabled={busy} onClick={()=>setOpen(v=>!v)}><Package size={16} aria-hidden="true"/>{open?'Hide stock inventory':'View stock inventory'}</button>
  {open&&<div className="voucher-stock-content">
   <div className="voucher-stock-heading"><div><h4>Batch inventory</h4><p>Test stock only · No real delivery</p></div><button type="button" className="console-small-button" disabled={busy||loading} onClick={refreshStock}><RefreshCcw size={14} aria-hidden="true"/> Refresh stock</button></div>
   {loading&&<p role="status">Loading inventory…</p>}
   {error&&<p className="voucher-stock-error" role="alert">{error}</p>}
   {notice&&<p role="status">{notice}</p>}
   {hasPending&&<div className="voucher-stock-warning" role="status"><div><p>A stock request has an unconfirmed result. Refreshing does not clear it. Retry the exact request, or independently reconcile it before clearing. This pending record is retained only while this panel remains mounted; do not navigate away before resolving it.</p>{retry.current&&<p><small>Request: {retry.current.body.requestId} · Allocation: {retry.current.body.allocationId}</small></p>}<button type="button" className="console-small-button" disabled={busy||!canManage} onClick={()=>void sendPending()}>Retry pending stock request</button>{' '}<button type="button" className="console-small-button" disabled={busy||loading||!data||!canManage} onClick={reconcilePending}>Clear after reconciliation</button></div></div>}
   {data&&!loading&&<>
    <div className="voucher-stock-metrics">
     {([['Approved',data.approvedQuantity],['Available',data.available],['Reserved',data.reserved],['Uncertain',data.uncertain],['Delivered (test)',data.delivered],['Retired',data.retired]] as const).map(([label,value])=><div key={label} className={label==='Uncertain'&&value>0?'attention':''}><small>{label}</small><strong>{value.toLocaleString('en-GH')}</strong></div>)}
    </div>
    {data.uncertain>0&&<p className="voucher-stock-warning"><AlertTriangle size={16} aria-hidden="true"/> Uncertain stock cannot be released or reused.</p>}
    {canManage&&<form className="voucher-stock-form" onSubmit={reserve}>
     <h5>Reserve for an agent</h5>
     <div className="console-pilot-grid"><label>Registered agent<select required value={agent} onChange={e=>setAgent(e.target.value)} disabled={busy}><option value="">Select agent</option>{data.eligibleAgents.map(a=><option key={a.id} value={a.id}>{a.code} — {a.label}</option>)}</select></label><label>Units<input type="number" min={1} max={data.available} step={1} required value={quantity} onChange={e=>setQuantity(e.target.value)} disabled={busy}/></label></div>
     <small>Up to 50 registered agents shown. Remaining capacity: {data.available}.</small>
     <button type="submit" className="console-small-button" disabled={busy||hasPending||!canReserve}>Reserve stock</button>
    </form>}
    <div className="voucher-stock-heading"><h5>Recent allocations</h5><small>{data.allocations.length} of {data.allocationCount}</small></div>
    {data.allocationCount>50&&<p className="voucher-stock-warning">Only the latest 50 allocations are displayed; totals include all allocations. Older records require a future history view.</p>}
    {data.allocations.length===0&&<p>No allocations yet.</p>}
    {data.allocations.map(a=><article className="voucher-stock-allocation" key={a.id}>
     <div><strong>{a.agentCode} · {a.agentLabel}</strong><small>{a.quantity} units · Event {a.latestVersion}</small></div>
     <span className={'voucher-stock-state '+a.state}>{labels[a.state]}</span>
     {canManage&&actions[a.state]?.length>0&&<div className="voucher-stock-actions">{actions[a.state].map(action=><button className="console-small-button" type="button" key={action} disabled={busy||hasPending} onClick={()=>void record({action,allocationId:a.id,expectedVersion:data.version})}>{actionLabels[action]}</button>)}</div>}
    </article>)}
    {!canManage&&<small>Read-only inventory access.</small>}
   </>}
  </div>}
 </section>;
}
