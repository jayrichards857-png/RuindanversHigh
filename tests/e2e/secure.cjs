// Emergency Secure Mode against a running RealPass server: who can start and end
// it, what each role sees, and what a screen shows when it loses its connection.
// Usage: node tests/e2e/secure.cjs http://localhost:3000
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('secure');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (viewport = { width: 1440, height: 900 }) => {
    const page = await (await browser.newContext({ viewport })).newPage();
    page.setDefaultTimeout(10000);
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    return page;
  };
  const body = (p) => p.locator('body').innerText();
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 5).join(' / ')); }
  };
  const go = async (p, v) => { await p.evaluate((x) => { location.hash = x; }, v); await p.waitForTimeout(400); };
  const seen = (p, text, ms = 12000) => p.getByText(text).filter({ visible: true }).first().waitFor({ timeout: ms }).then(() => true, () => false);

  const d = await newPage();
  const role = async (name) => { await d.getByRole('radiogroup', { name: 'Demo role' }).getByRole('radio', { name }).click(); await d.waitForTimeout(900); };
  await step('Emergency Secure Mode in a demo school', async () => {
    await d.goto(BASE + '/app', { waitUntil: 'networkidle' });
    await d.getByRole('button', { name: 'Open Harbor Point Academy as Administrator' }).click();
    await d.getByRole('button', { name: 'Switch school' }).waitFor();
    await go(d, 'secure');
    const text = await body(d);
    check('It says what it can\'t do', text.includes('call 911') && text.includes("can't tell you that a place, or the school, is safe") && text.includes("Don't go anywhere that may be dangerous"));
    check('All five answers are explained', ['Occupied', 'Detection unreliable', 'Camera unavailable', 'Unknown', 'Verified empty'].every((s) => text.includes(s)));
    await d.getByRole('button', { name: 'Start Secure Mode' }).click();
    const dlg = d.getByRole('alertdialog');
    check('It can\'t start before you say if it is a drill', await dlg.getByRole('button', { name: /^Start/ }).isDisabled());
    await dlg.getByLabel(/A drill/).check();
    await dlg.getByRole('button', { name: 'Start the drill' }).click();
    check('Everyone sees it is a drill', await seen(d, 'DRILL. Emergency Secure Mode is on'));
    await role('Student');
    const s = await body(d);
    check('A student sees the notice and what to do', s.includes('DRILL. Emergency Secure Mode is on') && s.includes('Do what your teacher tells you'));
    await go(d, 'secure');
    check('A student can\'t open the areas', (await d.locator('main li[data-area]').count()) === 0 && (await d.evaluate(async () => (await (await fetch('/api/state')).json()).snapshot.sim.areas.length)) === 0);
    await go(d, 'request-pass');
    check('Routine passes are paused for students', await seen(d, /Routine passes are paused/));
    await role('Hall monitor');
    await go(d, 'secure');
    check('A hall monitor sees the areas and can check them', (await d.locator('main li[data-area]').count()) >= 19 && (await d.getByRole('button', { name: /^I looked in/ }).count()) > 0);
    check('A hall monitor can\'t end it', (await d.getByRole('button', { name: 'End Secure Mode' }).count()) === 0);
    await role('Teacher');
    await go(d, 'secure');
    check('A teacher sees who may check', await seen(d, /administrators and hall monitors check places/));
    await role('Administrator');
    await go(d, 'secure');
    await d.getByRole('button', { name: 'End Secure Mode' }).click();
    await d.getByRole('alertdialog').getByRole('button', { name: 'End Secure Mode' }).click();
    check('An administrator can end it', await d.getByText('DRILL. Emergency Secure Mode is on').waitFor({ state: 'detached' }).then(() => true, () => false));
    await go(d, 'cameras');
    check('A demo school says that its cameras are simulated', await seen(d, 'Its hallway cameras and doorway sensors are simulated'));
  });

  await step('a lost connection', async () => {
    await go(d, 'secure');
    // Not a bathroom: in a demo school somebody may walk in meanwhile, and that ends a check.
    const row = d.locator('main li[data-status="unknown"]', { has: d.getByRole('button', { name: /^I looked in/, disabled: false }), hasNotText: /bathroom/i }).first();
    const id = await row.getAttribute('data-area');
    const same = (status, ms) => d.locator(`main li[data-area="${id}"][data-status="${status}"]`).waitFor({ timeout: ms }).then(() => true, () => false);
    await row.getByRole('button', { name: /^I looked in/ }).click();
    await d.getByRole('button', { name: 'Yes, I looked. Nobody is there.' }).click();
    check('A check shows as "verified empty"', await same('verified-empty', 12000));
    await d.context().setOffline(true);
    check('Without a connection, "verified empty" goes back to "unknown"', await same('unknown', 40000));
    check('The screen says why', await seen(d, /This screen lost its connection/));
    await d.context().setOffline(false);
    // The simulated people walk on meanwhile. If one of them came by, the check has ended, and the screen has to say so.
    const ended = d.locator(`main li[data-area="${id}"]`, { hasText: 'That no longer counts: something was noticed there' });
    const back = await Promise.any([same('verified-empty', 15000), ended.waitFor({ timeout: 15000 }).then(() => true, () => false)].map(async (w) => (await w) || Promise.reject(new Error('no')))).then(() => true, () => false);
    const now = (await d.locator(`main li[data-area="${id}"]`).innerText()).replace(/\s+/g, ' ');
    check('With the connection, the screen says what is true now', back && !now.includes('lost its connection'), now);
  });

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  check('No console errors', real.length === 0, real.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); finish(); process.exitCode = 1; });
