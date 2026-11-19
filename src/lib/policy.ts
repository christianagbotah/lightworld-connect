import { getPlan } from './catalog.ts';

export type DemoOrderInput = {
  planId: string;
  quantity: number;
  hotspotId?: string;
};

export function calculateTotalPesewas(planPricePesewas: number, quantity: number): number {
  if (!Number.isSafeInteger(planPricePesewas) || planPricePesewas < 0) {
    throw new RangeError('Invalid plan price');
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 5) {
    throw new RangeError('Quantity must be between 1 and 5');
  }
  const total = planPricePesewas * quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError('Total exceeds safe range');
  return total;
}

export function validateDemoOrder(input: unknown): DemoOrderInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Invalid order body');
  }
  const candidate = input as Partial<DemoOrderInput>;
  if (typeof candidate.planId !== 'string') throw new TypeError('Plan identifier required');
  const plan = getPlan(candidate.planId);
  if (!plan) throw new RangeError('Unknown plan');
  const quantity = candidate.quantity === undefined ? 1 : candidate.quantity;
  calculateTotalPesewas(plan.amountPesewas, quantity);
  if (candidate.hotspotId !== undefined && (
    typeof candidate.hotspotId !== 'string' || candidate.hotspotId.length < 1 || candidate.hotspotId.length > 120
  )) {
    throw new TypeError('Invalid hotspot identifier');
  }
  if (plan.channel === 'wifi' && !candidate.hotspotId) {
    throw new TypeError('A participating hotspot must be selected for Wi-Fi');
  }
  if (plan.channel === 'esim' && candidate.hotspotId !== undefined) {
    throw new TypeError('Mobile eSIM orders must not be tied to Wi-Fi hotspots');
  }
  return { planId: plan.id, quantity, ...(candidate.hotspotId ? { hotspotId: candidate.hotspotId } : {}) };
}

export function availableBytes(quotaBytes: bigint, usedBytes: bigint): bigint {
  if (quotaBytes < 0n || usedBytes < 0n) throw new RangeError('Negative usage not permitted');
  return usedBytes >= quotaBytes ? 0n : quotaBytes - usedBytes;
}
