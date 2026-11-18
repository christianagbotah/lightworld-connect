import { NextResponse } from 'next/server';
import { hotspots, DEMO_NOTICE } from '@/lib/catalog';
export const dynamic = 'force-dynamic';
export function GET() {
  return NextResponse.json({ mode: 'demo', hotspots, notice: DEMO_NOTICE }, { headers: { 'Cache-Control': 'no-store' } });
}
