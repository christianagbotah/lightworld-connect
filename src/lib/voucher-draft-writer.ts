import {Pool} from 'pg';
import {InputError} from './auth-policy';
import {isUuid} from './console-policy';
import {planVoucherBatch} from './wifi-voucher-policy';

let pool:Pool|undefined;
function writer(){
 const url=process.env.LWC_VOUCHER_DRAFT_WRITER_DATABASE_URL;
 const role=process.env.LWC_VOUCHER_DRAFT_WRITER_ROLE;
 if(process.env.LWC_VOUCHER_DRAFT_ENABLED!=='yes'||!url||!role||! /^[a-z_][a-z0-9_]{0,62}$/.test(role))
  throw new InputError('Voucher draft service unavailable.',503);
 if([process.env.DATABASE_URL,process.env.LWC_TENANT_READER_DATABASE_URL,process.env.LWC_PROFILE_WRITER_DATABASE_URL].includes(url))
  throw new InputError('Voucher draft service unavailable.',503);
 if(!pool){
  pool=new Pool({connectionString:url,max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,statement_timeout:5000,
   application_name:'lightworld_connect_voucher_draft_writer',...(process.env.DATABASE_SSL_MODE==='require'?{ssl:{rejectUnauthorized:true}}:{})});
  pool.on('error',()=>{});
 }
 return {pool,role};
}
async function assertRestrictedVoucherConnection(db:import('pg').PoolClient,role:string){
 const status=(await db.query(`
   SELECT current_user AS actual,session_user AS login,
    r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication AS elevated,
    current_setting('row_security') AS row_security,
    EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
      (pg_has_role(current_user,c.relowner,'MEMBER') OR
       has_any_column_privilege(current_user,c.oid,'SELECT') OR
       has_any_column_privilege(current_user,c.oid,'INSERT') OR
       has_any_column_privilege(current_user,c.oid,'UPDATE') OR
       has_table_privilege(current_user,c.oid,'DELETE') OR
       has_table_privilege(current_user,c.oid,'TRUNCATE'))) AS unsafe,
    has_function_privilege(current_user,'public.lwc_create_voucher_draft(text,uuid,uuid,integer,integer,integer,integer,integer)','EXECUTE') AS permitted
   FROM pg_roles r WHERE r.rolname=current_user
  `)).rows[0];
 if(!status||status.actual!==role||status.login!==role||status.elevated||status.unsafe||status.row_security!=='on'||!status.permitted)
  throw new InputError('Voucher draft service unavailable.',503);

}
export async function createVoucherDraft(sessionHash:string,organizationId:string,raw:Record<string,unknown>){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(organizationId)||typeof raw.requestId!=='string'||!isUuid(raw.requestId))throw new InputError('Invalid organization or request identifier.');
 const allowed=new Set(['requestId','currency','quantity','unitPricePesewas','allowanceMiB','validityMinutes','commissionBps']);
 if(Object.keys(raw).some(key=>!allowed.has(key)))throw new InputError('Unsupported voucher draft field.');
 const p=planVoucherBatch(raw);
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
  await assertRestrictedVoucherConnection(db,role);
  const r=(await db.query<{draft_id:string;created:boolean;gross_pesewas:string;commission_pesewas:string;net_pesewas:string}>(
   'SELECT * FROM public.lwc_create_voucher_draft($1,$2,$3,$4,$5,$6,$7,$8)',
   [sessionHash,organizationId,raw.requestId,p.quantity,p.unitPricePesewas,p.allowanceMiB,p.validityMinutes,p.commissionBps])).rows[0];
  if(!r)throw new Error('Missing draft response');
  return {id:r.draft_id,created:r.created,grossPesewas:r.gross_pesewas,commissionPesewas:r.commission_pesewas,netPesewas:r.net_pesewas,
   currency:'GHS',developmentOnly:true,paymentVerified:false,voucherIssued:false,networkActivated:false};
 }catch(e){
  const code=(e as {code?:string})?.code;
  if(code==='28000')throw new InputError('Sign in again with verified MFA.',401);
  if(code==='42501')throw new InputError('Organization administration required.',403);
  if(code==='23505')throw new InputError('Request conflicts with an existing draft.',409);
  if(code==='22023')throw new InputError('Invalid draft parameters.');
  throw e;
 }finally{db.release();}
}

