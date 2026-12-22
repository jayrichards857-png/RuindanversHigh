// A new school, from the first link to the first pass, the way an administrator
// without technical experience would do it. Also: a lost connection, a crashed
// page, and that a real school never shows demo words on any page.
// Usage: node tests/e2e/setup.cjs http://localhost:3000   (needs the server's DATABASE_URL)
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('setup');
const CODE = `SET-${Date.now() % 1000000}`;
const PASSWORD = 'violet kettle 2027';
const VIEWS = ['dashboard', 'announcements', 'chat', 'active-passes', 'alerts', 'bathroom-intelligence', 'hallways', 'cameras', 'secure', 'building', 'preferences', 'people', 'advanced', 'analytics', 'policies', 'audit-log', 'request-pass', 'pass-history', 'guidelines', 'class-passes', 'my-class', 'coverage'];

const TEACHERS = 'Title,First Name,Last Name,Email,Subject,Room\nMs.,Rosa,Carter,rosa@set.example,Math,101\nMr.,Theo,Banks,theo@set.example,Art,210\n,Broken,Line,not-an-email,,\n';
const STUDENTS = 'Last Name,First Name,Grade Level,Student Email,Homeroom Teacher\nLee,Ana,9,ana@set.example,rosa@set.example\nHome,No,11,no@set.example,\nMüller,Zoë,10,zoe@set.example,Mr. Banks\n';

