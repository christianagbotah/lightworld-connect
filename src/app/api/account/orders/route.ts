import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { currentCustomer } from '@/lib/customer-auth';
import { listCustomerOrders } from '@/lib/order-reader';
import { InvalidOrderCursor } from '@/lib/customer-order-pagination';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store', 'X-Robots-Tag':'noindex, nofollow' };

// Read-only order history. Database "paid"/"fulfilled" values in development
// must never be represented as independently verified merchant evidence.
export async function GET(request:Request) {
  if(!databaseConfigured()) {
    return NextResponse.json({error:'Account service unavailable.'},{status:503,headers});
  }
  try {
    const current=await currentCustomer();
    if(!current) {
      return NextResponse.json({error:'Sign in to view your order records.'},{status:401,headers});
    }
    if(!process.env.LWC_TENANT_READER_ROLE ||
       !process.env.LWC_TENANT_READER_DATABASE_URL) {
      return NextResponse.json({
        error:'Secure order history is not configured on this server.',
      },{status:503,headers});
    }
    const query=new URL(request.url).searchParams;
    if([...query.keys()].some((key)=>key!=='cursor') || query.getAll('cursor').length>1 ||
       (query.has('cursor') && !query.get('cursor'))) {
      return NextResponse.json({error:'Invalid order history cursor.'},
        {status:400,headers});
    }
    const {orders,nextCursor}=await listCustomerOrders(
      current.account.id,current.tokenHash,query.get('cursor'),
    );
    return NextResponse.json({
      orders,nextCursor,
      readOnly:true,
      merchantEvidenceVerified:false,
      liveProvisioningAvailable:false,
    },{headers});
  } catch(error) {
    if(error instanceof InvalidOrderCursor) {
      return NextResponse.json({error:'Invalid order history cursor.'},
        {status:400,headers});
    }
    return NextResponse.json({error:'Secure order history is temporarily unavailable.'},
      {status:503,headers});
  }
}
