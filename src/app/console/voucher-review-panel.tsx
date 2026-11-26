'use client';
import {useEffect,useRef,useState} from 'react';
type Review={state:string;version:number;canSubmit?:boolean;canReview?:boolean;canCancel?:boolean;developmentOnly:boolean;approvalIsRehearsal:boolean;issuanceAuthorized:boolean;voucherIssued:boolean;paymentVerified:boolean;networkActivated:boolean;error?:string};
type Action='submit'|'approve'|'reject'|'cancel';
const safe=(r:Review)=>r.developmentOnly===true&&r.approvalIsRehearsal===true&&r.issuanceAuthorized===false&&r.voucherIssued===false&&r.paymentVerified===false&&r.networkActivated===false;
export default function VoucherReviewPanel({organizationId,draftId}:{organizationId:string;draftId:string}){
 const [review,setReview]=useState<Review|null>(null);
 const [open,setOpen]=useState(false);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [refresh,setRefresh]=useState(0);
 const locked=useRef(false);
 const retry=useRef<{key:string;id:string}|null>(null);
 const endpoint='/api/console/organizations/'+encodeURIComponent(organizationId)+'/voucher-drafts/'+encodeURIComponent(draftId)+'/review';
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  setLoading(true);setError('');
  void (async()=>{
   try{
    const response=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
    const body=await response.json() as Review;
    if(!response.ok||!safe(body))throw new Error(body.error||'Review unavailable.');
    if(!controller.signal.aborted)setReview(body);
   }catch(e){if(!controller.signal.aborted){setReview(null);setError(e instanceof Error?e.message:'Review unavailable.');}}
   finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return()=>controller.abort();
 },[open,refresh,endpoint]);
 async function act(action:Action){
  if(!review||loading||locked.current)return;
  if(action==='submit'&&!review.canSubmit||action==='cancel'&&!review.canCancel||(['approve','reject'].includes(action)&&!review.canReview))return;
  if(!window.confirm('Record '+action+' in this development review? No voucher or internet access will be issued.'))return;
  const key=action+':'+review.version;
  if(!retry.current||retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
  locked.current=true;setBusy(true);setError('');
  try{
   const response=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:retry.current.id,action,expectedVersion:review.version})});
   const body=await response.json() as Review;
   if(!response.ok||!safe(body))throw new Error(body.error||'Could not record review.');
   retry.current=null;setReview(null);setRefresh(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Could not record review.');}
  finally{locked.current=false;setBusy(false);}
 }
 return <div className="console-pilot-note">
  <button type="button" className="console-small-button" aria-expanded={open} disabled={busy} onClick={()=>setOpen(x=>!x)}>{open?'Hide batch review':'View batch review'}</button>
  {open&&<div>
   <p>Development approval only. Independent platform review is required; approval does not enable issuance.</p>
   {loading&&<p role="status">Loading review…</p>}
   {error&&<p role="alert">{error}</p>}
   {review&&!loading&&<><p><strong>Review state: {review.state}</strong> · Version {review.version}</p>
    {review.canSubmit&&<button type="button" className="console-small-button" disabled={busy} onClick={()=>void act('submit')}>Submit for review</button>}
    {review.canReview&&<><button type="button" className="console-small-button" disabled={busy} onClick={()=>void act('approve')}>Approve rehearsal</button>{' '}<button type="button" className="console-small-button" disabled={busy} onClick={()=>void act('reject')}>Reject rehearsal</button></>}
    {review.canCancel&&<button type="button" className="console-small-button" disabled={busy} onClick={()=>void act('cancel')}>Cancel draft review</button>}
   </>}
   <button type="button" className="console-small-button" disabled={busy||loading} onClick={()=>setRefresh(x=>x+1)}>Refresh review</button>
  </div>}
 </div>;
}
