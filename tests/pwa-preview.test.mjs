import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

test('mobile preview manifest is standalone, explicitly a demo, and provides valid icons', () => {
  const source = read('src/app/manifest.ts');
  assert.match(source, /Development Preview/);
  assert.match(source, /start_url:\s*'\/\?source=installed-preview'/);
  assert.match(source, /scope:\s*'\/'/);
  assert.match(source, /display:\s*'standalone'/);
  assert.match(source, /No live data service, payment or activation/);
  for (const [filename, size] of [
    ['connect-180.png', 180],
    ['connect-192.png', 192],
    ['connect-512.png', 512],
    ['connect-maskable-512.png', 512],
  ]) {
    const bytes = readFileSync(join(root, 'public', 'icons', filename));
    assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  assert.match(source, /connect-maskable-512.png/);
  assert.match(source, /purpose:\s*'maskable'/);
});

test('service worker caches only public offline screen and never handles APIs or non-navigation requests', async () => {
  const handlers = new Map();
  const cached = [];
  const networkRequests = [];
  const origin = 'https://lightworldconnect.lightworldtech.com';
  const offline = { status: 200, body: 'Public offline-only page' };
  let connected = true;
  const worker = {
    location: { origin },
    addEventListener: (name, listener) => handlers.set(name, listener),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const caches = {
    open: async (name) => {
      assert.equal(name, 'lwc-preview-offline-v2');
      return {
        add: async (request) => { cached.push(request.url); },
        match: async (url) => url === '/offline.html' ? offline : undefined,
      };
    },
    keys: async () => ['lwc-preview-offline-v1', 'lwc-preview-offline-v2', 'unrelated-cache'],
    delete: async (key) => { assert.equal(key, 'lwc-preview-offline-v1'); return true; },
  };
  class RequestFixture {
    constructor(url, options) { this.url=url; this.cache=options?.cache; }
  }
  runInNewContext(read('public/sw.js'), {
    self: worker, caches, Request: RequestFixture, URL,
    Response: { error: () => ({ status: 0 }) },
    fetch: async (request, options) => {
      assert.equal(options?.cache, 'no-store', 'offline handling must bypass browser HTTP cache');
      networkRequests.push(request.url);
      if (!connected) throw new Error('offline');
      return { status: 200, body: 'Live network response' };
    },
  });
  assert.deepEqual([...handlers.keys()].sort(), ['activate', 'fetch', 'install']);
  const tasks = [];
  handlers.get('install')({ waitUntil: (task) => tasks.push(task) });
  await Promise.all(tasks);
  assert.deepEqual(cached, ['/offline.html']);
  const cleanup = [];
  handlers.get('activate')({ waitUntil: (task) => cleanup.push(task) });
  await Promise.all(cleanup);
  const respond = (request) => {
    let response;
    handlers.get('fetch')({ request, respondWith: (promise) => { response = promise; } });
    return response;
  };
  assert.equal(respond({ url: origin + '/api/account', method:'GET',mode:'navigate' }), undefined);
  assert.equal(respond({ url: origin + '/api/auth/login', method:'POST',mode:'navigate' }), undefined);
  assert.equal(respond({ url: origin + '/manifest.webmanifest', method:'GET',mode:'cors' }), undefined);
  assert.equal(respond({ url:'https://other.example/',method:'GET',mode:'navigate' }), undefined);
  const online = await respond({ url:origin+'/account', method:'GET',mode:'navigate' });
  assert.equal(online.body, 'Live network response');
  connected = false;
  const fallback = await respond({ url:origin+'/account', method:'GET',mode:'navigate' });
  assert.equal(fallback, offline);
  assert.deepEqual(cached, ['/offline.html']);
  assert.deepEqual(networkRequests, [origin+'/account',origin+'/account']);
});

test('offline screen contains no private state or external dependencies', () => {
  const html = read('public/offline.html');
  assert.match(html, /You're offline/);
  assert.match(html, /No private account details/);
  assert.doesNotMatch(html, /<script\s+src=|<link\s+href=|https?:\/\//i);
});

test('installation UI offers user-triggered prompts and never advertises an APK', () => {
  const source = read('src/components/install-preview.tsx');
  assert.match(source, /beforeinstallprompt/);
  assert.match(source, /onClick=\{\(\) => void requestInstall\(\)\}/);
  assert.match(source, /serviceWorker.register\('\/sw.js', \{ scope: '\/' \}\)/);
  assert.match(source, /not\s+an\s+Android\s+APK/);
  assert.match(source, /role="dialog" aria-modal="true"/);
  assert.match(source, /Preview only\. No real payments/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|caches\.open|alert\(|confirm\(/);
  assert.match(read('src/components/connect-dashboard.tsx'), /<InstallPreview\s*\/>/);
});

test('manual installation instructions preserve modal keyboard and scroll boundaries', () => {
  const source = read('src/components/install-preview.tsx');
  assert.match(source, /event.key !== 'Tab'/);
  assert.match(source, /event.shiftKey && active === first/);
  assert.match(source, /!event.shiftKey && active === last/);
  assert.match(source, /document.body.style.overflow = 'hidden'/);
  assert.match(source, /document.body.style.overflow = previousOverflow/);
  assert.match(source, /trigger.focus\(\{ preventScroll: true \}\)/);
  assert.match(read('e2e/public-preview.spec.mjs'), /manual install dialog traps keyboard focus/);
});
