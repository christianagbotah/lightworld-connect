import { NextResponse } from 'next/server';
import { getPlan, formatPesewas, hotspots } from '@/lib/catalog';
import { validateDemoOrder, calculateTotalPesewas } from '@/lib/policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { InputError } from '@/lib/auth-policy';

export async function POST(request: Request) {
  // Demo endpoints must fail closed in real environments.
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') {
    return NextResponse.json({ error: 'Demo order simulator is disabled.' }, { status: 403 });
  }

  try {
    enforceSameOrigin(request);
    const input = validateDemoOrder(await readLimitedJson(request));
    const plan = getPlan(input.planId)!;
    if (input.hotspotId && !hotspots.some((site) => site.id === input.hotspotId)) {
      return NextResponse.json({ error: 'Unknown demonstration hotspot.' }, { status: 422 });
    }
    const totalPesewas = calculateTotalPesewas(plan.amountPesewas, input.quantity);
    return NextResponse.json({
      type: 'simulation',
      demo: true,
      confirmation: 'SIMULATED ONLY — NOT PAID OR ACTIVATED',
      plan: plan.name,
      channel: plan.channel,
      totalPesewas,
      totalFormatted: formatPesewas(totalPesewas),
      quantity: input.quantity,
      suppliedHotspotId: input.hotspotId || null,
      charged: false,
      provisioned: false,
      reference: 'DEMO-NOT-A-TRANSACTION',
    }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Invalid input',
    }, { status: error instanceof InputError ? error.status : 400, headers: { 'Cache-Control': 'no-store' } });
  }
}
