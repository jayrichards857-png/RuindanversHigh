// Accounts in a real browser: joining, changing and resetting passwords,
// two-step sign-in, devices, sign-in rules and helping someone who is locked out.
// Usage: node tests/e2e/accounts.cjs http://localhost:3000
// Needs the server's DATABASE_URL in the environment. The server must have
// REALPASS_SECRET_KEY, MAIL_FROM and SMTP_URL=smtp://127.0.0.1:PORT, with the
// same PORT in TEST_SMTP_PORT here: this test is the mail server.
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { appCode, suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('accounts');
const STAMP = Date.now() % 1000000;
const CODE = `ACC-${STAMP}`;
const at = `acc${STAMP}.example`;
const FIRST = 'purple tiger lamp 4';
const NEXT = 'silver otter bench 6';

(async () => {
  const { mailCatcher } = await import('../mail-catcher.mjs');
  const mail = await mailCatcher(Number(process.env.TEST_SMTP_PORT));
  const browser = await chromium.launch();
  const errors = [];
  const person = async (options = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
    return page;
  };
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 4).join(' / ')); }
  };
  const text = (page) => page.locator('body').innerText();
  const shows = (page, t) => page.getByText(t).first().waitFor().then(() => true, () => false);
  const shot = (page, name) => process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/accounts-${name}.png` });
  const inside = (page) => page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  const join = async (page, link, password = FIRST) => {
    await page.goto(link);
    await page.locator('input[autocomplete=new-password]').first().fill(password);
    await page.getByLabel('Password again').fill(password);
    await page.getByRole('button', { name: 'Create my account' }).click();
    await inside(page);
  };
  const signIn = async (page, who, password) => {
    await page.goto(`${BASE}/app?school=${CODE}`);
    await page.getByLabel('Email').fill(`${who}@${at}`);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  const settings = async (page, section) => {
    await page.goto(`${BASE}/app#preferences`);
    await inside(page);
    if (section) await page.getByRole('button', { name: section }).click();
  };
  const invite = async (admin, name, email, role) => {
    await admin.goto(`${BASE}/app#people`);
    await admin.getByLabel('Role').selectOption(role);
    await admin.getByLabel('Full name').fill(name);
    await admin.getByLabel('Email', { exact: true }).fill(email);
    if (role === 'teacher') {
      await admin.getByLabel('Subject', { exact: true }).fill('Biology');
      await admin.getByLabel('Room', { exact: true }).fill('Room 210');
    }
    if (role === 'student') await admin.getByLabel('Homeroom teacher').selectOption({ index: 1 });
    await admin.getByRole('button', { name: 'Create invitation link' }).click();
    await admin.getByText(`Emailed to ${email}`).waitFor();
    return admin.locator('code').first().innerText();
  };

  const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Account Test High', '--code', CODE, '--timezone', 'America/Chicago', '--admin-email', `admin@${at}`, '--admin-name', 'Avery Admin'], { encoding: 'utf8' });
  const token = /token=([\w-]+)/.exec(out)[1];
  const admin = await person();
  let codes;

  await step('joining', async () => {
    await admin.goto(`${BASE}/app/invite#token=${token}`);
    await admin.locator('input[autocomplete=new-password]').first().fill('Password123');
    await admin.getByLabel('Password again').fill('Password123');
    await admin.getByRole('button', { name: 'Create my account' }).click();
    check('An easy password is refused with a reason', await shows(admin, 'too easy to guess'));
    await admin.reload();
    await join(admin, `${BASE}/app/invite#token=${token}`);
    check('The first administrator joins with their own password', true);
  });

  await step('two-step sign-in', async () => {
    check('A new school asks its administrator for two-step sign-in before anything else', await shows(admin, 'One more step to keep your school safe'));
    check('…and nothing opens without it', (await admin.evaluate(async () => (await fetch('/api/members')).status)) === 403);
    await shot(admin, 'two-step-first');
    await admin.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
    await admin.getByLabel('Your own password').fill(FIRST);
    await admin.getByRole('button', { name: 'Continue' }).click();
    const qr = admin.getByAltText('QR code for your authenticator app');
    await qr.waitFor();
    check('The QR code is drawn', await qr.evaluate((i) => i.decode().then(() => i.naturalWidth > 0)));
    const secret = await admin.locator('code').first().innerText();
    await admin.getByLabel('6-digit code').fill('000000');
    await admin.getByRole('button', { name: 'Turn on', exact: true }).click();
    check('A wrong code is refused', await shows(admin, "That code isn't right"));
    await admin.getByLabel('6-digit code').fill(appCode(secret));
    await admin.getByRole('button', { name: 'Turn on', exact: true }).click();
    const list = admin.getByRole('list', { name: 'Recovery codes' });
    await list.waitFor();
    codes = (await list.innerText()).split('\n').filter(Boolean);
    check('Ten recovery codes are shown once', codes.length === 10);
    await admin.getByRole('button', { name: 'I saved them' }).click();
    check('Then the school opens', await shows(admin, 'Set up your school'));
    await settings(admin, 'Your account');
    check('It says it is on', await shows(admin, 'You have 10 recovery codes left'));

    const other = await person();
    await signIn(other, 'admin', FIRST);
    await other.getByLabel('6-digit code').fill('123456');
    await other.getByRole('button', { name: 'Continue', exact: true }).last().click();
    check('The password is not enough, and a wrong code is refused', await shows(other, "That code isn't right"));
    await other.getByRole('button', { name: /Use a recovery code/i }).click();
    await other.getByLabel('Recovery code').fill(codes[3]);
    await other.getByRole('button', { name: 'Continue', exact: true }).last().click();
    await inside(other);
    check('A recovery code gets in', true);
    await signIn(other, 'admin', FIRST).catch(() => {});
    await other.context().close();
  });

  await step('changing the password', async () => {
    const phone = await person({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1' });
    await signIn(phone, 'admin', FIRST);
    await phone.getByRole('button', { name: /Use a recovery code/i }).click();
    await phone.getByLabel('Recovery code').fill(codes[4]);
    await phone.getByRole('button', { name: 'Continue', exact: true }).last().click();
    await inside(phone);
    await admin.reload();
    await settings(admin, 'Your account');
    check('Both devices are listed', (await shows(admin, 'Safari on iPhone')) && (await shows(admin, 'This device')));
    await admin.getByRole('button', { name: 'Change password' }).click();
    const fill = async (now, next, again = next) => {
      await admin.getByLabel('Current password').fill(now);
      await admin.locator('input[autocomplete=new-password]').first().fill(next);
      await admin.getByLabel('New password again').fill(again);
      await admin.getByRole('button', { name: 'Save new password' }).click();
    };
    await fill('not my password 1', NEXT);
    check('A wrong current password is refused', await shows(admin, "That password isn't right"));
    await fill(FIRST, NEXT, 'something else 9');
    check('A typo in the new password is caught', await shows(admin, "don't match"));
    await fill(FIRST, NEXT);
    check('The password is changed', await shows(admin, 'signed out on every other device'));
    check('The other device is signed out', await shows(phone, 'You were signed out. Please sign in again.'));
    check('…and can sign in again right there', await phone.getByLabel('Password').waitFor().then(() => true, () => false));
    await phone.context().close();
    check('The owner gets an email about it', /password was changed/.test((await mail.to(`admin@${at}`)) ?? ''));
  });

  const teacher = await person();
  await step('requiring it for staff', async () => {
    await join(teacher, await invite(admin, 'Tessa Teacher', `tessa@${at}`, 'teacher'));
    check('Invitations are emailed', /You.*invited|invited you/.test((await mail.to(`tessa@${at}`)) ?? ''));
    await settings(admin, 'Sign-in rules');
    await admin.getByLabel('Who must use two-step sign-in').selectOption('staff');
    await admin.getByLabel('Sign out administrators after').selectOption('30');
    await admin.getByRole('button', { name: 'Save changes' }).click();
    const box = admin.locator('[role=alertdialog], [role=dialog]');
    await box.waitFor();
    check('The confirmation says what changes', /Required for all staff/.test(await box.innerText()) && /30 minutes/.test(await box.innerText()));
    await box.getByRole('button', { name: 'Admin team decision' }).click();
    await box.getByRole('button', { name: 'Save change' }).click();
    check('Rules are saved', await shows(admin, 'Sign-in rules saved'));
    check('A teacher already signed in must set it up before going on', await shows(teacher, 'One more step to keep your school safe'));
    await teacher.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
    await teacher.getByLabel('Your own password').fill(FIRST);
    await teacher.getByRole('button', { name: 'Continue' }).click();
    const s = await teacher.locator('code').first().innerText();
    await teacher.getByLabel('6-digit code').fill(appCode(s));
    await teacher.getByRole('button', { name: 'Turn on', exact: true }).click();
    await teacher.getByRole('button', { name: 'I saved them' }).click();
    await inside(teacher);
    check('…and then the teacher screens open', await shows(teacher, 'Tessa'));
  });

  await step('helping someone who is locked out', async () => {
    await admin.goto(`${BASE}/app#people`);
    await admin.getByRole('button', { name: 'Help Tessa Teacher sign in' }).click();
    await admin.getByRole('button', { name: 'Turn off two-step' }).click();
    await admin.getByLabel('Your own password').fill(NEXT);
    await admin.getByRole('button', { name: 'Turn off', exact: true }).click();
    check('An administrator turns off two-step for a lost phone', await shows(admin, 'Two-step sign-in is off for Tessa Teacher'));
    check('The teacher is signed out', await shows(teacher, 'You were signed out'));
    await admin.getByRole('button', { name: 'Make reset link' }).click();
    await admin.getByLabel('Your own password').fill('wrong password 1');
    await admin.getByRole('button', { name: 'Make the link' }).click();
    check('Making a link needs the administrator\'s own password', await shows(admin, "That password isn't right"));
    await admin.getByLabel('Your own password').fill(NEXT);
    await admin.getByRole('button', { name: 'Make the link' }).click();
    const link = await admin.getByRole('dialog').locator('code').innerText();
    await teacher.goto(link);
    check('The link says whose it is', await shows(teacher, `Tessa Teacher (tessa@${at}) at Account Test High`));
    await teacher.locator('input[autocomplete=new-password]').first().fill('green window clock 3');
    await teacher.getByLabel('New password again').fill('green window clock 3');
    await teacher.getByRole('button', { name: 'Save new password' }).click();
    await teacher.getByRole('link', { name: 'Go to sign in' }).click();
    check('…and leads to signing in at the right school', await shows(teacher, 'Sign in to Account Test High'));
    await teacher.goto('about:blank');
    await teacher.goto(link);
    check('The link works only once', await shows(teacher, 'expired or was already used'));
  });

  await step('forgot password by email', async () => {
    mail.mails.length = 0;
    await teacher.goto(`${BASE}/app?school=${CODE}`);
    await teacher.getByRole('button', { name: 'Forgot your password?' }).click();
    await teacher.getByLabel('Your school email').fill(`tessa@${at}`);
    await teacher.getByRole('button', { name: 'Email me a link' }).click();
    check('It says to check the email, without confirming the account exists', await shows(teacher, 'If tessa@'));
    const m = (await mail.to(`tessa@${at}`)) ?? '';
    const link = /(https?:\S+\/app\/reset#token=[\w-]+)/.exec(m)?.[1];
    check('The email has the link', Boolean(link));
    await teacher.goto(BASE + new URL(link).pathname + new URL(link).hash);
    check('The link opens', await shows(teacher, 'Choose a new password'));
  });

  await step('a family asks for the records', async () => {
    const student = await person();
    await admin.reload(); // closes the sign-in help from before
    await inside(admin);
    await join(student, await invite(admin, 'Sam Student', `sam@${at}`, 'student'));
    await student.context().close();
    await admin.reload();
    await inside(admin);
    await admin.getByRole('button', { name: /^Search/ }).first().click();
    const search = admin.getByRole('dialog', { name: 'Search' });
    await search.getByRole('combobox').fill('Sam Stu');
    await search.getByRole('option', { name: /Sam Student/ }).click();
    await admin.getByRole('button', { name: 'Download records' }).click();
    await admin.getByLabel('Your own password').fill(NEXT);
    const [file] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: 'Download', exact: true }).click()]);
    const data = JSON.parse(require('node:fs').readFileSync(await file.path(), 'utf8'));
    check('The download holds that student', data.student.firstName === 'Sam' && data.account.email === `sam@${at}`, file.suggestedFilename());
    await admin.getByRole('button', { name: 'Erase student' }).click();
    const erase = admin.getByRole('button', { name: 'Erase for good' });
    check('Erasing waits for the exact name', await erase.isDisabled());
    await admin.getByLabel('Type Sam Student to confirm').fill('Sam Student');
    await admin.getByLabel('Your own password').fill(NEXT);
    await erase.click();
    check('The student is erased', await shows(admin, 'Sam Student and 0 passes were erased'));
    await admin.goto(`${BASE}/app#people`);
    await admin.getByText('Tessa Teacher').first().waitFor();
    check('…and gone from the list of people', await admin.locator('main').getByText('Sam Student').waitFor({ state: 'detached' }).then(() => true, () => false));
  });

  await step('leaving the computer', async () => {
    const away = await person();
    await away.clock.install();
    await signIn(away, 'tessa', 'green window clock 3');
    await away.getByText('One more step').waitFor();
    await away.context().close();
    await admin.goto(`${BASE}/app#dashboard`);
    await inside(admin);
    await admin.clock.install();
    await admin.goto(`${BASE}/app#alerts`);
    await admin.reload();
    await inside(admin);
    await admin.clock.runFor(27 * 60_000);
    check('No warning while there is time left', !(await text(admin)).includes('Still there?'));
    await admin.clock.runFor(90_000);
    check('A warning shows before signing out', (await text(admin)).includes('Still there?'));
    await admin.getByRole('button', { name: 'Stay signed in' }).click();
    await admin.clock.runFor(2000);
    check('One click keeps it open', !(await text(admin)).includes('Still there?'));
  });

  await step('the record', async () => {
    const p = await person();
    await signIn(p, 'admin', NEXT);
    await p.getByLabel('6-digit code').waitFor();
    await p.getByRole('button', { name: /Use a recovery code/i }).click();
    await p.getByLabel('Recovery code').fill(codes[5]);
    await p.getByRole('button', { name: 'Continue', exact: true }).last().click();
    await inside(p);
    await p.goto(`${BASE}/app#audit-log`);
    await p.getByRole('tab', { name: /People and sign-ins/ }).click();
    await p.getByText('Reset link made').first().waitFor();
    const t = await text(p);
    check('Everything is in the sign-in record', ['Password changed', 'Two-step turned on', 'Two-step turned off', 'Recovery code used', 'Password reset', 'Reset link made', 'Records exported', 'Records erased'].every((x) => t.includes(x)));
    await p.context().close();
  });

  await step('phone', async () => {
    const p = await person({ viewport: { width: 360, height: 740 } });
    await p.goto(`${BASE}/app?school=${CODE}`);
    await p.getByRole('button', { name: 'Forgot your password?' }).waitFor();
    check('Signing in fits a phone', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await p.context().close();
  });

  check('No errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  await mail.close();
  finish();
})();
