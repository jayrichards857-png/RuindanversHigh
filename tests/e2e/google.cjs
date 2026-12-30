// Google in the browser: an administrator connects it, brings people in, and
// people sign in with it. Google here is a stand-in (tests/fake-google.mjs):
// this shows our side works, not that the real Google agrees.
// Usage: node tests/e2e/google.cjs http://localhost:3000   (the server needs REALPASS_TEST_GOOGLE)
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { setUpTwoStep, suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('google');
const CODE = `GOO-${Date.now() % 1000000}`;
const PASSWORD = 'violet kettle 2027';
const BOSS = { sub: '1', email: 'pat@goo.example', hd: 'goo.example', admin: true };
const user = (id, first, last, folder) => ({ id, primaryEmail: `${first.toLowerCase()}@goo.example`, name: { givenName: first, familyName: last }, orgUnitPath: folder, suspended: false, archived: false });

(async () => {
  const { fakeGoogle } = await import('../fake-google.mjs');
  const g = await fakeGoogle(Number(new URL(process.env.REALPASS_TEST_GOOGLE).port));
  g.users = [user('11', 'Rosa', 'Carter', '/Staff/Teachers'), user('12', 'Theo', 'Banks', '/Staff/Teachers'), user('21', 'Ana', 'Lee', '/Students/Grade 9'), user('22', 'Max', 'Roy', '/Students/Grade 10'), user('31', 'Cook', 'Kay', '/Staff/Kitchen')];
  const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Google High', '--code', CODE, '--admin-email', BOSS.email, '--timezone', 'UTC'], { encoding: 'utf8' });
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
  const shot = (page, name) => process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/google-${name}.png` });
  const signedIn = (page) => page.getByRole('button', { name: 'Sign out', exact: true }).waitFor().then(() => true, () => false);
  const withGoogle = async (page, account) => {
    g.account = account;
    await page.goto(`${BASE}/app?school=${CODE}`);
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
  };
  const connect = async (page, button, account) => {
    g.account = account;
    await page.getByRole('button', { name: button }).click();
    await page.getByLabel('Your own password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Go to Google' }).click();
  };
  const admin = await person();
  let codes; // the administrator's recovery codes

  await step('connecting', async () => {
    await admin.goto(link);
    await admin.getByLabel(/name/i).first().fill('Pat Principal');
    await admin.locator('input[autocomplete=new-password]').first().fill(PASSWORD);
    await admin.getByLabel('Password again').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Create my account' }).click();
    ({ codes } = await setUpTwoStep(admin, PASSWORD));
    await signedIn(admin);
    await admin.goto(`${BASE}/app#preferences`);
    await admin.getByRole('button', { name: /^Google and Clever/ }).click();
    check('Settings has a Google section that says it is not connected', await shows(admin, 'Not connected'));
    check('…and that this is a stand-in, not Google', await shows(admin, 'test stand-in, not the real Google'));
    await shot(admin, 'not-connected');
    g.odd = { deny: true };
    await connect(admin, 'Connect with people', BOSS);
    check('Saying no at Google is explained', await shows(admin, 'You stopped before it was finished'));
    g.odd = {};
    await connect(admin, 'Connect with people', { ...BOSS, admin: false });
    check('An account that may not see people is explained', await shows(admin, /can't see your school's list of people/) && !(await admin.getByText('Google is connected.').count()));
    await connect(admin, 'Connect with people', BOSS);
    check('Connecting works and comes back to the same page', await shows(admin, 'Google is connected.'));
    check('The address holds nothing from Google', !/connection=|code=|state=/.test(admin.url()), admin.url());
    check('It shows the domain', await shows(admin, 'goo.example'));
  });

  await step('bringing people in', async () => {
    await admin.getByRole('button', { name: 'Choose who to bring in' }).click();
    check('It lists the folders', await admin.getByLabel('/Staff/Kitchen is').waitFor().then(() => true, () => false));
    await admin.getByRole('button', { name: /^Fill in 3 from/ }).click();
    check('Suggestions fill in what is clear and leave the rest', (await admin.getByLabel('/Students/Grade 9 is').inputValue()) === '9' && (await admin.getByLabel('/Staff/Kitchen is').inputValue()) === '');
    await shot(admin, 'folders');
    await admin.getByRole('button', { name: 'See what would change' }).click();
    const summary = admin.getByTestId('google-summary');
    await summary.waitFor();
    check('It says what would happen first', /4 people will be added, 0 updated and 0 removed/.test(await summary.innerText()), await summary.innerText());
    await admin.getByText('Update every night').click();
    await shot(admin, 'check');
    await admin.getByRole('button', { name: 'Do it' }).click();
    check('…and then does it', await shows(admin, /4 people added/));
    await admin.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    check('The update is in the list', await shows(admin, /4 added, 0 changed, 0 left/));
    await shot(admin, 'connected');
  });

  const ana = await person({ width: 390, height: 844 });
  await step('a student signs in on a phone', async () => {
    await ana.goto(`${BASE}/app?school=${CODE}`);
    await ana.getByRole('button', { name: 'Sign in with Google' }).waitFor();
    await shot(ana, 'sign-in-phone');
    check('A server without demo schools does not show them', (await ana.getByText('Demo schools').count()) === 0);
    check('The button is in view without scrolling', (await ana.getByRole('button', { name: 'Sign in with Google' }).boundingBox()).y < 700);
    await withGoogle(ana, { sub: '21', email: 'ana@goo.example', hd: 'goo.example' });
    check('A student from Google gets in without a password', await ana.waitForURL(`${BASE}/app`).then(() => true, () => false));
    check('…as themselves', await ana.getByRole('heading', { name: /Ana/ }).first().waitFor().then(() => true, () => false));
    check('…with a clean address', !/code=|state=|problem=/.test(ana.url()), ana.url());
  });

  const other = await person();
  await step('people who should not get in', async () => {
    await withGoogle(other, { sub: '99', email: 'who@goo.example', hd: 'goo.example' });
    check('Somebody the school has not added is told so', await shows(other, /Nobody at this school has the email/));
    await shot(other, 'no-account');
    await withGoogle(other, { sub: '98', email: 'ana@gmail.example' });
    check('A personal account is refused in words', await shows(other, /That is a personal Google account/));
    check('Nobody is signed in', (await other.evaluate(async () => (await (await fetch('/api/session')).json()).signedIn)) === false);
  });

  await step('linking an account that has a password', async () => {
    await withGoogle(other, { sub: '1', email: BOSS.email, hd: 'goo.example' });
    check('It asks for the HallTempo password once', await shows(other, /One time only/));
    await shot(other, 'link');
    await other.getByLabel('Your HallTempo password').fill('wrong password 1');
    await other.getByRole('button', { name: /^Link Google/ }).click();
    check('A wrong password is refused', await other.getByRole('alert').first().waitFor().then(() => true, () => false));
    await other.getByLabel('Your HallTempo password').fill(PASSWORD);
    await other.getByRole('button', { name: /^Link Google/ }).click();
    await other.getByLabel('6-digit code').waitFor();
    check('The right one still needs the code from the phone', await other.evaluate(async () => (await (await fetch('/api/session')).json()).signedIn === false));
    await other.getByRole('button', { name: /Use a recovery code/i }).click();
    await other.getByLabel('Recovery code').fill(codes[0]);
    await other.getByRole('button', { name: 'Continue', exact: true }).last().click();
    check('…and then the accounts are linked and it signs in', await signedIn(other));
    await other.goto(`${BASE}/app#preferences`);
    await other.getByRole('button', { name: /^Your account/ }).click();
    check('Your account shows the link', await shows(other, 'Linked accounts'));
    await other.getByRole('button', { name: 'Unlink' }).click();
    await other.getByRole('dialog').getByLabel('Your own password').fill(PASSWORD);
    await other.getByRole('dialog').getByRole('button', { name: 'Unlink' }).click();
    check('…and can take it off', await shows(other, /is unlinked\./));
  });

  await step('disconnecting', async () => {
    await admin.getByRole('button', { name: 'Disconnect', exact: true }).first().click();
    check('It warns who could no longer get in', await shows(admin, /4 people have no password/));
    await admin.getByRole('dialog').getByLabel('Your own password').fill(PASSWORD);
    await admin.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    check('Disconnecting works', await shows(admin, 'Google is disconnected.'));
    check('Google was told to take the access back', g.revoked.length > 0);
    await ana.goto(`${BASE}/app?school=${CODE}`);
    await ana.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    check('People who came through Google are signed out, and the button is gone', (await ana.getByRole('button', { name: 'Sign in with Google' }).count()) === 0);
  });

  check('No errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  await g.close();
  finish();
})();
