import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
function script(path) { return readFileSync(resolve(root,path),'utf8'); }

test('pilot database grants refuse other databases and never elevate a reader', () => {
  const sql = script('db/pilot-role-grants.sql');
  assert.match(sql, /current_database\(\) <> 'lightworld_connect_pilot'/);
  assert.match(sql, /current_setting\('port'\)::integer <> 55449/);
  assert.match(sql, /REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;/);
  assert.match(sql, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;/);
  assert.match(sql, /GRANT SELECT \(id, name, channel\) ON public\.plans TO lwc_pilot_reader;/);
  assert.match(sql, /public\.lwc_update_customer_display_name\(text,text\)/);
  assert.doesNotMatch(sql, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE|TRUNCATE|CREATE)\b[\s\S]{0,250}\bTO\s+lwc_pilot_reader\b/i);
  assert.doesNotMatch(sql, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE|TRUNCATE)\b[\s\S]{0,250}\bTO\s+lwc_pilot_profile_writer\b/i);
});

test('pilot backups keep exactly one target and bounded local retention', () => {
  const backup = script('ops/backup-pilot-db.sh');
  assert.match(backup, /PORT=55449/);
  assert.match(backup, /NAME=lightworld_connect_pilot/);
  assert.match(backup, /if \(\( \$\{#files\[@\]\} > 3 \)\)/);
  assert.match(backup, /pg_restore.*--list/);
  execFileSync('bash',['-n',resolve(root,'ops/backup-pilot-db.sh')]);
});

test('pilot restore verification uses an expendable database and guaranteed cleanup', () => {
  const restore = script('ops/verify-pilot-backup.sh');
  assert.match(restore, /restore_db="lwc_restorecheck_/);
  assert.match(restore, /trap cleanup EXIT/);
  assert.match(restore, /--no-owner --no-acl/);
  assert.match(restore, /0031_order_history_keyset_index/);
  execFileSync('bash',['-n',resolve(root,'ops/verify-pilot-backup.sh')]);
});
