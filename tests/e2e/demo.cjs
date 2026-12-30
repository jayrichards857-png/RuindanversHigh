// End-to-end check of the interactive demo: every role, shared state, automatic
// bathroom approval, bathroom controls, alerts, navigation, pause, persistence and reset.
// Usage: node tests/e2e/demo.cjs http://localhost:3000 [--static]
const { suite, open, urlFor, enterDemo } = require('./lib.cjs');
const BASE = process.argv[2] || 'http://localhost:3000';
const STATIC = process.argv.includes('--static');
const { check, finish } = suite('demo');

(async () => {
  const { browser, page, errors } = await open(BASE, '');
  const DEMO = urlFor(BASE, '/demo', STATIC);
  const wait = (ms) => page.waitForTimeout(ms);
  const has = async (t) => (await page.getByText(t, { exact: false }).count()) > 0;
  const go = async (v) => { await page.evaluate((x) => { location.hash = x; }, v); await wait(500); };
  const role = async (r) => { await page.getByRole('radiogroup', { name: 'Demo role' }).getByRole('radio', { name: r }).click(); await wait(400); };
  const confirm = async (reason = 'Admin team decision') => {
    const d = page.getByRole('alertdialog');
    const box = d.locator('textarea, input[type=text]');
    if (await box.count()) await box.first().fill(reason);
    await d.getByRole('button', { name: /Save change|Save|Confirm|Yes|Resolve|Cancel request/ }).last().click();
    await wait(400);
  };
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 2).join(' / ')); await page.keyboard.press('Escape').catch(() => {}); }
  };
  const settingsBathrooms = async () => { await go('preferences'); await page.getByRole('button', { name: /^Bathrooms Automatic approval/ }).click(); await wait(300); };
  const sendStudentRequest = async (dest, reason) => {
    await role('Student');
    await go('request-pass');
    await page.getByRole('radio', { name: new RegExp(dest) }).click();
    await page.getByRole('radio', { name: reason }).first().click();
    await wait(300);
    const notice = (await page.locator('[role=status]').allInnerTexts()).join(' ');
    await page.getByRole('button', { name: 'Send request' }).click();
    await wait(600);
    return notice;
  };
  const cancelStudentRequest = async () => {
    await page.getByRole('button', { name: /Cancel request/ }).first().click();
    await wait(300);
    const d = page.getByRole('alertdialog');
    if (await d.count()) await d.getByRole('button', { name: /Cancel request|Yes/ }).last().click();
    await wait(400);
  };

  await page.goto(DEMO + '#dashboard', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await wait(800);
  // School picker → Ridgeline High School (RPS-DEMO-1042) as the student.
  await enterDemo(page, { reset: !STATIC });
  await wait(1200);

  await step('branding and demo bar', async () => {
    check('Title names HallTempo', /HallTempo/.test(await page.title()), await page.title());
    check('Demo school is labeled', await has('Demo school') && await has('RPS-DEMO-1042'));
    check('Demo is labeled as simulated', await has('simulated sensors'));
    check('Website link', (await page.getByRole('link', { name: 'Website' }).count()) === 1);
    check('Switch school button', (await page.getByRole('button', { name: 'Switch school' }).count()) === 1);
    await go('preferences');
    await page.getByRole('radiogroup', { name: 'Simulated teacher response' }).getByRole('radio', { name: 'Off' }).click();
  });

  await step('discrepancy alert (anonymous, reviewable)', async () => {
    await role('Administrator');
    await go('alerts');
    let seen = false;
    for (let i = 0; i < 12 && !seen; i++) { seen = await has('entrance crossings in 30 minutes'); if (!seen) { await wait(2500); await go('alerts'); } }
    check('"Unusual hallway traffic" (no matching passes) alert appears', seen && await has('Unusual hallway traffic'));
    if (seen) {
      const card = page.locator('article', { hasText: 'entrance crossings in 30 minutes' }).first();
      check('Alert says traffic does not match pass activity', (await card.innerText()).includes('Observed traffic does not match expected pass activity'));
      check('Discrepancy alert is anonymous', /no one identified|don't identify anyone|Nobody is identified/i.test(await card.innerText()));
      check('Discrepancy alert offers a pass code check', (await card.getByRole('button', { name: 'Check a pass code' }).count()) === 1);
      await card.getByRole('button', { name: /Why am I seeing this/ }).click();
      check('Why text says it is not evidence', /not evidence/.test(await card.innerText()));
    }
  });

  await step('library request: student → teacher → student', async () => {
    const notice = await sendStudentRequest('Library', /Study|Research|Print/);
    check('Library request needs the teacher (not auto)', !/Approved automatically/.test(notice));
    check('Student waits for Mr. Okafor', await has('Waiting for Mr. Okafor'));
    await cancelStudentRequest();
    check('Pending request can be cancelled', !(await has('Waiting for Mr. Okafor')));
    await sendStudentRequest('Library', /Study|Research|Print/);
    await role('Teacher');
    await go('dashboard');
    const tile = page.locator('section[aria-label="Requests waiting for you"] div.rounded-2xl', { hasText: 'Jordan Rivera' });
    await tile.getByRole('button', { name: 'Approve' }).click();
    await wait(500);
    check('Teacher approval puts Jordan on the board', (await page.getByRole('button', { name: /^Jordan Rivera, Library/ }).count()) > 0);
    await role('Student');
    await go('dashboard');
    check('Student sees the approved live pass (shared state)', await has('Approved · Live'));
    check('Pass shows a 4-digit pass code', /Pass code\s*\d{4}/.test(await page.locator('body').innerText()));
    await page.getByRole('button', { name: /back in class/ }).click();
    await wait(500);
    check('“I’m back” ends the pass', !(await has('Approved · Live')));
  });

  let code = '';
  await step('automatic bathroom approval', async () => {
    // Unreliable sensor (feed paused) → never assumed empty → teacher decides.
    await role('Administrator');
    await go('bathroom-intelligence');
    await page.getByRole('button', { name: 'Pause camera feed' }).click();
    await wait(2500);
    let notice = await sendStudentRequest("Third-floor boys' bathroom", 'Restroom break');
    check('Paused sensor: student told a teacher decides', /Goes to .* to decide/.test(notice), notice.slice(0, 120));
    check('Paused sensor: request waits for the teacher', await has('Waiting for Mr. Okafor'));
    check('Student sees why it went to the teacher', await has('Why it went to your teacher'));
    await role('Teacher');
    await go('dashboard');
    check('Teacher tile explains: sensor unsure', await has('Sensor unsure: your decision'));
    await role('Student');
    await go('dashboard');
    await cancelStudentRequest();

    // Fallback "pass limits only" → approved automatically.
    await role('Administrator');
    await settingsBathrooms();
    await page.getByRole('radiogroup', { name: 'When the sensor count is unsure' }).getByRole('radio', { name: 'Pass limits only' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await confirm();
    notice = await sendStudentRequest("Third-floor boys' bathroom", 'Restroom break');
    check('Pass-limits fallback: approved automatically', /Approved automatically/.test(notice), notice.slice(0, 120));
    await go('dashboard');
    check('Pass starts without a teacher', await has('Approved · Live') && await has('Approved automatically'));
    code = ((await page.locator('body').innerText()).match(/Pass code\s*(\d{4})/) || [])[1] || '';

    // Staff can check the code against pass records.
    await role('Administrator');
    await go('alerts');
    await page.getByRole('button', { name: 'Check a pass code' }).first().click();
    await page.getByRole('textbox', { name: 'Pass code' }).fill(code);
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await wait(300);
    check('Pass code check: valid pass found', await has('Valid pass'), code);
    await page.getByRole('textbox', { name: 'Pass code' }).fill(code === '1000' ? '1001' : '1000');
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await wait(300);
    check('Unknown code is not treated as misconduct', await has('not proof that a student did anything wrong') || await has('This pass has ended'));
    await page.keyboard.press('Escape');

    await role('Student');
    await go('dashboard');
    await page.getByRole('button', { name: /back in class/ }).click();
    await wait(400);

    // Automatic approval off → teacher decides.
    await role('Administrator');
    await settingsBathrooms();
    await page.getByRole('switch', { name: /Approve bathroom requests automatically/ }).click().catch(async () => page.getByText('Approve bathroom requests automatically').click());
    await page.getByRole('button', { name: 'Save changes' }).click();
    await confirm();
    notice = await sendStudentRequest("Third-floor boys' bathroom", 'Restroom break');
    check('Auto-approval off: goes to the teacher', /Goes to .* to decide/.test(notice) && /turned off/.test(notice), notice.slice(0, 120));
    await cancelStudentRequest();
    await role('Administrator');
    await go('audit-log');
    check('Settings changes appear in the change history', await has('Automatic bathroom approval'));
    await go('bathroom-intelligence');
    await page.getByRole('button', { name: 'Resume camera feed' }).click();
  });

  await step('bathroom quick controls', async () => {
    await go('bathroom-intelligence');
    await page.getByRole('button', { name: "Manage Third-floor girls' bathroom" }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('radio', { name: 'Closed', exact: true }).click();
    await dlg.getByLabel('Reason students will see').fill('Being cleaned');
    await dlg.getByLabel('Reason for the change').fill('Custodial request');
    await dlg.getByRole('button', { name: 'Increase People inside at most' }).click();
    await dlg.getByRole('button', { name: 'Save changes' }).click();
    await wait(500);
    check('Closing from Manage updates the table', (await page.locator('tr', { hasText: "Third-floor girls' bathroom" }).first().innerText()).includes('Closed'));
    await role('Student');
    await go('dashboard');
    for (const [group, word, n] of [["Boys' bathrooms", "boys'", 3], ["Girls' bathrooms", "girls'", 3], ['All-gender bathrooms', 'gender-neutral', 1]]) {
      const names = await page.getByRole('region', { name: group }).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      check('Student home: ' + group, names.length === n && names.every((x) => x.includes(word)), names.join(' | '));
    }
    check('Students see the bathroom as closed', (await page.getByRole('button', { name: /Third-floor girls' bathroom, closed/ }).count()) > 0);
    await role('Administrator');
    await go('bathroom-intelligence');
    await page.getByRole('button', { name: "Manage Third-floor girls' bathroom" }).first().click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Open', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Reason for the change').fill('Cleaning done');
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await wait(400);
    check('Reopen works', (await page.locator('tr', { hasText: "Third-floor girls' bathroom" }).first().innerText()).includes('Open'));
  });

  await step('students can tell the bathrooms apart', async () => {
    await role('Student');
    await go('dashboard');
    const words = {};
    for (const g of ["Boys' bathrooms", "Girls' bathrooms", 'All-gender bathrooms']) words[g] = await page.getByRole('region', { name: g }).getByRole('button').evaluateAll((els) => els.map((e) => [e.innerText.split('\n')[0], getComputedStyle(e).backgroundColor]));
    const tiles = Object.values(words);
    check('Every bathroom says who it is for', tiles.map((t) => [...new Set(t.map((x) => x[0]))].join()).join() === "Boys',Girls',All-gender" && tiles.map((t) => t.length).join() === '3,3,1', JSON.stringify(words));
    check('…and each group has its own color', new Set(tiles.map((t) => t.at(-1)[1])).size === 3 && tiles.every((t) => new Set(t.map((x) => x[1])).size <= 2));
  });

  await step('the example of the Clever page', async () => {
    const asked = [];
    const listen = (r) => /connections|clever\.com/.test(r.url()) && asked.push(r.url());
    page.on('request', listen);
    await role('Administrator');
    await go('preferences');
    await page.getByRole('button', { name: /^Clever/ }).click();
    check('A demo school shows the Clever page, clearly marked', await has('EXAMPLE — NOT CONNECTED TO CLEVER.'));
    await page.getByRole('button', { name: 'Connect Clever' }).click();
    check('It says what a real school would do here', await has('log in to Clever with your own account') && (await page.getByLabel('Your own password').count()) === 0);
    await page.getByRole('button', { name: 'Show what comes next' }).click();
    await page.getByRole('button', { name: 'See who would be brought in' }).click();
    await page.getByLabel('School in Clever').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'See what would change' }).click();
    const summary = page.getByTestId('clever-summary');
    await summary.waitFor();
    check('It shows who would be added', /12 people will be added/.test(await summary.innerText()));
    check('…and the window says that they are made up', (await page.getByRole('dialog').innerText()).includes('Example with made-up people'));
    await page.getByRole('button', { name: 'Do it' }).click();
    check('…and that this is what a real school would get', await page.getByText('In a real school: 12 people added').waitFor().then(() => true, () => false));
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    check('It names who connected it', /by Dr\. Elena Marsh, with/.test(await page.locator('main').innerText()));
    check('Its label says Example, not Connected', (await page.getByText('Example', { exact: true }).count()) === 1);
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    check('It can be disconnected again', await page.getByRole('button', { name: 'Connect Clever' }).waitFor().then(() => true, () => false));
    check('Nothing was sent to Clever or the server', asked.length === 0, asked.join());
    page.off('request', listen);
    await go('people');
    check('Nobody was added to the demo school', !(await has('Achterberg')));
    await go('bathroom-intelligence');
  });

  await step('bathrooms and cameras', async () => {
    check('Banner text exact', await has('SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION.'));
    for (const c of ['CAM-1E', 'CAM-2E', 'CAM-3E']) check(`Camera panel ${c}`, (await page.locator(`article[aria-label^="${c}"] svg[role="img"]`).count()) === 1);
    check('Interiors labeled NOT MONITORED', (await page.locator('svg text', { hasText: 'MONITORED' }).count()) >= 7);
    check('7 bathrooms in the table', (await page.locator('section[aria-labelledby="now-h"] tbody tr th[scope="row"]').count()) === 7);
    const order = await page.locator('section[aria-labelledby="now-h"] tbody th').evaluateAll((els) => els.map((e) => (e.scope === 'rowgroup' ? '# ' : '') + e.textContent));
    check('Bathrooms are separated by gender', order.filter((t) => t.startsWith('# ')).join() === "# Boys' bathrooms,# Girls' bathrooms,# All-gender bathrooms"
      && order.slice(1, 4).every((t) => /boys'/.test(t)) && order.slice(5, 8).every((t) => /girls'/.test(t)) && /gender-neutral/.test(order[9]), order.join(' | ').slice(0, 300));
    check('Sensor accuracy shown', (await page.getByText(/(High|Medium|Low) accuracy|Not enough data/).count()) >= 7);
    let seen = 0;
    for (let i = 0; i < 20 && !seen; i++) { seen = await page.locator('.cam-marker').count(); if (!seen) await wait(1000); }
    check('Anonymous crossing markers appear', seen > 0, String(seen));
    await page.locator('button:visible', { hasText: 'Correct occupancy' }).first().click();
    await page.getByRole('button', { name: 'Simulate walkthrough count' }).click();
    await page.getByRole('button', { name: 'Apply correction' }).click();
    await wait(400);
    check('Correct occupancy saved in the change history', await has('Saved in the change history'));
  });

  await step('teacher chat (shared)', async () => {
    await role('Teacher');
    await go('chat');
    const input = page.getByLabel('Message all staff');
    await input.fill('Testing the chat from Room 214');
    await input.press('Enter');
    await wait(700);
    check('Teacher can send', await has('Testing the chat from Room 214'));
    await role('Administrator');
    await go('chat');
    check('Admin sees the same chat', await has('Testing the chat from Room 214'));
  });

  await step('admin navigation groups', async () => {
    const nav = page.getByRole('navigation', { name: 'Main navigation' }).first();
    const expect = { Overview: 'dashboard', 'Passes and Alerts': 'active-passes', 'Bathrooms and Locations': 'bathroom-intelligence', 'School Settings': 'preferences', Advanced: 'advanced' };
    for (const [label, hash] of Object.entries(expect)) {
      await nav.getByRole('button', { name: label }).click();
      await wait(400);
      check(`Group: ${label}`, (await page.evaluate(() => location.hash)) === '#' + hash);
    }
    await go('alerts');
    const sub = page.getByRole('navigation', { name: 'Passes and Alerts pages' });
    check('Sub-pages for the current group', (await sub.getByRole('button').count()) === 2);
    await go('dashboard');
    check('Admin home metrics', await has('Students out of class') && await has('Busy bathrooms'));
  });

  await step('advanced hub deep links', async () => {
    await go('advanced');
    await page.getByRole('button', { name: /^Student exceptions/ }).click();
    await wait(400);
    check('Student exceptions opens in Policies', (await page.getByRole('tab', { name: /Student exceptions/, selected: true }).count()) === 1);
    await go('advanced');
    await page.getByRole('button', { name: /^Which rule applies/ }).click();
    await wait(400);
    check('Which rule applies? opens', (await page.getByRole('tab', { name: /Which rule applies/, selected: true }).count()) === 1);
    await go('advanced');
    await page.getByRole('button', { name: /^Preview changes/ }).click();
    await wait(400);
    check('Preview changes opens', (await page.getByRole('tab', { name: /Preview changes/, selected: true }).count()) === 1);
    await go('advanced');
    await page.getByRole('button', { name: /^Permissions/ }).click();
    await wait(400);
    check('Permissions opens in School settings', (await page.locator('button[aria-current="page"]', { hasText: 'Permissions' }).count()) === 1);
    await go('analytics');
    await wait(800);
    check('Reports page has 6 charts', (await page.getByRole('radio', { name: 'Chart view' }).count()) === 6);
  });

  await step('pause from the demo menu', async () => {
    await page.getByRole('button', { name: /Demo menu/ }).click();
    await page.getByRole('menuitem', { name: 'Pause simulation' }).click();
    await wait(300);
    check('Menu now offers Resume', (await page.getByRole('menuitem', { name: 'Resume simulation' }).count()) === 1);
    await page.getByRole('menuitem', { name: 'Resume simulation' }).click();
    await page.keyboard.press('Escape');
  });

  await step('persistence and reset', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    await wait(900);
    await go('chat');
    check('Chat persists across reload', await has('Testing the chat from Room 214'));
    await page.getByRole('button', { name: /Demo menu/ }).click();
    await page.getByRole('menuitem', { name: 'Reset demo data' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Reset demo school' }).click();
    await wait(900);
    await go('chat');
    check('Reset returns to seed data', !(await has('Testing the chat from Room 214')));
  });

  check('No console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); finish(); process.exitCode = 1; });
