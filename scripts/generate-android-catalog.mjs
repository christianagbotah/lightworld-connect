import { plans, hotspots, DEMO_NOTICE } from '../src/lib/catalog.ts';
import { writeFileSync, mkdirSync } from 'node:fs';
const dir = new URL('../android/app/src/main/assets/', import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('catalog.json', dir), JSON.stringify({
  schemaVersion: 1, demoOnly: true, notice: DEMO_NOTICE,
  plans: plans.map(({ id, name, channel, description, amountPesewas, quotaGb, durationHours }) =>
    ({ id, name, channel, description, amountPesewas, quotaGb, durationHours })),
  hotspots: hotspots.map(({ id, name, city, status }) => ({ id, name, city, status }))
}, null, 2) + '\n');
