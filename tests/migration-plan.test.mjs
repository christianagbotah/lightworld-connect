import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getMigrationPlan } from '../db/migration-plan.mjs';

const root = resolve(import.meta.dirname, '..');

test('migration runner includes all sequential SQL files, including the latest index', () => {
  const plan = getMigrationPlan(root);
  assert.equal(plan[0][0], '0001_initial');
  assert.ok(plan.some(([id]) => id === '0031_order_history_keyset_index'));
  assert.ok(plan.some(([id]) => id === '0032_site_feasibility'));
  assert.ok(plan.some(([id]) => id === '0033_site_survey_events'));
  assert.ok(plan.some(([id]) => id === '0034_wifi_voucher_batch_drafts'));
  assert.ok(plan.some(([id]) => id === '0035_wifi_voucher_draft_procedure'));
  assert.ok(plan.some(([id]) => id === '0036_wifi_voucher_draft_history'));
  assert.ok(plan.some(([id]) => id === '0037_wifi_voucher_agent_registry'));
  assert.ok(plan.some(([id]) => id === '0038_wifi_voucher_draft_review'));
  assert.ok(plan.some(([id]) => id === '0039_wifi_voucher_stock_rehearsal'));
  assert.ok(plan.some(([id]) => id === '0040_wifi_voucher_redemption_rehearsal'));
  assert.ok(plan.some(([id]) => id === '0041_wifi_voucher_fixture_accounting'));
  assert.ok(plan.length >= 41);
  assert.deepEqual(plan.map((item) => item[0]), [...new Set(plan.map((item) => item[0]))]);
});

test('migration inventory rejects missing version numbers before touching a DB', () => {
  const root = mkdtempSync(join(tmpdir(), 'lwc-migration-gap-'));
  try {
    const directory = join(root, 'db', 'migrations');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, '0002_first.sql'), 'SELECT 1;');
    writeFileSync(join(directory, '0004_missing_third.sql'), 'SELECT 1;');
    assert.throws(() => getMigrationPlan(root), /Missing, duplicate or out-of-sequence/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('migration inventory rejects unsafe or malformed SQL migration filenames', () => {
  const root = mkdtempSync(join(tmpdir(), 'lwc-migration-name-'));
  try {
    const directory = join(root, 'db', 'migrations');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, '0002_good.sql'), 'SELECT 1;');
    writeFileSync(join(directory, '0003_bad-NAME.sql'), 'SELECT 1;');
    assert.throws(() => getMigrationPlan(root), /Invalid SQL migration filename/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
