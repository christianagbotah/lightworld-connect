import { formatPesewas, getPlan, hotspots } from './catalog.ts';
import { calculateTotalPesewas, validateDemoOrder } from './policy.ts';

// Strictly ephemeral browser-only demonstration. This function deliberately
// has no network I/O, storage, user identity, payment or provider side effects.
export type GuestCheckoutPreview = {
  type: 'browser_only_simulation';
  demo: true;
  ephemeral: true;
  confirmation: 'SIMULATED ONLY — NOT PAID OR ACTIVATED';
  plan: string;
  channel: 'wifi' | 'esim';
  quantity: number;
  selectedHotspotName: string | null;
  totalPesewas: number;
  totalFormatted: string;
  charged: false;
  provisioned: false;
  paymentReference: null;
  entitlementId: null;
  savedToAccount: false;
};

export function simulateGuestCheckout(input: unknown): GuestCheckoutPreview {
  const checked = validateDemoOrder(input);
  const plan = getPlan(checked.planId)!;
  const site = checked.hotspotId
    ? hotspots.find((hotspot) => hotspot.id === checked.hotspotId)
    : undefined;
  if (checked.hotspotId && !site) {
    throw new RangeError('Unknown illustrative Wi-Fi hotspot');
  }
  const totalPesewas = calculateTotalPesewas(plan.amountPesewas, checked.quantity);
  return {
    type: 'browser_only_simulation',
    demo: true,
    ephemeral: true,
    confirmation: 'SIMULATED ONLY — NOT PAID OR ACTIVATED',
    plan: plan.name,
    channel: plan.channel,
    quantity: checked.quantity,
    selectedHotspotName: site?.name ?? null,
    totalPesewas,
    totalFormatted: formatPesewas(totalPesewas),
    charged: false,
    provisioned: false,
    paymentReference: null,
    entitlementId: null,
    savedToAccount: false,
  };
}
