export type Channel = 'wifi' | 'esim';
export type Plan = {
  id: string;
  name: string;
  channel: Channel;
  badge: string;
  description: string;
  amountPesewas: number;
  quotaGb: number | null;
  durationHours: number;
  accent: string;
  popular?: boolean;
};

export type Hotspot = {
  id: string;
  name: string;
  city: string;
  district: string;
  status: 'demo';
  estimatedCapacity: string;
};

export const DEMO_NOTICE =
  'Illustrative demo only. No live plans, payments, networks, partners or provisioning are connected.';

export const plans: Plan[] = [
  {
    id: 'wifi-hour', name: 'Quick Connect', channel: 'wifi', badge: 'Wi-Fi',
    description: 'A short session for browsing or getting work done.',
    amountPesewas: 250, quotaGb: null, durationHours: 1, accent: 'sky',
  },
  {
    id: 'wifi-day', name: 'Day Explorer', channel: 'wifi', badge: 'Wi-Fi',
    description: 'A flexible daytime pass for a participating hotspot.',
    amountPesewas: 1200, quotaGb: 5, durationHours: 24, accent: 'violet', popular: true,
  },
  {
    id: 'wifi-week', name: 'Workweek', channel: 'wifi', badge: 'Wi-Fi',
    description: 'For shared workspaces and campus-style coverage.',
    amountPesewas: 4500, quotaGb: 25, durationHours: 168, accent: 'teal',
  },
  {
    id: 'esim-starter', name: 'eSIM Starter', channel: 'esim', badge: 'eSIM',
    description: 'Illustrative mobile data plan; supplier contract pending.',
    amountPesewas: 3500, quotaGb: 3, durationHours: 168, accent: 'blue',
  },
  {
    id: 'esim-explorer', name: 'eSIM Explorer', channel: 'esim', badge: 'eSIM',
    description: 'Illustrative mobile data plan for eligible devices.',
    amountPesewas: 8500, quotaGb: 10, durationHours: 720, accent: 'violet', popular: true,
  },
  {
    id: 'esim-pro', name: 'eSIM Pro', channel: 'esim', badge: 'eSIM',
    description: 'Illustrative high-use plan; wholesale pricing not confirmed.',
    amountPesewas: 16000, quotaGb: 20, durationHours: 720, accent: 'teal',
  },
];

export const hotspots: Hotspot[] = [
  { id: 'pilot-accra-a', name: 'Accra pilot · Site A', city: 'Accra', district: 'Greater Accra', status: 'demo', estimatedCapacity: 'Pilot not installed' },
  { id: 'pilot-accra-b', name: 'Accra pilot · Site B', city: 'Accra', district: 'Greater Accra', status: 'demo', estimatedCapacity: 'Pilot not installed' },
  { id: 'pilot-kumasi-a', name: 'Kumasi pilot · Site A', city: 'Kumasi', district: 'Ashanti', status: 'demo', estimatedCapacity: 'Pilot not installed' },
  { id: 'pilot-takoradi-a', name: 'Takoradi pilot · Site A', city: 'Takoradi', district: 'Western', status: 'demo', estimatedCapacity: 'Pilot not installed' },
];

export function formatPesewas(value: number): string {
  return '₵' + (value / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function getPlan(id: string): Plan | undefined {
  return plans.find((plan) => plan.id === id);
}
