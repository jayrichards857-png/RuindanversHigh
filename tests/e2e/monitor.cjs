// The hall monitor in a real browser: checking passes, telling the office, and staying in their lane.
// Usage: node tests/e2e/monitor.cjs http://localhost:3000
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('monitor');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  const shows = (t) => page.getByText(t).first().waitFor().then(() => true, () => false);
  const role = (name) => page.getByRole('radiogroup', { name: 'Demo role' }).getByRole('radio', { name }).click();
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 4).join(' / ')); }
  };

  await step('opening', async () => {
    await page.goto(`${BASE}/app`);
    await page.getByRole('button', { name: 'Open Ridgeline High School as hall monitor' }).click();
    check('The hall monitor screen opens', await shows('Mr. Walter Quill'));
    check('…with who is out', await shows('Out right now'));
    const nav = await page.getByRole('navigation', { name: 'Main navigation' }).innerText();
    check('…and only their own pages', /Home/.test(nav) && /Settings/.test(nav) && !/Passes|Chat|Alerts|More/.test(nav), nav.replace(/\n/g, ' '));
    check('No student search', (await page.getByRole('button', { name: /Search/ }).count()) === 0);
    for (const h of ['audit-log', 'people', 'chat', 'active-passes']) {
      await page.goto(`${BASE}/app#${h}`);
      await page.getByText('Out right now').waitFor();
    }
    check('Typing another page\'s address stays here', true);
  });

  await step('checking a pass', async () => {
    await role('Student');
    await page.goto(`${BASE}/app#request-pass`);
    await page.getByRole('radio', { name: /Library/ }).click();
    await page.getByRole('radio', { name: /Study|Research|Print/ }).first().click();
    await page.getByRole('button', { name: 'Send request' }).click();
    await role('Teacher');
    await page.goto(`${BASE}/app#dashboard`);
    await page.locator('section[aria-label="Requests waiting for you"] div.rounded-2xl', { hasText: 'Jordan Rivera' }).getByRole('button', { name: 'Approve' }).click();
    await role('Student');
    await page.goto(`${BASE}/app#dashboard`);
    await page.getByText('Approved · Live').waitFor();
    const code = (/Pass code\s*(\d{4})/.exec(await page.locator('body').innerText()) || [])[1];
    check('The student has a code to read out', Boolean(code), String(code));
    await role('Hall monitor');
    await page.getByRole('textbox', { name: 'Pass code' }).fill(code ?? '0000');
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    check('The monitor sees the pass is valid', await shows('Valid pass'));
    await page.getByRole('textbox', { name: 'Pass code' }).fill('0001');
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    check('An unknown code is not an accusation', await shows('not proof that a student did anything wrong'));
  });

  await step('telling the office', async () => {
    await page.getByRole('button', { name: 'Report something', exact: true }).click();
    check('It says what to do in an emergency', await shows('Emergency?'));
    await page.getByLabel('What is it?').selectOption('safety');
    await page.getByLabel('Where?').selectOption('stairs-2');
    await page.getByLabel(/Anything to add/).fill('Loose handrail');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    check('It is listed as sent', (await shows('Your reports')) && (await shows('Something is broken or unsafe: Under the west stairwell, second floor')));
    await role('Administrator');
    check('The administrator sees it on the home page', await shows('Something is broken or unsafe: Under the west stairwell, second floor'));
    await page.goto(`${BASE}/app#alerts`);
    await page.getByRole('radio', { name: 'Staff reports' }).or(page.getByRole('button', { name: 'Staff reports' })).first().click();
    const card = page.getByRole('article', { name: 'Something is broken or unsafe: Under the west stairwell, second floor' });
    check('…and can filter to it, with the note', /Loose handrail/.test(await card.innerText()));
    await card.getByRole('button', { name: 'Acknowledge' }).click();
    await role('Hall monitor');
    check('The monitor sees the office picked it up', await shows('Seen by the office'));
  });

  await step('phone', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`${BASE}/app#dashboard`);
    await page.getByText('Out right now').waitFor();
    check('Fits a phone', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const wide = [];
    for (const width of [640, 700, 768, 900, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await role('Administrator');
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) wide.push(width);
    }
    check('The top bar with four roles fits every width in between', wide.length === 0, wide.join(', '));
    await role('Hall monitor');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.getByText('Out right now').waitFor();
    await page.waitForTimeout(500);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/monitor-phone.png` });
    await page.setViewportSize({ width: 1280, height: 900 });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/monitor.png` });
  });

  check('No errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  finish();
})();