(async () => {
  const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Setup High', '--code', CODE, '--admin-email', 'pat@set.example', '--timezone', 'UTC'], { encoding: 'utf8' });
  const link = BASE + /\/app\/invite#token=[\w-]+/.exec(out)[0];
  const browser = await chromium.launch();
  const errors = [];
  let expected = false; // errors made on purpose
  const person = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => expected || errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !expected && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
    return page;
  };
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 4).join(' / ')); }
  };
  const shows = (page, t) => page.getByText(t).first().waitFor().then(() => true, () => false);
  const join = async (page, url) => {
    await page.goto(url);
    await page.locator('input[autocomplete=new-password]').first().fill(PASSWORD);
    await page.getByLabel('Password again').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create my account' }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  };
  const go = async (page, view) => {
    await page.goto(`${BASE}/app#${view}`);
    await page.waitForTimeout(250);
  };
  const setup = (page) => page.locator('section', { has: page.getByRole('heading', { name: 'Set up your school' }) }).last();
  const admin = await person();
  const links = {};

  await step('the setup list', async () => {
    await admin.goto(link);
    await admin.getByLabel('Full name').fill('Pat Principal').catch(() => admin.getByLabel(/name/i).first().fill('Pat Principal'));
    await admin.locator('input[autocomplete=new-password]').first().fill(PASSWORD);
    await admin.getByLabel('Password again').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Create my account' }).click();
    check('A new administrator sees what to do first', await shows(admin, 'Set up your school'));
    check('…nothing is ticked yet', /0 of \d done/.test(await setup(admin).innerText()));
    await setup(admin).getByRole('button', { name: /^Open: Check your bell schedule/ }).click();
    check('A step opens the right settings page', await shows(admin, 'Regular day').then((x) => x || shows(admin, /Bell schedule/)));
    await go(admin, 'dashboard');
    await setup(admin).getByRole('button', { name: /time zone: it's right/ }).click();
    check('Ticking a step counts it', await shows(admin, /1 of \d done/));
    await admin.reload();
    check('…and it is remembered', await shows(admin, /1 of \d done/));
  });

  await step('reports before any pass', async () => {
    await go(admin, 'analytics');
    check('Reports are empty, not made up', await shows(admin, 'No finished school day yet'));
  });

  await step('adding teachers and students from a file', async () => {
    await go(admin, 'people');
    const add = async (name, text) => {
      await admin.getByRole('button', { name: 'Add many people' }).click();
      const dialog = admin.getByRole('dialog');
      await dialog.getByRole('radio', { name }).click();
      await dialog.locator('input[type=file]').setInputFiles({ name: `${name}.csv`, mimeType: 'text/csv', buffer: Buffer.from(text) });
      await dialog.getByTestId('roster-summary').waitFor();
      return dialog;
    };
    let d = await add('Teachers', TEACHERS);
    let text = await d.innerText();
    check('The preview says who is added and who is left out', /2 people will be added/.test(text) && /1 person left out/.test(text) && /line 4/.test(text), text.slice(0, 200).replace(/\n/g, ' '));
    check('…and nothing has happened yet', /Nothing has been changed yet/.test(text) && (await admin.evaluate(() => fetch('/api/members').then((r) => r.json()).then((x) => x.members.length))) === 1);
    await d.getByRole('button', { name: 'Add 2 people' }).click();
    await d.getByText('2 people added').waitFor();
    await d.getByRole('button', { name: 'Do that later' }).click();
    d = await add('Students', STUDENTS);
    await d.getByRole('button', { name: 'Add 3 people' }).click();
    await d.getByText('3 people added').waitFor();
    await d.getByRole('button', { name: 'Send sign-in links' }).click();
    const save = admin.waitForEvent('download');
    await admin.getByRole('dialog').getByRole('button', { name: /Make the links/ }).click();
    await admin.getByRole('dialog').getByRole('button', { name: /Download 5 links/ }).click();
    const csv = readFileSync(await (await save).path(), 'utf8');
    for (const l of csv.trim().split('\n').slice(1)) links[/(\w+)@set/.exec(l)[1]] = /https?:\S+/.exec(l)[0];
    check('One file has a link for each of the 5 people', Object.keys(links).length === 5, Object.keys(links).join(' '));
    await admin.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    check('Accents survive', await shows(admin, 'Zoë Müller'));
    check('The page says who never signed in', await shows(admin, /5 people .*(signed in|sign in)/));
  });

  const [rosa, ana, noHome] = [await person(), await person(), await person()];
  await step('the people join', async () => {
    await Promise.all([join(rosa, links.rosa), join(ana, links.ana), join(noHome, links.no)]);
    check('A link gets each person into their own account', (await shows(rosa, 'Carter')) && (await shows(ana, 'Ana')) && (await shows(noHome, 'No')));
    const again = await person();
    await again.goto(links.ana);
    check('A link works once', await shows(again, /isn't valid|no longer|already|expired/i));
    await again.context().close();
  });

  await step('a student without a homeroom', async () => {
    await go(noHome, 'request-pass');
    await noHome.getByRole('radio', { name: /Library/ }).click();
    await noHome.getByRole('radio', { name: /Study|Research|Print/ }).first().click();
    check('They must say whose class they are in', await noHome.getByRole('button', { name: 'Send request' }).isDisabled());
    await noHome.getByLabel('Whose class are you in right now?').selectOption(await noHome.locator('option', { hasText: 'Carter' }).first().getAttribute('value'));
    const request = noHome.getByRole('button', { name: 'Send request' });
    if (await request.isEnabled()) {
      await request.click();
      await go(rosa, 'dashboard');
      check('The request reaches that teacher', await shows(rosa, 'No Home'));
      await rosa.locator('section[aria-label="Requests waiting for you"] div.rounded-2xl', { hasText: 'No Home' }).getByRole('button', { name: 'Approve' }).click();
      check('…who approves it', await shows(noHome, /Approved/));
    } else {
      // Outside school hours ordinary requests are closed. Urgent ones never are.
      await noHome.getByRole('checkbox', { name: /Urgent/ }).check();
      await noHome.getByRole('radio', { name: /well/ }).first().click(); // urgent passes have their own reasons
      await noHome.getByRole('button', { name: 'Start urgent pass' }).click();
      await go(rosa, 'dashboard');
      check('The request reaches that teacher', await shows(rosa, 'No Home'));
      check('…and the student is out', await noHome.evaluate(() => fetch('/api/state').then((r) => r.json()).then((x) => x.snapshot.state.passes.some((p) => p.status === 'active'))));
    }
  });

  await step('changing someone', async () => {
    await go(admin, 'people');
    const row = admin.locator('li', { hasText: 'zoe@set.example' });
    await row.getByRole('button', { name: /Edit/ }).click();
    const d = admin.getByRole('dialog');
    await d.getByLabel('Last name').fill('Miller');
    await d.getByRole('button', { name: /Save/ }).click();
    check('An edited name shows everywhere', await shows(admin, 'Zoë Miller'));
  });

  await step('a place of their own', async () => {
    await go(admin, 'dashboard');
    await setup(admin).getByRole('button', { name: /^Open: Check the bathrooms/ }).click();
    await admin.locator('tr', { hasText: 'Nurse' }).getByRole('button', { name: 'Edit' }).click();
    const d = admin.getByRole('dialog');
    await d.getByLabel('Where it is').fill('Room 7, by the gym');
    await d.getByRole('button', { name: 'Save changes' }).click();
    await go(ana, 'request-pass');
    await ana.reload();
    check('Students see the new location', await shows(ana, 'Room 7, by the gym'));
  });

  await step('no demo words in a real school', async () => {
    const found = [];
    await Promise.all([['admin', admin], ['teacher', rosa], ['student', ana]].map(async ([who, page]) => {
      for (const v of VIEWS) {
        await go(page, v);
        const text = await page.locator('body').innerText();
        for (const line of text.split('\n')) if (/\bdemo\b|simulat|fictional|persona\b/i.test(line)) found.push(`${who} ${v}: ${line.slice(0, 80)}`);
      }
    }));
    check('No page mentions a demo or a simulation', found.length === 0, found.slice(0, 5).join(' | '));
  });

  await step('a lost connection', async () => {
    expected = true;
    await go(ana, 'dashboard');
    await ana.context().setOffline(true);
    check('Losing the connection is said, with the time of the last copy', await shows(ana, /Not connected\..*as it was at \d/));
    await ana.context().setOffline(false);
    await ana.getByText('Not connected.').waitFor({ state: 'detached', timeout: 15000 });
    check('…and the notice goes away by itself', true);
    // The server answering with errors is the same thing to the person looking.
    await rosa.route('**/api/state', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }));
    check('A broken server is said too', await rosa.getByText('Not connected.').waitFor({ timeout: 25000 }).then(() => true, () => false));
    await rosa.unroute('**/api/state');
    await rosa.getByText('Not connected.').waitFor({ state: 'detached', timeout: 15000 });
    expected = false;
  });

  await step('a crashed page', async () => {
    expected = true;
    const page = await person();
    // A copy of the school that the screens can't draw.
    await page.context().addCookies(await ana.context().cookies());
    await page.route('**/api/state', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      if (body.snapshot) body.snapshot.state.passes = [{ id: 'broken', status: 'active', get studentId() { return 'nobody'; } }], (body.snapshot.state.settings.policies = null);
      await route.fulfill({ response: res, json: body });
    });
    const told = page.waitForRequest('**/api/page-error').catch(() => null);
    await page.goto(`${BASE}/app#dashboard`);
    check('A crashed page says so instead of going white', await shows(page, 'This page stopped working'));
    check('…and the server hears about it', (await (await told)?.response())?.status() === 200);
    await page.unroute('**/api/state');
    await page.getByRole('button', { name: 'Reload the page' }).click();
    check('…and reloading brings it back', await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor().then(() => true, () => false));
    expected = false;
  });

  await step('finishing', async () => {
    await go(admin, 'dashboard');
    // The list goes away at once. Reloading before the server has it would bring it back.
    const saved = admin.waitForResponse((x) => x.url().endsWith('/api/commands') && x.request().method() === 'POST');
    await setup(admin).getByRole('button', { name: 'Hide this list' }).click();
    await saved;
    await admin.getByText('Set up your school').waitFor({ state: 'detached' });
    await admin.reload();
    await admin.getByText('Students out of class').waitFor();
    await admin.waitForTimeout(500);
    check('The setup list can be put away', (await admin.getByText('Set up your school').count()) === 0);
    await go(admin, 'audit-log');
    await admin.getByRole('radio', { name: /sign-in/i }).or(admin.getByRole('tab', { name: /sign-in/i })).first().click();
    check('Adding people from a file is in the record of people and sign-ins', await shows(admin, 'ana@set.example'));
  });

  check('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error(e); process.exit(1); });
