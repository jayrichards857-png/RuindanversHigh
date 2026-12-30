// Clever in the browser: an administrator connects it, chooses the school,
// brings people in, and people sign in with it, also from Clever's own page.
// Clever here is a stand-in (tests/fake-clever.mjs): this shows our side
// works, not that the real Clever agrees.
// Usage: node tests/e2e/clever.cjs http://localhost:3000   (the server needs REALPASS_TEST_CLEVER)
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { setUpTwoStep, suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('clever');
const CODE = `CLV-${Date.now() % 1000000}`;
const PASSWORD = 'violet kettle 2027';
const [NORTH, SOUTH] = ['5c0north', '5c0south'];
const user = (id, first, last, roles) => ({ id, district: 'd1', name: { first, last }, email: `${first.toLowerCase()}@clv.example`, roles });
const at = (school, more = {}) => ({ school, schools: [school], ...more });

(async () => {
  const { fakeClever } = await import('../fake-clever.mjs');
  const c = await fakeClever(Number(new URL(process.env.REALPASS_TEST_CLEVER).port));
  c.districts.set('d1', 'district-key');
  c.schools = [{ id: NORTH, district: 'd1', name: 'North High' }, { id: SOUTH, district: 'd1', name: 'South Middle' }];
  c.users = [
    user('a1', 'Dana', 'District', { district_admin: {} }),
    user('t1', 'Rosa', 'Carter', { teacher: at(NORTH, { title: 'Ms.' }) }),
    user('s1', 'Ana', 'Lee', { student: at(NORTH, { grade: '9' }) }),
    user('s2', 'Max', 'Roy', { student: at(NORTH, { grade: '10' }) }),
    user('s3', 'Kid', 'Small', { student: at(NORTH, { grade: '7' }) }),
    user('s9', 'Far', 'Away', { student: at(SOUTH, { grade: '7' }) }),
    // The administrator's own address, on a student's Clever account.
    { ...user('z1', 'Pat', 'Twin', { student: at(SOUTH, { grade: '7' }) }), email: 'pat@clv.example' },
  ];
  c.sections = [{ id: 'e1', district: 'd1', school: NORTH, subject: 'homeroom/advisory', teacher: 't1', teachers: ['t1'], students: ['s1', 's2'] }];
  const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Clever High', '--code', CODE, '--admin-email', 'pat@clv.example', '--timezone', 'UTC'], { encoding: 'utf8' });
  const link = BASE + /\/app\/invite#token=[\w-]+/.exec(out)[0];
  const browser = await chromium.launch();
  const errors = [];
  const person = async (viewport = { width: 1280, height: 900 }) => {
    const page = await (await browser.newContext({ viewport })).newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
    return page;
  };
  let stopped = false; // each step needs the ones before it
  const step = async (name, fn) => {
    if (stopped) return check(name, false, 'not run');
    try { await fn(); } catch (e) { stopped = true; check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 4).join(' / ')); }
  };
  const shows = (page, t) => page.getByText(t).first().waitFor().then(() => true, () => false);
  const shot = (page, name) => process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/clever-${name}.png` });
  const signedIn = (page) => page.getByRole('button', { name: 'Sign out', exact: true }).waitFor().then(() => true, () => false);
  const nobody = (page) => page.evaluate(async () => (await (await fetch('/api/session')).json()).signedIn === false);
  const withClever = async (page, id) => {
    c.account = id;
    await page.goto(`${BASE}/app?school=${CODE}`);
    await page.getByRole('button', { name: 'Log in with Clever' }).click();
  };
  const connect = async (page, id) => {
    c.account = id;
    await page.getByRole('button', { name: 'Connect Clever' }).click();
    await page.getByLabel('Your own password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Go to Clever' }).click();
  };
  const admin = await person();

  await step('connecting', async () => {
    await admin.goto(link);
    await admin.getByLabel(/name/i).first().fill('Pat Principal');
    await admin.locator('input[autocomplete=new-password]').first().fill(PASSWORD);
    await admin.getByLabel('Password again').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Create my account' }).click();
    await setUpTwoStep(admin, PASSWORD);
    await signedIn(admin);
    await admin.goto(`${BASE}/app#preferences`);
    await admin.getByRole('button', { name: /^Google and Clever/ }).click();
    check('Settings says what has to happen first', await shows(admin, /Your district adds HallTempo in Clever/));
    check('…that this is a stand-in, not Clever', await shows(admin, 'test stand-in, not the real Clever'));
    check('…and that Google isn\'t set up on this server', await shows(admin, 'Not set up on this server.'));
    await shot(admin, 'not-connected');
    await connect(admin, 't1');
    check('A teacher\'s Clever account can\'t connect the school', await shows(admin, /doesn't run a school/) && !(await admin.getByText('Clever is connected.').count()));
    await connect(admin, 'a1');
    check('A district administrator\'s can', await shows(admin, 'Clever is connected.'));
    check('The address holds nothing from Clever', !/connection=|code=|state=/.test(admin.url()), admin.url());
    check('It says that no school is chosen yet', await shows(admin, 'Not chosen yet'));
  });

  await step('bringing people in', async () => {
    await admin.getByRole('button', { name: 'See who would be brought in' }).click();
    const choose = admin.getByLabel('School in Clever');
    await choose.waitFor();
    check('With several schools it asks which one', (await choose.locator('option').allInnerTexts()).join() === 'Choose a school,North High,South Middle');
    check('…and doesn\'t go on without an answer', await admin.getByRole('button', { name: 'See what would change' }).isDisabled());
    await shot(admin, 'school');
    await choose.selectOption(NORTH);
    await admin.getByRole('button', { name: 'See what would change' }).click();
    const summary = admin.getByTestId('clever-summary');
    await summary.waitFor();
    check('It says what would happen first', /3 people will be added, 0 updated and 0 removed/.test(await summary.innerText()), await summary.innerText());
    check('…and who is left out, and why', await shows(admin, 'HallTempo works with grades 9 to 12.'));
    await admin.getByText('Update every night').click();
    await shot(admin, 'check');
    await admin.getByRole('button', { name: 'Do it' }).click();
    check('…and then does it', await shows(admin, /3 people added/));
    await admin.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    check('The school and the update are shown', await shows(admin, 'North High') && await shows(admin, /3 added, 0 changed, 0 left/));
    await shot(admin, 'connected');
    await admin.getByRole('button', { name: 'Check for changes' }).click();
    check('Next time it goes straight to the changes', await shows(admin, /0 people will be added/));
    await admin.keyboard.press('Escape');
  });

  const ana = await person({ width: 390, height: 844 });
  await step('a student logs in on a phone', async () => {
    await ana.goto(`${BASE}/app?school=${CODE}`);
    await ana.getByRole('button', { name: 'Log in with Clever' }).waitFor();
    await shot(ana, 'sign-in-phone');
    await withClever(ana, 's1');
    check('A student from Clever gets in without a password', await ana.waitForURL(`${BASE}/app`).then(() => true, () => false));
    check('…as themselves', await ana.getByRole('heading', { name: /Ana/ }).first().waitFor().then(() => true, () => false));
  });

  const max = await person({ width: 1024, height: 768 });
  await step('from Clever\'s own page', async () => {
    c.account = 's2';
    await max.goto(c.portal(`${BASE}/api/auth/clever/callback`));
    check('Clicking HallTempo in Clever signs in at the right school', await max.getByRole('heading', { name: /Max/ }).first().waitFor().then(() => true, () => false));
    check('…with a clean address', max.url() === `${BASE}/app`, max.url());
  });

  const other = await person();
  await step('people who should not get in', async () => {
    c.account = 's9';
    await other.goto(c.portal(`${BASE}/api/auth/clever/callback`));
    check('Somebody from another school is told what to do', await shows(other, /HallTempo doesn't know this Clever account yet/));
    await shot(other, 'not-linked');
    check('…and isn\'t signed in', await nobody(other));
    await withClever(other, 'z1');
    check('A Clever account with the administrator\'s email needs the HallTempo password', await shows(other, /One time only/));
    await other.getByLabel('Your HallTempo password').fill('wrong password 1');
    await other.getByRole('button', { name: /^Link Clever/ }).click();
    check('…and doesn\'t get in without it', await other.getByRole('alert').first().waitFor().then(() => true, () => false) && await nobody(other));
    // A student can't look at the connection either.
    check('A student can\'t see or use the connection', (await ana.evaluate(async () => (await fetch('/api/connections')).status)) === 403);
  });

  await step('disconnecting', async () => {
    await admin.getByRole('button', { name: 'Disconnect', exact: true }).first().click();
    check('It warns who could no longer get in', await shows(admin, /3 people have no password/));
    await admin.getByRole('dialog').getByLabel('Your own password').fill(PASSWORD);
    await admin.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    check('Disconnecting works', await shows(admin, 'Clever is disconnected.'));
    await ana.goto(`${BASE}/app?school=${CODE}`);
    await ana.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    check('People who came through Clever are signed out, and the button is gone', (await ana.getByRole('button', { name: 'Log in with Clever' }).count()) === 0);
  });

  check('No errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  await c.close();
  finish();
})();
