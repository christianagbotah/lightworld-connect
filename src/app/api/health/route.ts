import { NextResponse } from 'next/server';
import { providerStatus } from '@/lib/provider-adapters';
export const dynamic = 'force-dynamic';
export function GET() {
  return NextResponse.json({
    status: 'ok', application: 'Lightworld Connect', mode: 'development-demo',
    providers: providerStatus, timestamp: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
