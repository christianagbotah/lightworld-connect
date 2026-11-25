import { InputError } from './auth-policy.ts';

export type SiteCapacityInput = {
  peakUsers: number; concurrentPercent: number; perUserMbps: number;
  usableBackhaulMbps: number; reservePercent: number; usersPerAccessPoint: number;
};

function bounded(value: number, min: number, max: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new InputError(label + ' must be a whole number from ' + min + ' to ' + max + '.');
  return value;
}

export function estimateSiteCapacity(input: SiteCapacityInput) {
  const users = bounded(input.peakUsers,1,10000,'Peak users');
  const concurrency = bounded(input.concurrentPercent,1,100,'Concurrency');
  const rate = bounded(input.perUserMbps,1,100,'Per-user throughput');
  const backhaul = bounded(input.usableBackhaulMbps,1,100000,'Measured backhaul');
  const reserve = bounded(input.reservePercent,0,90,'Reserve');
  const perAp = bounded(input.usersPerAccessPoint,1,200,'Users per access point');
  const concurrentUsers = Math.ceil(users * concurrency / 100);
  const requiredMbps = concurrentUsers * rate;
  const availableMbps = Math.floor(backhaul * (100-reserve) / 100);
  return {
    concurrentUsers, requiredMbps, availableMbps,
    minimumBackhaulMbps: Math.ceil(requiredMbps * 100 / (100-reserve)),
    estimatedAccessPoints: Math.ceil(concurrentUsers / perAp),
    capacityGapMbps: Math.max(0,requiredMbps-availableMbps),
    meetsIllustrativeDemand: availableMbps >= requiredMbps,
    estimateOnly: true as const, coverageVerified: false as const,
    installationAuthorized: false as const,
  };
}