export async function listVoucherDrafts(sessionHash:string,organizationId:string){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(organizationId))throw new InputError('Invalid organization identifier.');
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
  await assertRestrictedVoucherConnection(db,role);
  const result=await db.query<{draft_id:string;quantity:number;unit_price_pesewas:number;allowance_mib:number;validity_minutes:number;commission_bps:number;gross_pesewas:string;commission_pesewas:string;net_pesewas:string;created_at:Date}>(
   'SELECT * FROM public.lwc_list_voucher_drafts($1,$2)',[sessionHash,organizationId]);
  return {developmentOnly:true,paymentVerified:false,voucherIssued:false,networkActivated:false,limit:50,
   drafts:result.rows.map(r=>({id:r.draft_id,quantity:r.quantity,unitPricePesewas:r.unit_price_pesewas,
    allowanceMiB:r.allowance_mib,validityMinutes:r.validity_minutes,commissionBps:r.commission_bps,
    grossPesewas:r.gross_pesewas,commissionPesewas:r.commission_pesewas,netPesewas:r.net_pesewas,createdAt:r.created_at.toISOString()}))};
 }catch(e){
  const code=(e as {code?:string})?.code;
  if(code==='28000')throw new InputError('Sign in again with verified MFA.',401);
  if(code==='42501')throw new InputError('Organization access required.',403);
  throw e;
 }finally{db.release();}
}

type AgentRow={agent_id:string;agent_code:string;display_label:string;status:string;version:number;replayed?:boolean;created_at?:Date};
const agentFlags={developmentOnly:true,commercialSalesEnabled:false,payoutEnabled:false,networkActivated:false} as const;
function renderAgent(r:AgentRow){return {id:r.agent_id,code:r.agent_code,label:r.display_label,status:r.status,version:r.version,...(r.created_at?{createdAt:r.created_at.toISOString()}:{})};}
async function agentOperation(sessionHash:string,org:string,raw?:Record<string,unknown>){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(org))throw new InputError('Invalid organization identifier.');
 if(raw){
  const allowed=new Set(['requestId','code','label','action','expectedVersion']);
  if(Object.keys(raw).some(k=>!allowed.has(k))||typeof raw.requestId!=='string'||!isUuid(raw.requestId)||
   typeof raw.code!=='string'||!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(raw.code)||
   !['register','suspend','reinstate'].includes(String(raw.action))||typeof raw.action!=='string'||
   typeof raw.expectedVersion!=='number'||!Number.isInteger(raw.expectedVersion)||raw.expectedVersion<0||raw.expectedVersion>2147483646||
   (raw.action==='register'?(raw.expectedVersion!==0||typeof raw.label!=='string'||raw.label!==raw.label.trim()||raw.label.length<3||raw.label.length>80||/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw.label)||/(?:password|secret|token|api\s*key)\s*[:=]/i.test(raw.label)):(raw.expectedVersion===0||raw.label!==undefined)))
   throw new InputError('Invalid agent event.');
 }
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
  await assertRestrictedVoucherConnection(db,role);
  if(raw){
   const r=(await db.query<AgentRow>('SELECT * FROM public.lwc_record_voucher_agent($1,$2,$3,$4,$5,$6,$7)',
    [sessionHash,org,raw.requestId,raw.code,raw.label??null,raw.action,raw.expectedVersion])).rows[0];
   if(!r)throw new Error('Missing agent event.');
   return {...agentFlags,agent:renderAgent(r),replayed:r.replayed===true};
  }
  const result=await db.query<AgentRow>('SELECT * FROM public.lwc_list_voucher_agents($1,$2)',[sessionHash,org]);
  return {...agentFlags,agents:result.rows.map(renderAgent),limit:50};
 }catch(e){
  const code=(e as {code?:string})?.code;
  if(code==='28000')throw new InputError('Sign in again with verified MFA.',401);
  if(code==='42501')throw new InputError('Organization access required.',403);
  if(code==='23505')throw new InputError('Agent state or request conflicts. Refresh before retrying.',409);
  if(code==='22023')throw new InputError('Invalid agent event.');
  throw e;
 }finally{db.release();}
}
export const listVoucherAgents=(sessionHash:string,org:string)=>agentOperation(sessionHash,org);
export const recordVoucherAgent=(sessionHash:string,org:string,raw:Record<string,unknown>)=>agentOperation(sessionHash,org,raw);

