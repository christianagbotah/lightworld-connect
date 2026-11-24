import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { currentCustomer } from '@/lib/customer-auth';
import { isUuid } from '@/lib/console-policy';
import { getCustomerOrderDetails } from '@/lib/order-reader';

export const dynamic = 'force-dynamic';
const headers = {
  'Cache-Control':'private, no-store',
  'X-Robots-Tag':'noindex, nofollow',
};
type Context={params:Promise<{orderId:string}>};

// Strictly read only: not a receipt, provider status API, activation or
// purchase endpoint. Both unknown and other-customer IDs return 404.
export async function GET(_request:Request,context:Context) {
  if(!databaseConfigured()) {
    return NextResponse.json({error:'Account service unavailable.'},{status:503,headers});
  }
  try {
    const current=await currentCustomer();
    if(!current) {
      return NextResponse.json({error:'Sign in to view order details.'},{status:401,headers});
    }
    const {orderId}=await context.params;
    if(!isUuid(orderId)) {
      return NextResponse.json({error:'Order not found.'},{status:404,headers});
    }
    if(!process.env.LWC_TENANT_READER_ROLE ||
       !process.env.LWC_TENANT_READER_DATABASE_URL) {
      return NextResponse.json({error:'Secure order history is unavailable.'},{status:503,headers});
    }
    const details=await getCustomerOrderDetails(
      current.account.id,current.tokenHash,orderId,
    );
    if(!details) {
      return NextResponse.json({error:'Order not found.'},{status:404,headers});
    }
    return NextResponse.json(details,{headers});
  } catch {
    return NextResponse.json(
      {error:'Secure order details are temporarily unavailable.'},
      {status:503,headers},
    );
  }
}
