'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
type Agent={id:string;code:string;label:string;status:'registered'|'suspended';version:number};
type Result={error?:string;agents?:Agent[];developmentOnly?:boolean;commercialSalesEnabled?:boolean;payoutEnabled?:boolean;networkActivated?:boolean};
type Action={code:string;action:'register'|'suspend'|'reinstate';expectedVersion:number;label?:string};
const restricted=(r:Result)=>r.developmentOnly===true&&r.commercialSalesEnabled===false&&r.payoutEnabled===false&&r.networkActivated===false;
export default function VoucherAgentsPanel({organizationId,canManage}:{organizationId:string;canManage:boolean}){
 const [agents,setAgents]=useState<Agent[]>([]);
 const [code,setCode]=useState('');
 const [label,setLabel]=useState('');
 const [loading,setLoading]=useState(true);
 const [available,setAvailable]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false);
 const pending=useRef<{key:string;id:string}|null>(null);
 const locked=useRef(false);
 const endpoint='/api/console/organizations/'+encodeURIComponent(organizationId)+'/voucher-agents';
 useEffect(()=>{
  const abort=new AbortController();
  setLoading(true);setError('');
  void (async()=>{
   try{
    const response=await fetch(endpoint,{cache:'no-store',signal:abort.signal});
    const body=await response.json() as Result;
    if(abort.signal.aborted)return;
    if(!response.ok||!restricted(body)||!Array.isArray(body.agents))throw new Error(body.error||'Agent registry unavailable.');
    setAgents(body.agents);setAvailable(true);
   }catch(e){if(!abort.signal.aborted){setAvailable(false);setAgents([]);setError(e instanceof Error?e.message:'Agent registry unavailable.');}}
   finally{if(!abort.signal.aborted)setLoading(false);}
  })();
  return()=>abort.abort();
 },[endpoint,revision]);
 async function record(action:Action){
  if(!canManage||!available||loading||locked.current)return;
  const key=JSON.stringify(action);
  if(!pending.current||pending.current.key!==key)pending.current={key,id:crypto.randomUUID()};
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,requestId:pending.current.id})});
   const body=await response.json() as Result;
   if(!response.ok||!restricted(body))throw new Error(body.error||'Could not record agent event.');
   pending.current=null;
   if(action.action==='register'){setCode('');setLabel('');}
   setNotice('Agent event saved. Sales, payouts and network access remain disabled.');
   setRevision(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Could not record agent event. Retry identical values.');}
  finally{locked.current=false;setBusy(false);}
 }
 function submit(e:FormEvent){
  e.preventDefault();
  void record({code, label:label.trim(),action:'register',expectedVersion:0});
 }
 return <section aria-label="Voucher agent registry">
  <div className="console-section-divider"/>
  <h3 className="console-section-heading">Voucher agent registry</h3>
  <p className="console-pilot-note">Development records only. No agent accounts, credentials, sales, payouts or network access are created. Use a public business label, not personal details. Latest 50 agents.</p>
  <button type="button" className="console-small-button" disabled={loading||busy} onClick={()=>setRevision(x=>x+1)}>Refresh agents</button>
  {loading&&<p role="status">Loading agents…</p>}
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {available&&!loading&&<>
   <div className="console-pilot-list">
    {agents.length===0&&<p className="console-empty">No agents registered.</p>}
    {agents.map(agent=><article key={agent.id} className="console-pilot-site">
     <div className="console-pilot-site-header"><div><strong>{agent.label}</strong><small>{agent.code} · Version {agent.version}</small></div><span className="console-state-pill">{agent.status}</span></div>
     {canManage&&<button type="button" className="console-small-button" disabled={busy} onClick={()=>{
      const action=agent.status==='registered'?'suspend':'reinstate';
      if(window.confirm((action==='suspend'?'Suspend ':'Reinstate ')+agent.code+' in the development registry?'))
       void record({code:agent.code,action,expectedVersion:agent.version});
     }}>{agent.status==='registered'?'Suspend agent':'Reinstate agent'}</button>}
    </article>)}
   </div>
   {canManage?<form className="console-pilot-form" onSubmit={submit}>
    <h4>Register development agent</h4>
    <div className="console-pilot-grid">
     <label>Agent code<input required pattern="[A-Z0-9][A-Z0-9\\-]{2,31}" minLength={3} maxLength={32} disabled={busy} value={code} onChange={e=>setCode(e.target.value.toUpperCase())}/></label>
     <label>Public business label<input required minLength={3} maxLength={80} disabled={busy} value={label} onChange={e=>setLabel(e.target.value)}/></label>
    </div>
    <button type="submit" className="console-small-button" disabled={busy}>{busy?'Saving…':'Register agent'}</button>
   </form>:<p>Read-only agent registry access.</p>}
  </>}
 </section>;
}