const reviewFlags={developmentOnly:true,approvalIsRehearsal:true,issuanceAuthorized:false,voucherIssued:false,paymentVerified:false,networkActivated:false} as const;
type ReviewRow={draft_id:string;review_id?:string;state:string;version:number;replayed?:boolean;can_submit?:boolean;can_review?:boolean;can_cancel?:boolean};
async function reviewOperation(sessionHash:string,org:string,draft:string,raw?:Record<string,unknown>){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(org)||!isUuid(draft))throw new InputError('Invalid organization or draft identifier.');
 if(raw){
  const allowed=new Set(['requestId','action','expectedVersion']);
  if(Object.keys(raw).some(k=>!allowed.has(k))||typeof raw.requestId!=='string'||!isUuid(raw.requestId)||
   typeof raw.action!=='string'||!['submit','approve','reject','cancel'].includes(raw.action)||
   (raw.expectedVersion!==0&&raw.expectedVersion!==1))
   throw new InputError('Invalid review request.');
 }
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
  await assertRestrictedVoucherConnection(db,role);
  const r=(raw?await db.query<ReviewRow>('SELECT * FROM public.lwc_record_voucher_review($1,$2,$3,$4,$5,$6)',
   [sessionHash,org,draft,raw.requestId,raw.action,raw.expectedVersion]):
   await db.query<ReviewRow>('SELECT * FROM public.lwc_get_voucher_review($1,$2,$3)',[sessionHash,org,draft])).rows[0];
  if(!r)throw new Error('Missing voucher review response.');
  return {...reviewFlags,draftId:r.draft_id,state:r.state,version:r.version,
   ...(raw?{reviewId:r.review_id,replayed:r.replayed===true}:{canSubmit:r.can_submit===true,canReview:r.can_review===true,canCancel:r.can_cancel===true})};
 }catch(e){
  const code=(e as {code?:string})?.code;
  if(code==='28000')throw new InputError('Sign in again with verified MFA.',401);
  if(code==='42501')throw new InputError('Review action is not authorized.',403);
  if(code==='23505')throw new InputError('Review state or request conflicts. Refresh and retry.',409);
  if(code==='22023')throw new InputError('Invalid review request.');
  throw e;
 }finally{db.release();}
}
export const getVoucherReview=(sessionHash:string,org:string,draft:string)=>reviewOperation(sessionHash,org,draft);
export const recordVoucherReview=(sessionHash:string,org:string,draft:string,raw:Record<string,unknown>)=>reviewOperation(sessionHash,org,draft,raw);

const stockFlags={developmentOnly:true,stockIsRehearsal:true,voucherIssued:false,deliveryPerformed:false,paymentVerified:false,networkActivated:false} as const;
type StockRow={event_id?:string;allocation_id?:string;state?:string;version:number;replayed?:boolean;approved_quantity?:number;available?:string;reserved?:string;uncertain?:string;delivered?:string;released?:string;retired?:string;allocation_count?:number;allocations?:unknown[];eligible_agents?:unknown[]};
async function stockOperation(sessionHash:string,org:string,draft:string,raw?:Record<string,unknown>){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(org)||!isUuid(draft))throw new InputError('Invalid organization or draft identifier.');
 if(raw){
  const fields=new Set(['requestId','allocationId','action','expectedVersion','agentId','quantity']);
  if(Object.keys(raw).some(k=>!fields.has(k))||typeof raw.requestId!=='string'||!isUuid(raw.requestId)||
   typeof raw.allocationId!=='string'||!isUuid(raw.allocationId)||typeof raw.action!=='string'||
   !['reserve','release','mark_uncertain','confirm_delivery','retire'].includes(raw.action)||
   typeof raw.expectedVersion!=='number'||!Number.isInteger(raw.expectedVersion)||raw.expectedVersion<0||raw.expectedVersion>3999||
   (raw.action==='reserve'?(typeof raw.agentId!=='string'||!isUuid(raw.agentId)||typeof raw.quantity!=='number'||!Number.isInteger(raw.quantity)||raw.quantity<1||raw.quantity>1000):
    (raw.agentId!==undefined||raw.quantity!==undefined)))throw new InputError('Invalid stock event.');
 }
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
  await assertRestrictedVoucherConnection(db,role);
  const r=(raw?await db.query<StockRow>('SELECT * FROM public.lwc_record_voucher_stock($1,$2,$3,$4,$5,$6,$7,$8,$9)',
   [sessionHash,org,draft,raw.allocationId,raw.requestId,raw.action,raw.expectedVersion,raw.agentId??null,raw.quantity??null]):
   await db.query<StockRow>('SELECT * FROM public.lwc_get_voucher_stock($1,$2,$3)',[sessionHash,org,draft])).rows[0];
  if(!r)throw new Error('Missing stock response.');
  return {...stockFlags,version:r.version,...(raw?{eventId:r.event_id,allocationId:r.allocation_id,state:r.state,replayed:r.replayed===true}:
   {approvedQuantity:r.approved_quantity,available:Number(r.available),reserved:Number(r.reserved),uncertain:Number(r.uncertain),delivered:Number(r.delivered),released:Number(r.released),retired:Number(r.retired),allocationCount:r.allocation_count,allocations:r.allocations,eligibleAgents:r.eligible_agents,historyLimit:50,agentLimit:50})};
 }catch(e){
  const code=(e as {code?:string})?.code;
  if(code==='28000')throw new InputError('Sign in again with verified MFA.',401);
  if(code==='42501')throw new InputError('Organization or allocation access required.',403);
  if(code==='23505')throw new InputError('Stock state, capacity or request conflicts. Refresh before retrying.',409);
  if(code==='22023')throw new InputError('Invalid stock event.');
  throw e;
 }finally{db.release();}
}
export const getVoucherStock=(sessionHash:string,org:string,draft:string)=>stockOperation(sessionHash,org,draft);
export const recordVoucherStock=(sessionHash:string,org:string,draft:string,raw:Record<string,unknown>)=>stockOperation(sessionHash,org,draft,raw);
