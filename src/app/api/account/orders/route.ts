import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { currentCustomer } from '@/lib/customer-auth';
import { listCustomerOrders } from '@/lib/order-reader';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store', 'X-Robots-Tag':'noindex, nofollow' };

// Read-only order history. Database "paid"/"fulfilled" values in development
// must never be represented as independently verified merchant evidence.
export async function GET() {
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
    const orders=await listCustomerOrders(current.account.id,current.tokenHash);
    return NextResponse.json({
      orders,
      readOnly:true,
      merchantEvidenceVerified:false,
      liveProvisioningAvailable:false,
    },{headers});
  } catch {
    return NextResponse.json({error:'Secure order history is temporarily unavailable.'},
      {status:503,headers});
  }
}
