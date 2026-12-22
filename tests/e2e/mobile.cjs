// Phone checks (bottom tabs, menus that fit on screen, request → approve with the
// role menu, admin groups) plus every view of every role at 320–1440px with no
// horizontal overflow and no console errors.
// Usage: node tests/e2e/mobile.cjs http://localhost:3000 [--static]
const { chromium, devices } = require('playwright');
const { suite, urlFor, enterDemo } = require('./lib.cjs');
const BASE = process.argv[2] || 'http://localhost:3000';
const STATIC = process.argv.includes('--static');
const { check, finish } = suite('mobile + views');
const DEMO = urlFor(BASE, '/demo', STATIC);
const ROLES = {
  Student: ['dashboard', 'request-pass', 'pass-history', 'guidelines', 'preferences'],
  Teacher: ['dashboard', 'active-passes', 'attention', 'chat', 'my-class', 'secure', 'preferences'],
  'Hall monitor': ['dashboard', 'secure', 'preferences'],
  Administrator: ['dashboard', 'announcements', 'chat', 'active-passes', 'alerts', 'bathroom-intelligence', 'hallways', 'cameras', 'secure', 'building', 'preferences', 'people', 'advanced', 'analytics', 'policies', 'audit-log'],
};

(async () => {
  const browser = await browser_();
  async function browser_() { return chromium.launch(); }
  const errors = [];
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  const wait = (ms) => page.waitForTimeout(ms);
  const bottom = () => page.locator('nav[aria-label="Main navigation"]').last();
  const role = async (label) => {
    await page.getByRole('button', { name: /^Viewing as .*Change role$/ }).click();
    await page.getByRole('menuitemradio', { name: label }).click();
    await wait(350);
  };
  const fits = async (loc) => {
    const box = await loc.boundingBox();
    const vp = page.viewportSize();
    return box && box.x >= 0 && box.x + box.width <= vp.width + 1 && box.y >= 0;
  };
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 2).join(' / ')); await page.keyboard.press('Escape').catch(() => {}); }
  };

  await page.goto(DEMO + '#dashboard', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await enterDemo(page, { reset: !STATIC });

  await step('student tabs and menus', async () => {
    check('Bottom tab bar visible', await bottom().isVisible());
    await bottom().getByRole('button', { name: /History/ }).tap();
    await wait(300);
    check('History tab navigates', (await page.evaluate(() => location.hash)) === '#pass-history');
    await bottom().getByRole('button', { name: 'More' }).tap();
    const more = page.getByRole('menu', { name: 'More pages' });
    check('More menu fits on screen', await fits(more));
    await more.getByRole('menuitem').first().tap();
    await wait(300);
    check('More item navigates', !(await more.isVisible()));
    await page.getByRole('button', { name: /Demo menu/ }).tap();
    const demo = page.getByRole('menu', { name: 'Demo menu' });
    check('Demo menu fits on screen', await fits(demo));
    check('Demo menu has guide, pause, reset', (await demo.getByText('Demo guide').count()) === 1 && (await demo.getByRole('menuitem', { name: 'Pause simulation' }).count()) === 1 && (await demo.getByRole('menuitem', { name: 'Reset demo data' }).count()) === 1);
    await page.keyboard.press('Escape');
  });

  await step('request and approve on a phone', async () => {
    await bottom().getByRole('button', { name: /Home/ }).tap();
    await wait(300);
    await page.getByRole('button', { name: 'Library. Request a pass' }).tap();
    await wait(300);
    await page.getByRole('radio', { name: /Study|Research|Print/ }).first().tap();
    await page.getByRole('button', { name: 'Send request' }).tap();
    await wait(500);
    check('Request sent from phone', (await page.getByText('Waiting for Mr. Okafor').count()) > 0);
    await role('Teacher');
    const tile = page.locator('section[aria-label="Requests waiting for you"] div.rounded-2xl', { hasText: 'Jordan Rivera' });
    await tile.getByRole('button', { name: 'Approve' }).tap();
    await wait(500);
    check('Approve from phone', (await page.getByRole('button', { name: /Jordan Rivera, Library/ }).count()) > 0);
  });

  await step('admin groups on a phone', async () => {
    await role('Administrator');
    for (const t of ['Overview', 'Passes', 'Bathrooms', 'Settings', 'Advanced']) check('Admin bottom tab: ' + t, (await bottom().getByRole('button', { name: new RegExp(t) }).count()) === 1);
    await bottom().getByRole('button', { name: /Bathrooms/ }).tap();
    await wait(800);
    check('Bathrooms on phone shows 7 doorway sensors', (await page.locator('article[aria-label^="DOOR-"] svg[role="img"]').count()) === 7);
    await page.getByRole('button', { name: /^Manage / }).first().tap();
    check('Manage dialog fits on screen', await fits(page.getByRole('dialog')));
    await page.keyboard.press('Escape');
  });
  await ctx.close();

  // Every view, every role, several widths. Each in its own browser window, side by side.
  await Promise.all([320, 390, 768, 1280, 1440].map(async (w) => {
    const c = await browser.newContext({ viewport: { width: w, height: 900 } });
    const p = await c.newPage();
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${w}px ${m.text()}`); });
    p.on('pageerror', (e) => errors.push(`${w}px PAGEERROR ${e.message}`));
    await p.goto(DEMO + '#dashboard', { waitUntil: 'networkidle' });
    await p.evaluate(() => localStorage.clear());
    await p.reload({ waitUntil: 'networkidle' });
    await enterDemo(p, { reset: false });
    const over = [];
    for (const [r, views] of Object.entries(ROLES)) {
      if (w < 640) {
        await p.getByRole('button', { name: /Change role/ }).click();
        await p.getByRole('menuitemradio', { name: r }).click();
      } else await p.getByRole('radiogroup', { name: 'Demo role' }).getByRole('radio', { name: r }).click();
      await p.waitForTimeout(300);
      for (const v of views) {
        await p.evaluate((x) => { location.hash = x; }, v);
        await p.waitForTimeout(v === 'analytics' ? 1200 : 450);
        const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        const h1 = await p.locator('main h1').count();
        if (ov > 1) over.push(`${r}/${v} ${ov}px`);
        if (!h1) over.push(`${r}/${v} has no heading`);
      }
    }
    check(`All views fit at ${w}px`, over.length === 0, over.join(', '));
    await c.close();
  }));

  check('No console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); process.exitCode = 1; });
