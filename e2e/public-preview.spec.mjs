import { expect, test } from '@playwright/test';

function protectedWrites(page) {
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
      requests.push(request.method() + ' ' + url.pathname);
  });
  return requests;
}

test('responsive storefront renders without horizontal overflow and filters sample plans', async ({ page }, info) => {
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading',{name:/Your internet/i})).toBeVisible();
  await expect(page.getByRole('button',{name:'Install web preview'})).toBeVisible();
  const cards=page.locator('.plan-grid article');
  await expect(cards).toHaveCount(6);
  const filters=page.getByRole('group',{name:'Filter demo plans'});
  await filters.getByRole('button',{name:'Wi-Fi',exact:true}).click();
  await expect(cards).toHaveCount(3);
  await filters.getByRole('button',{name:'eSIM',exact:true}).click();
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({hasText:'eSIM Pro'})).toHaveCount(1);
  await filters.getByRole('button',{name:'All plans'}).click();
  await expect(cards).toHaveCount(6);
  for (const width of info.project.name==='android-chromium'?[360,393,412]:[1024,1280]) {
    await page.setViewportSize({width,height:780});
    const sizes=await page.evaluate(()=>({
      doc:document.documentElement.scrollWidth,
      viewport:document.documentElement.clientWidth,
      body:document.body.scrollWidth,
    }));
    expect(sizes.doc,`document overflow at ${width}px`).toBeLessThanOrEqual(sizes.viewport+2);
    expect(sizes.body,`body overflow at ${width}px`).toBeLessThanOrEqual(sizes.viewport+2);
  }
  expect(pageErrors).toEqual([]);
});

