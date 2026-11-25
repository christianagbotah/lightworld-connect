import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const app=resolve(import.meta.dirname,'..');
const read=path=>readFileSync(resolve(app,path),'utf8');

test('optional offsite service points only to the isolated pilot and requires private credentials', () => {
  const svc=read('ops/lightworld-connect-pilot-offsite.service');
  const timer=read('ops/lightworld-connect-pilot-offsite.timer');
  assert.match(svc,/ConditionPathExists=\/etc\/lightworld-connect\/pilot-offsite.env/);
  assert.match(svc,/ConditionPathExists=\/etc\/lightworld-connect\/pilot-offsite-recovery-ack/);
  assert.match(svc,/ExecStart=\/usr\/bin\/node \/home\/lightworld\/webapps\/lightworld-connect\/ops\/pilot-offsite.mjs sync/);
  assert.match(svc,/Requires=lightworld-connect-pilot-postgresql.service/);
  assert.match(svc,/NoNewPrivileges=true/);
  assert.match(timer,/OnCalendar=\*-\*-\* 05:10:00 UTC/);
  assert.doesNotMatch(svc,/ExecStart=.*(?:pg_dump|initdb|DROP DATABASE|migrate\.mjs)/);
  assert.doesNotMatch(svc,/\[Install\]/);
});

test('account page distinguishes private pilot environment from public authentication readiness', () => {
  const ui=read('src/app/account/page.tsx');
  assert.match(ui,/Customer access is not open yet/);
  assert.match(ui,/Public account registration/);
  assert.match(ui,/browser-only/);
  assert.doesNotMatch(ui,/The account service requires an isolated PostgreSQL database/);
});

test('remote backup never auto-initializes or deletes operator repositories', () => {
  const offsite=read('ops/pilot-offsite.mjs');
  assert.match(offsite,/RECOVERY_PASSWORD_SAVED_OUTSIDE_VPS=yes/);
  assert.match(offsite,/hashRestoredArchive/);
  assert.match(offsite,/remote archive/i);
  assert.doesNotMatch(offsite,/\['init'|\['forget'|\['prune'|\['unlock'|\['rm'|\['delete'/);
});
