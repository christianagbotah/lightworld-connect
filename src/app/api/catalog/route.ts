import { NextResponse } from 'next/server';
import { plans, DEMO_NOTICE } from '@/lib/catalog';
export const dynamic = 'force-dynamic';
export function GET() {
  return NextResponse.json({ mode: 'demo', plans, notice: DEMO_NOTICE }, { headers: { 'Cache-Control': 'no-store' } });
}
