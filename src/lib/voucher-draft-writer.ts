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
export async function createVoucherDraft(sessionHash:string,organizationId:string,raw:Record<string,unknown>){
 if(!/^[a-f0-9]{64}$/.test(sessionHash))throw new InputError('Sign in again.',401);
 if(!isUuid(organizationId)||typeof raw.requestId!=='string'||!isUuid(raw.requestId))throw new InputError('Invalid organization or request identifier.');
 const allowed=new Set(['requestId','currency','quantity','unitPricePesewas','allowanceMiB','validityMinutes','commissionBps']);
 if(Object.keys(raw).some(key=>!allowed.has(key)))throw new InputError('Unsupported voucher draft field.');
 const p=planVoucherBatch(raw);
 const {pool,role}=writer();
 const db=await pool.connect();
 try{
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
