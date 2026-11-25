import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root=resolve(import.meta.dirname,'..');
const read=path=>readFileSync(resolve(root,path),'utf8');

test('browser E2E job gates prereleases and runs a loopback-only no-DB demo',()=>{
  const ci=read('.github/workflows/ci.yml');
  assert.match(ci,/^  browser-e2e:\s*$/m);
  assert.match(ci,/runs-on: ubuntu-24\.04/);
  assert.match(ci,/npx playwright install --with-deps chromium/);
  assert.match(ci,/run: npm run test:browser/);
  assert.match(ci,/needs: \[quality, auth-integration, browser-e2e\]/);
  assert.match(ci,/NEXT_PUBLIC_DEMO_MODE: 'true'/);
  const server=read('ops/start-browser-uat.sh');
  assert.match(server,/DATABASE_URL/);
  assert.match(server,/SMTP_PASSWORD/);
  assert.match(server,/HOSTNAME:-.*127\.0\.0\.1/);
  assert.match(server,/\.next\/standalone\/server\.js/);
});

test('tests use a real desktop and emulated Android browser with no account writes',()=>{
  const cfg=read('playwright.config.mjs');
  assert.match(cfg,/desktop-chromium/);
  assert.match(cfg,/android-chromium/);
  assert.match(cfg,/Pixel 7/);
  assert.match(cfg,/reuseExistingServer: false/);
  const suite=read('e2e/public-preview.spec.mjs');
  assert.match(suite,/setViewportSize/);
  assert.match(suite,/No money charged/);
  assert.match(suite,/expect\(writes\)\.toEqual\(\[\]\)/);
  assert.match(suite,/offline cache must contain only the generic page/);
  assert.match(suite,/cache\.keys\(\)/);
  assert.match(suite,/account.*503/);
});

test('browser test dependency is locked to an exact version',()=>{
  const pkg=JSON.parse(read('package.json'));
  const lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.scripts['test:browser'],'playwright test');
  assert.match(pkg.devDependencies['@playwright/test'],/^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages[''].devDependencies['@playwright/test'],pkg.devDependencies['@playwright/test']);
});
