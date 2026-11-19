import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: the restricted reader must not own or inherit ownership of any
// inventory or settlement relation it queries. Owners bypass PostgreSQL RLS.
test('restricted reader rejects ownership of Wi-Fi inventory and partner settlement tables', () => {
  const source = readFileSync(new URL('../src/lib/tenant-reader.ts',import.meta.url),'utf8');
  const match = source.match(/relname = ANY\(\$1::text\[\]\)[\s\S]*?\]\]\)/);
  assert.ok(match,'reader privilege verification must inspect a relation allowlist');
  for (const relation of ['sites','gateways','partner_settlements']) {
    assert.match(match[0],new RegExp("'"+relation+"'"));
  }
  assert.match(source,/Number\(current\.owned_table_count\) > 0/);
  assert.match(source,/Number\(current\.owner_memberships\) > 0/);
});
