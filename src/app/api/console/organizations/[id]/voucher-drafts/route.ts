import {NextResponse} from 'next/server';
import {InputError} from '@/lib/auth-policy';
import {currentCustomer} from '@/lib/customer-auth';
import {requireConsolePrincipal,getRoleAtOrganization} from '@/lib/console-access';
import {isUuid} from '@/lib/console-policy';
import {enforceSameOrigin,readLimitedJson} from '@/lib/http-security';
import {createVoucherDraft,listVoucherDrafts} from '@/lib/voucher-draft-writer';
const headers={'Cache-Control':'no-store'};
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
 if(process.env.LWC_VOUCHER_DRAFT_ENABLED!=='yes')return NextResponse.json({error:'Voucher draft service unavailable.'},{status:503,headers});
 try{
  enforceSameOrigin(request);
  const {id}=await context.params;
  if(!isUuid(id))throw new InputError('Invalid organization identifier.');
  const principal=await requireConsolePrincipal({mutation:true});
  const role=getRoleAtOrganization(principal,id);
  if(role!=='platform_admin'&&role!=='partner_admin')throw new InputError('Organization administration required.',403);
  const customer=await currentCustomer();
  if(!customer||customer.account.id!==principal.customerId)throw new InputError('Sign in again.',401);
  const result=await createVoucherDraft(customer.tokenHash,id,await readLimitedJson(request));
  return NextResponse.json(result,{status:result.created?201:200,headers});
 }catch(e){
  return NextResponse.json({error:e instanceof InputError?e.message:'Voucher draft service unavailable.'},{status:e instanceof InputError?e.status:503,headers});
 }
}

export async function GET(_request:Request,context:{params:Promise<{id:string}>}){
 if(process.env.LWC_VOUCHER_DRAFT_ENABLED!=='yes')return NextResponse.json({error:'Voucher draft service unavailable.'},{status:503,headers});
 try{
  const {id}=await context.params;
  if(!isUuid(id))throw new InputError('Invalid organization identifier.');
  const principal=await requireConsolePrincipal();
  if(!getRoleAtOrganization(principal,id))throw new InputError('Organization access required.',403);
  const customer=await currentCustomer();
  if(!customer||customer.account.id!==principal.customerId)throw new InputError('Sign in again.',401);
  return NextResponse.json(await listVoucherDrafts(customer.tokenHash,id),{headers});
 }catch(e){return NextResponse.json({error:e instanceof InputError?e.message:'Voucher draft service unavailable.'},{status:e instanceof InputError?e.status:503,headers});}
}
