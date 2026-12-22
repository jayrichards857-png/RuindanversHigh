// End-to-end check of the multi-school platform against a running RealPass
// server: the school picker, all three demo codes, isolation between schools,
// persistence across browsers, Hallway Intelligence, a real school's
// invitation and sign-in, every admin page, and the phone layout.
// Usage: node tests/e2e/schools.cjs http://localhost:3000
// Needs the server's DATABASE_URL in the environment to create the real test school.
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('schools');
const STAMP = Date.now() % 1000000;
const ADMIN_EMAIL = `principal${STAMP}@lakeside.example`;
const SCHOOLS = [
  { code: 'RPS-DEMO-1042', name: 'Ridgeline High School' },
  { code: 'RPS-DEMO-2085', name: 'Cedar Valley High School' },
  { code: 'RPS-DEMO-3016', name: 'Harbor Point Academy' },
];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (viewport = { width: 1440, height: 900 }) => {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    return page;
  };
  const body = (p) => p.locator('body').innerText();
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 4).join(' / ')); }
  };
  const openSchool = async (p, name, role) => {
    await p.getByRole('button', { name: `Open ${name} as ${role}` }).click();
    await p.getByRole('button', { name: /Switch school|Sign out/ }).waitFor();
    await p.waitForTimeout(600);
  };
  const switchSchool = async (p) => {
    await p.getByRole('button', { name: 'Switch school' }).click();
    await p.getByRole('alertdialog').getByRole('button', { name: 'Choose a school' }).click();
    await p.getByRole('heading', { name: 'Choose your school' }).waitFor();
  };
  const go = async (p, v) => { await p.evaluate((x) => { location.hash = x; }, v); await p.waitForTimeout(500); };
  const api = (p, path, payload) => p.evaluate(async ([path, payload]) => {
    const r = await fetch(path, payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-realpass': '1' }, body: JSON.stringify(payload) });
    return { status: r.status, data: await r.json().catch(() => null) };
  }, [path, payload]);

  const a = await newPage();
  await a.goto(BASE + '/app', { waitUntil: 'networkidle' });

  await step('school picker', async () => {
    check('Picker heading', (await a.getByRole('heading', { name: 'Choose your school' }).count()) === 1);
    const text = await body(a);
    for (const s of SCHOOLS) check(`Picker lists ${s.name} (${s.code})`, text.includes(s.name) && text.includes(s.code));
    check('Demo schools labeled fictional', text.includes('Fictional data'));
    check('Says codes are not passwords', text.includes('not passwords'));
  });

  await step('each demo code opens its own school', async () => {
    const greetings = [];
    for (const s of SCHOOLS) {
      await openSchool(a, s.name, 'student');
      // Start each school from its seed so the run is repeatable.
      await api(a, '/api/commands', { type: 'reset-demo' });
      await a.reload({ waitUntil: 'networkidle' });
      await a.getByRole('button', { name: 'Switch school' }).waitFor();
      const text = await body(a);
      check(`${s.code}: top bar shows ${s.name}`, text.includes(s.name) && text.includes(s.code));
      check(`${s.code}: labeled as a demo school`, /Demo school/i.test(text));
      const others = SCHOOLS.filter((o) => o !== s);
      check(`${s.code}: no other school's name on screen`, !others.some((o) => text.includes(o.name)));
      greetings.push((text.match(/Good (?:morning|afternoon|evening), ([^.]+)\./) || [])[1] || '');
      await switchSchool(a);
    }
    check('Each school has a different student', new Set(greetings).size === 3 && !greetings.includes(''), greetings.join(' / '));
  });

  await step('school code entry', async () => {
    await a.getByRole('textbox', { name: 'School code' }).fill('rps-demo-3016');
    await a.getByRole('button', { name: 'Continue' }).click();
    await a.getByText('is a demo school').waitFor();
    check('Code entry finds Harbor Point Academy', (await body(a)).includes('Harbor Point Academy is a demo school'));
    await a.getByRole('textbox', { name: 'School code' }).fill('NOPE-0000');
    await a.getByRole('button', { name: 'Continue' }).click();
    await a.locator('p[role=alert]').waitFor();
    check('Unknown code shows a clear message', /No school uses that code/.test(await a.locator('p[role=alert]').innerText()));
  });

  await step('records never cross schools', async () => {
    await openSchool(a, 'Ridgeline High School', 'student');
    await go(a, 'request-pass');
    await a.getByRole('radio', { name: /Library/ }).click();
    await a.getByRole('radio', { name: /Study|Research|Print/ }).first().click();
    await a.getByRole('button', { name: 'Send request' }).click();
    await a.waitForTimeout(800);
    check('Ridgeline student has a pending library request', /Waiting for/.test(await body(a)));
    const ridgeline = await api(a, '/api/state');
    const myPass = ridgeline.data.snapshot.state.passes.find((p) => p.status === 'pending' && p.studentId !== 'anonymous');
    await switchSchool(a);
    await openSchool(a, 'Cedar Valley High School', 'admin');
    const cedar = await api(a, '/api/state');
    const ids = new Set(cedar.data.snapshot.state.passes.map((p) => p.id));
    check('Cedar Valley admin cannot see the Ridgeline pass', myPass && !ids.has(myPass.id), myPass && myPass.id);
    const names = cedar.data.snapshot.directory.students.map((s) => `${s.firstName} ${s.lastName}`);
    check('Cedar Valley directory has no Ridgeline students', !names.includes('Jordan Rivera'));
    check('Cedar Valley screens never mention Ridgeline', !(await body(a)).includes('Ridgeline'));
    await go(a, 'active-passes');
    check('Ridgeline student absent from Cedar Valley passes', !(await body(a)).includes('Jordan Rivera'));
  });

  await step('changes persist across browsers (server-side)', async () => {
    await switchSchool(a);
    await openSchool(a, 'Ridgeline High School', 'admin');
    await go(a, 'chat');
    const marker = `Cross-device check ${Date.now() % 100000}`;
    await a.getByLabel('Message all staff').fill(marker);
    await a.getByLabel('Message all staff').press('Enter');
    await a.waitForTimeout(1200);
    const b = await newPage();
    await b.goto(BASE + '/app', { waitUntil: 'networkidle' });
    await openSchool(b, 'Ridgeline High School', 'teacher');
    await go(b, 'chat');
    check('A second browser sees the same Ridgeline chat message', (await body(b)).includes(marker));
    await switchSchool(b);
    await openSchool(b, 'Harbor Point Academy', 'teacher');
    await go(b, 'chat');
    check('Harbor Point chat does not have it', !(await body(b)).includes(marker));
    await b.context().close();
  });

  await step('Hallway Intelligence', async () => {
    await go(a, 'bathroom-intelligence');
    check('Bathrooms page has doorway sensors, not cameras', (await a.getByRole('heading', { name: 'Doorway sensors' }).count()) === 1 && !/entrance camera/i.test(await body(a)));
    await a.getByRole('button', { name: 'Open hallway cameras' }).click();
    await a.waitForTimeout(600);
    check('Bathrooms page links to the hallway and stairwell cameras', (await a.locator('section[aria-labelledby="watch-h"] article').count()) === 12);
    const text = await body(a);
    check('Page opens under Bathrooms and Locations', (await a.getByRole('heading', { name: 'Hallway Intelligence' }).count()) === 1);
    check('Simulated banner', text.includes('SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION.'));
    check('Pattern is not a rule violation', text.includes('An unusual pattern is not a rule violation'));
    check('Monitoring status shown', /Monitoring\s*(Running|Paused)/.test(text));
    check('Anonymous crossings count', text.includes('anonymous count'));
    check('Traffic levels table', (await a.locator('section[aria-labelledby="traffic-h"] tbody tr').count()) === 7);
    check('Three simulated doorway sensors', (await a.locator('section[aria-labelledby="feeds-h"] article').count()) === 3);
    check('Never-monitored areas listed', text.includes('Never monitored: bathroom interiors'));
    check('Privacy rules listed', text.includes('No facial recognition') && text.includes('Video is never kept'));
    const card = a.locator('section[aria-labelledby="review-h"] article').first();
    if (await card.count()) {
      const ct = await card.innerText();
      check('Review card says pattern, not a violation', ct.includes('Pattern, not a violation'));
      if (await card.getByRole('button', { name: 'Ask staff to check' }).count()) {
        await card.getByRole('button', { name: 'Ask staff to check' }).click();
        await a.waitForTimeout(800);
        check('Ask staff to check marks it', (await body(a)).includes('Staff asked to check'));
      }
    } else check('Review queue empty state', text.includes('Nothing needs review'));
    // Hallway and stairwell cameras with watch areas.
    const watch = a.locator('section[aria-labelledby="watch-h"]');
    check('Twelve hallway and stairwell cameras, grouped by floor', (await watch.locator('article').count()) === 12 && (await watch.getByRole('group').count()) === 3);
    const wt = await watch.innerText();
    check('Watch areas include under-stairwell spaces', wt.includes('Under the east stairwell') && wt.includes('Under the west stairwell') && wt.includes('Back hallway by the gym'));
    check('Camera wall says it is drawn, not video', wt.includes('Drawn by RealPass, not video') && (await watch.locator('svg[aria-label*="not video"]').count()) === 12);
    check('Staying-during-class tile', /Staying during class\s*[1-6]/.test(text));
    check('Stairwell group flagged for a walk-by', wt.includes('Flagged for a staff walk-by. A pattern, not a violation.'));
    await watch.getByRole('radio', { name: 'Second floor' }).click();
    check('Floor filter shows that floor only', (await watch.locator('article').count()) === 4 && !(await watch.innerText()).includes('Under the east stairwell'));
    await watch.getByRole('radio', { name: 'All floors' }).click();
    const lingerCard = a.locator('section[aria-labelledby="review-h"] article', { hasText: 'People staying in an area during class' });
    check('Lingering alert in the review queue', (await lingerCard.count()) === 1);
    const lt = await lingerCard.innerText();
    check('Lingering alert names the place, not a person', lt.includes('under the east stairwell') && lt.includes('not evidence that anyone is skipping'));
    await lingerCard.getByRole('button', { name: 'Check a pass code' }).click();
    check('Check a pass code opens from the lingering alert', (await a.getByRole('dialog').count()) === 1);
    await a.keyboard.press('Escape');
    await a.waitForTimeout(300);
    await watch.getByLabel('Flag after').selectOption('15');
    await a.waitForTimeout(3500);
    check('Longer limit clears the flag', !(await watch.innerText()).includes('Flagged for a staff walk-by') && (await lingerCard.count()) === 0);
    await watch.getByLabel('Flag after').selectOption('5');
    await a.waitForTimeout(800);
    await a.getByRole('button', { name: 'Pause simulated sensors' }).click();
    await a.waitForTimeout(800);
    check('Pause simulated sensors', /Monitoring\s*Paused/.test(await body(a)));
    await a.getByRole('button', { name: 'Resume simulated sensors' }).click();
    await a.waitForTimeout(800);
    check('Resume simulated sensors', /Monitoring\s*Running/.test(await body(a)));
    await a.getByRole('button', { name: 'Reset demo' }).click();
    check('Reset asks for confirmation', (await a.getByRole('alertdialog').count()) === 1);
    await a.getByRole('alertdialog').getByRole('button', { name: 'Keep current data' }).click();
  });

  await step('every admin page opens', async () => {
    const views = ['dashboard', 'announcements', 'chat', 'active-passes', 'alerts', 'bathroom-intelligence', 'hallways', 'cameras', 'secure', 'building', 'preferences', 'people', 'advanced', 'analytics', 'policies', 'audit-log'];
    const broken = [];
    for (const v of views) {
      await go(a, v);
      const ok = (await a.locator('main h1').count()) > 0 && !(await body(a)).includes("couldn’t load");
      if (!ok || (await a.evaluate(() => location.hash)) !== '#' + v) broken.push(v);
    }
    check(`All ${views.length} admin pages render`, broken.length === 0, broken.join(', '));
    await go(a, 'people');
    check('People page in a demo school explains fixed accounts', (await body(a)).includes('four fixed fictional accounts'));
  });

  let invite = '';
  await step('real school: create from the command line', async () => {
    const code = `E2E-${STAMP}`;
    const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Lakeside Pilot High', '--code', code, '--timezone', 'America/Chicago', '--admin-email', ADMIN_EMAIL], { env: process.env, encoding: 'utf8' });
    invite = (out.match(/\/app\/invite#token=\S+/) || [])[0] || '';
    check('CLI prints a one-time admin invitation link', Boolean(invite));
    globalThis.realCode = code;
  });

  await step('real school: accept invitation, admin screens, sign out, sign in', async () => {
    if (!invite) return;
    const r = await newPage();
    await r.goto(BASE + invite, { waitUntil: 'networkidle' });
    await r.getByRole('heading', { name: 'Join Lakeside Pilot High' }).waitFor();
    await r.getByLabel('Your name', { exact: true }).fill('Pat Principal');
    await r.getByLabel('Password').first().fill('short');
    await r.getByLabel('Password again', { exact: true }).fill('short');
    await r.getByRole('button', { name: 'Create my account' }).click();
    await r.locator('p[role=alert]').waitFor();
    check('Weak password refused', /at least 10 characters/.test(await r.locator('p[role=alert]').innerText()));
    await r.getByLabel('Password').first().fill('violet kettle 2027');
    await r.getByLabel('Password again', { exact: true }).fill('violet kettle 2027');
    await r.getByRole('button', { name: 'Create my account' }).click();
    await r.getByRole('button', { name: 'Sign out' }).waitFor();
    const text = await body(r);
    check('Signed in to the real school', text.includes('Lakeside Pilot High') && text.includes('signed in as Pat Principal'));
    check('No demo label, role switcher or demo menu', !/Demo school/i.test(text.split('\n').slice(0, 3).join(' ')) && (await r.getByRole('radiogroup', { name: 'Demo role' }).count()) === 0 && (await r.getByRole('button', { name: /Demo menu/ }).count()) === 0);
    check('No simulated records in a new school', (await api(r, '/api/state')).data.snapshot.state.passes.length === 0);
    await go(r, 'hallways');
    const hw = await body(r);
    check('Hallway Intelligence: honest "no sensor connected"', hw.includes('No sensor connected') && !hw.includes('SIMULATED CAMERA ANALYTICS'));
    check('No simulated camera feeds in a real school', (await r.locator('section[aria-labelledby="feeds-h"]').count()) === 0);
    await go(r, 'bathroom-intelligence');
    check('Bathrooms page has no simulated banner', !(await body(r)).includes('SIMULATED CAMERA ANALYTICS'));
    await go(r, 'preferences');
    check('No demo settings section in a real school', (await r.getByRole('button', { name: /^Demo and pause/ }).count()) === 0);
    await go(r, 'people');
    await r.getByLabel('Full name', { exact: true }).fill('Jamie Cole');
    await r.getByLabel('Email', { exact: true }).fill(`jamie${STAMP}@lakeside.example`);
    await r.getByLabel('Subject', { exact: true }).fill('Chemistry');
    await r.getByLabel('Room', { exact: true }).fill('201');
    await r.getByRole('button', { name: 'Create invitation link' }).click();
    await r.getByText('Invitation link (shown once)').waitFor();
    check('Admin creates a teacher invitation link', (await body(r)).includes('/app/invite#token='));
    check('Pending invitation listed', await r.getByText(`jamie${STAMP}@lakeside.example`).first().waitFor().then(() => true, () => false));
    await r.getByRole('button', { name: 'Sign out' }).click();
    await r.getByRole('alertdialog').getByRole('button', { name: 'Sign out' }).click();
    await r.getByRole('heading', { name: 'Choose your school' }).waitFor();
    check('Signing out returns to the picker', (await api(r, '/api/state')).status === 401);
    await r.getByRole('textbox', { name: 'School code' }).fill(globalThis.realCode);
    await r.getByRole('button', { name: 'Continue' }).click();
    await r.getByLabel('Email', { exact: true }).fill(ADMIN_EMAIL);
    await r.getByLabel('Password').fill('wrong password 1');
    await r.getByRole('button', { name: 'Sign in' }).click();
    await r.locator('p[role=alert]').waitFor();
    check('Wrong password refused with a generic message', /incorrect/.test(await r.locator('p[role=alert]').innerText()));
    await r.getByLabel('Password').fill('violet kettle 2027');
    await r.getByRole('button', { name: 'Sign in' }).click();
    await r.getByRole('button', { name: 'Sign out' }).waitFor();
    check('Signs back in with email and password', (await body(r)).includes('Lakeside Pilot High'));
    check('Demo code cannot open the real school', (await api(r, '/api/demo/enter', { code: globalThis.realCode, role: 'admin' })).status === 403);
    await r.context().close();
  });

  await step('phone layout', async () => {
    const m = await newPage({ width: 390, height: 844 });
    await m.goto(BASE + '/app', { waitUntil: 'networkidle' });
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check('Picker fits a phone screen', !overflow);
    await openSchool(m, 'Cedar Valley High School', 'student');
    check('Phone: bottom navigation', (await m.locator('nav[aria-label="Main navigation"]:visible').count()) >= 1);
    check('Phone: no sideways scrolling', !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
    check('Phone: switch school reachable', await m.getByRole('button', { name: 'Switch school' }).isVisible());
    await m.context().close();
  });

  // The test deliberately triggers a few refusals (unknown code, weak or wrong password); the
  // browser logs those 4xx responses. Anything else counts as an error.
  const real = errors.filter((e) => !/Failed to load resource: the server responded with a status of 4\d\d/.test(e));
  check('No console errors', real.length === 0, real.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); finish(); process.exitCode = 1; });
