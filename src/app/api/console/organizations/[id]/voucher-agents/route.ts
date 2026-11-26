import {NextResponse} from 'next/server';
import {InputError} from '@/lib/auth-policy';
import {currentCustomer} from '@/lib/customer-auth';
import {requireConsolePrincipal,getRoleAtOrganization} from '@/lib/console-access';
import {isUuid} from '@/lib/console-policy';
import {enforceSameOrigin,readLimitedJson} from '@/lib/http-security';
import {listVoucherAgents,recordVoucherAgent} from '@/lib/voucher-draft-writer';
const headers={'Cache-Control':'no-store'};
async function handle(request:Request,context:{params:Promise<{id:string}>},mutation:boolean){
 if(process.env.LWC_VOUCHER_DRAFT_ENABLED!=='yes')return NextResponse.json({error:'Agent registry unavailable.'},{status:503,headers});
 try{
  if(mutation)enforceSameOrigin(request);
  const {id}=await context.params;
  if(!isUuid(id))throw new InputError('Invalid organization identifier.');
  const principal=await requireConsolePrincipal({mutation});
  const role=getRoleAtOrganization(principal,id);
  if(!role||(mutation&&role!=='platform_admin'&&role!=='partner_admin'))throw new InputError('Organization access required.',403);
  const customer=await currentCustomer();
  if(!customer||customer.account.id!==principal.customerId)throw new InputError('Sign in again.',401);
  const result=mutation?await recordVoucherAgent(customer.tokenHash,id,await readLimitedJson(request)):await listVoucherAgents(customer.tokenHash,id);
  return NextResponse.json(result,{status:mutation&&'replayed' in result&&!result.replayed?201:200,headers});
 }catch(e){return NextResponse.json({error:e instanceof InputError?e.message:'Agent registry unavailable.'},{status:e instanceof InputError?e.status:503,headers});}
}
export async function GET(request:Request,context:{params:Promise<{id:string}>}){return handle(request,context,false);}
export async function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(request,context,true);}