test('manual install dialog traps keyboard focus and restores the trigger on dismissal', async ({page}) => {
  // Suppress the native browser install event so the manual instructions
  // path can be tested deterministically in both browser projects.
  await page.addInitScript(() => {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  });
  await page.goto('/');
  const trigger = page.getByRole('button', {name:'Install web preview'});
  await trigger.click();
  const modal = page.getByRole('dialog', {name:'Add the preview to your home screen'});
  const close = modal.getByRole('button', {name:'Close installation instructions'});
  const done = modal.getByRole('button', {name:'Understood'});
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(done).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(done).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await done.click();
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('browser-only Wi-Fi checkout calculates ₵ amounts and never posts an order', async ({page})=>{
  const writes=protectedWrites(page);
  await page.goto('/');
  const card=page.locator('.plan-card').filter({hasText:'Quick Connect'});
  await card.getByRole('button',{name:/Simulate purchase/}).click();
  const modal=page.getByRole('dialog',{name:'Quick Connect'});
  await expect(modal).toBeVisible();
  const close = modal.getByRole('button',{name:'Close dialog'});
  await expect(close).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await page.keyboard.press('Shift+Tab');
  await expect(modal.getByRole('button',{name:/Preview checkout/})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await modal.getByRole('button',{name:'Increase quantity'}).click();
  await modal.getByLabel('Illustrative hotspot').selectOption('pilot-accra-b');
  await modal.getByRole('button',{name:/Preview checkout — no payment/}).click();
  const receipt=modal.getByRole('status',{name:'Illustrative checkout outcome'});
  await expect(receipt).toBeVisible();
  for (const phrase of ['₵5.00','Accra pilot · Site B','NOT PAID OR ACTIVATED','No money charged','No account or order created'])
    await expect(receipt).toContainText(phrase);
  await expect(modal.getByText('Saving quotes to a customer', {exact:false})).toBeVisible();
  await modal.getByRole('button',{name:'Increase quantity'}).click();
  await expect(receipt).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(card.getByRole('button',{name:/Simulate purchase/})).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
  expect(writes).toEqual([]);
});

test('eSIM preview respects quantity cap and creates no activation',async({page})=>{
  const writes=protectedWrites(page);
  await page.goto('/');
  await page.locator('.plan-card').filter({hasText:'eSIM Starter'})
    .getByRole('button',{name:/Simulate purchase/}).click();
  const modal=page.getByRole('dialog',{name:'eSIM Starter'});
  await expect(modal.getByLabel('Illustrative hotspot')).toHaveCount(0);
  const plus=modal.getByRole('button',{name:'Increase quantity'});
  for(let i=0;i<4;i++) await plus.click();
  await expect(plus).toBeDisabled();
  await modal.getByRole('button',{name:/Preview checkout — no payment/}).click();
  const receipt=modal.getByRole('status',{name:'Illustrative checkout outcome'});
  await expect(receipt).toContainText('₵175.00');
  await expect(receipt).toContainText('eSIM profile issued');
  await expect(receipt).not.toContainText('Proposed hotspot');
  expect(writes).toEqual([]);
});

test('Wi-Fi captive portal is demonstrative, not an actual router or entitlement',async({page})=>{
  const writes=protectedWrites(page);
  await page.goto('/portal');
  await expect(page.getByRole('heading',{name:'Welcome to a smarter connection.'})).toBeVisible();
  await expect(page.getByText('This page is not linked to a router.',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Preview authorization'}).click();
  await expect(page.getByRole('status')).toContainText('no network access was granted');
  await page.getByRole('radio',{name:'Workweek'}).check();
  await expect(page.getByRole('button',{name:'Preview authorization'})).toBeEnabled();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('account API blocked, PWA metadata valid, cached offline fallback contains no private data',async({page})=>{
  expect((await page.request.get('/api/account')).status()).toBe(503);
  await page.goto('/account');
  await expect(page.getByRole('heading',{name:'Customer access is not open yet'})).toBeVisible();
  await expect(page.getByText('Public account registration',{exact:false})).toBeVisible();
  const manifest=await page.request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  const data=await manifest.json();
  expect(data.name).toContain('Development Preview');
  expect(data.display).toBe('standalone');
  expect(data.icons.some(item=>item.purpose==='maskable')).toBe(true);
  await page.goto('/');
  await page.evaluate(async()=>{
    if(!('serviceWorker' in navigator)) throw new Error('Service worker unsupported');
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole('heading',{name:/Your internet/i})).toBeVisible();
  const preflight=await page.evaluate(async()=>{
    const cache=await caches.open('lwc-preview-offline-v2');
    const cached=await cache.match('/offline.html');
    return {
      controlled: Boolean(navigator.serviceWorker.controller),
      paths: (await cache.keys()).map(req=>new URL(req.url).pathname),
      html: cached ? await cached.text() : null,
    };
  });
  expect(preflight.controlled, 'service worker must control navigation').toBe(true);
  expect(preflight.paths, 'offline cache must contain only the generic page').toEqual(['/offline.html']);
  expect(preflight.html).toContain("You're offline");
  expect(preflight.html).toContain('No private account details');
  expect(preflight.html).not.toMatch(/customer_sessions|password_hash|payment_reference/);
  // Actual device network loss remains a separate manual acceptance gate.
  // Chromium's emulated offline mode continued to return cached HTML even
  // while the service worker controlled navigation, so it is NOT claimed here.
});


test('community network planner recalculates capacity without sending private or mutating requests', async ({page}) => {
  const writes=protectedWrites(page);
  await page.goto('/network-planner');
  await expect(page.getByRole('heading',{name:'Community network planner'})).toBeVisible();
  await expect(page.getByText('Assumed capacity meets demand.')).toBeVisible();
  await page.getByLabel('Measured or assumed backhaul Mbps').fill('50');
  await expect(page.getByText('Estimated shortfall: 40 Mbps.')).toBeVisible();
  await page.getByLabel('People at peak time').fill('');
  await expect(page.getByText('Enter valid whole-number assumptions within the indicated ranges.')).toBeVisible();
  expect(writes).toEqual([]);
});


test('community power planner estimates battery and solar from editable loads',async({page})=>{
  await page.goto('/network-planner');
  await expect(page.getByText('Nominal battery estimate: 2250 Wh / 94 Ah')).toBeVisible();
  await expect(page.getByText('Daily-energy solar estimate: 720 W')).toBeVisible();
  await page.getByLabel('Required battery backup hours').fill('24');
  await expect(page.getByText('Nominal battery estimate: 4500 Wh / 188 Ah')).toBeVisible();
  await page.getByLabel('Assumed peak sun hours per day').fill('0');
  await expect(page.getByText('Enter valid power assumptions.')).toBeVisible();
});
