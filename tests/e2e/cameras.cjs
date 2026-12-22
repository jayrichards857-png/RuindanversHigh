// Cameras and sensors, the building and the five area states, against a running
// RealPass server. A small stand-in plays the gateway:
// it signs up with its code and sends what a real one would. (The real gateway
// software is tested against a real server in edge/tests.)
// Usage: node tests/e2e/cameras.cjs http://localhost:3000
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { check, finish } = suite('cameras');
const STAMP = Date.now() % 1000000;
const iso = () => new Date().toISOString();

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
  const area = (p, name, status, ms = 12000) => p.locator(`main li[data-status="${status}"]`, { hasText: name }).first().waitFor({ timeout: ms }).then(() => true, () => false);

  const r = await newPage();
  await step('a new real school', async () => {
    const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Birchwood Test High', '--code', `CAM-${STAMP}`, '--timezone', 'America/Chicago', '--admin-email', `principal${STAMP}@birchwood.example`], { env: process.env, encoding: 'utf8' });
    await r.goto(BASE + out.match(/\/app\/invite#token=\S+/)[0], { waitUntil: 'networkidle' });
    await r.getByLabel('Your name', { exact: true }).fill('Pat Principal');
    await r.getByLabel('Password').first().fill('violet kettle 2027');
    await r.getByLabel('Password again', { exact: true }).fill('violet kettle 2027');
    await r.getByRole('button', { name: 'Create my account' }).click();
    await r.getByRole('button', { name: 'Sign out' }).waitFor();
  });

  let key = '';
  let cams = [];
  const send = async (path, payload) => {
    const res = await fetch(BASE + path, { method: payload ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: payload && JSON.stringify(payload) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const beat = (more = {}) => send('/api/edge/heartbeat', { schema_version: '1.0', sent_at: iso(), software: 'stand-in 1', queue: { depth: 0, oldest_s: 0 }, cameras: cams.map((c) => ({ camera_id: c.camera_id, status: 'online', fps: 10 })), ...more });
  let n = 0;
  const people = (occupancy, more = {}) => send('/api/edge/events', { schema_version: '1.0', sent_at: iso(), events: [{ event_id: `e2e-${STAMP}-${++n}`, zone_id: cams[0].zones[0].zone_id, event_type: 'area.occupancy', event_timestamp: iso(), event_data: { occupancy, reliability: 'high' }, processing: { location: 'edge-gateway' }, ...more }] });

  await step('connecting a gateway', async () => {
    await go(r, 'cameras');
    const text = await body(r);
    check('The page says what is never done', text.includes('No cameras at bathrooms') && text.includes('No video in RealPass') && text.includes('Nobody is recognized'));
    check('Safety events are marked as test only', text.includes('Unusual safety events') && text.includes('Nobody has measured yet how often it is wrong'));
    await r.getByLabel('Name of the gateway').fill('Main gateway');
    await r.getByRole('button', { name: 'Make a sign-up code' }).click();
    const code = (await r.locator('code', { hasText: 'rpe_' }).first().innerText()).trim();
    check('A one-time sign-up code is shown', /^rpe_/.test(code));
    const signed = await (await fetch(BASE + '/api/edge/enroll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).json();
    key = signed.key;
    const listed = await send('/api/edge/inventory', {
      schema_version: '1.0', sent_at: iso(), ability: { runtimes: ['cpu'], models: [{ name: 'people', version: '1', ready: true }] },
      cameras: [{ key: 'east', name: 'East hallway camera', source: 'onvif', details: { manufacturer: 'Acme', model: 'C1', width: 1920, height: 1080, codec: 'h264', analytics: ['line crossing'] }, zones: [{ key: 'floor', name: 'Hall floor', shape: 'area', points: [[0, 0.4], [1, 0.4], [1, 1], [0, 1]] }, { key: 'line', name: 'Library door', shape: 'line', points: [[0.2, 0.5], [0.4, 0.5]] }] }],
    });
    cams = listed.data.cameras;
    await beat();
    const box = r.getByRole('region', { name: 'Main gateway' });
    await box.getByRole('heading', { name: 'East hallway camera' }).waitFor();
    const t = await box.innerText();
    check('The gateway starts in test mode and works', t.includes('Test mode') && t.includes('Working'));
    check('The camera is listed with what is known about it', t.includes('Acme C1') && t.includes('1920 × 1080') && t.includes("RealPass doesn't switch that on"), t.slice(0, 400));
    check('Nothing is switched on by itself', t.includes('Nothing is switched on yet') && (await box.locator('input:checked').count()) === 0);
    check('No use can be chosen before the view is confirmed', (await box.getByLabel('Blocked or moved camera').isDisabled()));
  });

  await step('choosing uses', async () => {
    const box = r.getByRole('region', { name: 'Main gateway' });
    await box.getByRole('button', { name: 'Confirm the view' }).click();
    check('The question names bathrooms, entrances and changing areas', /bathroom, a bathroom entrance or a changing area/.test(await r.getByRole('alertdialog').innerText()));
    await r.getByRole('button', { name: 'I looked. None of these is in view.' }).click();
    check('Who confirmed it is shown', await seen(r, /Pat Principal looked/));
    await box.getByLabel('Blocked or moved camera').check();
    await box.getByLabel('People in an area').check();
    check('A use without an area is refused with a reason', await seen(r, /choose which area of the building it shows/) && (await r.getByRole('button', { name: 'Save and switch on' }).isDisabled()));
    await box.getByLabel('Area shown by Hall floor').selectOption({ label: 'Second-floor hallway (Second floor)' });
    await r.getByRole('button', { name: 'Save and switch on' }).click();
    check('Saved as version 1', await seen(r, /Version 1 · not yet picked up/));
    const config = (await send('/api/edge/config')).data;
    check('The gateway gets exactly that', config.config_version === 1 && config.cameras[0].modules.join() === 'obstruction' && config.cameras[0].zones.length === 1 && config.cameras[0].zones[0].modules.join() === 'area-occupancy', JSON.stringify(config).slice(0, 300));
    await beat({ config_version: 1 });
    check('The screen says that it is in use', await seen(r, /Version 1 · in use on the gateway/));
  });

  await step('test mode', async () => {
    await people(4);
    const box = r.getByRole('region', { name: 'Main gateway' });
    await box.getByRole('button', { name: 'What it sent' }).click();
    check('A test message can be read', await seen(r, /About 4 people there \(high reliability\)/));
    await r.keyboard.press('Escape');
    await go(r, 'secure');
    check('A test message changes no area', await area(r, 'Second-floor hallway', 'unknown'));
    await go(r, 'cameras');
    await r.getByRole('region', { name: 'Main gateway' }).getByRole('button', { name: 'Go live' }).click();
    await r.getByRole('alertdialog').getByRole('button', { name: 'Go live' }).click();
    check('It can go live', await seen(r, 'Main gateway is live.'));
  });

  await step('area states', async () => {
    await go(r, 'secure');
    await beat({ config_version: 1 });
    await people(3);
    check('People noticed: occupied', await area(r, 'Second-floor hallway', 'occupied'));
    check('It says how many', await seen(r, 'About 3 people noticed.'));
    const row = r.locator('main li[data-area]', { hasText: 'Second-floor hallway' });
    check('Nobody can call it empty while someone is noticed', await row.getByRole('button', { name: /I looked/ }).isDisabled());
    const third = r.locator('main li[data-area]', { hasText: 'Third-floor hallway' });
    await third.getByRole('button', { name: /I looked/ }).click();
    check('A check asks if you looked yourself', /look yourself/.test(await r.getByRole('alertdialog').innerText()));
    await r.getByRole('button', { name: 'Yes, I looked. Nobody is there.' }).click();
    check('Verified empty, with a name and an end', await area(r, 'Third-floor hallway', 'verified-empty') && /Pat Principal looked/.test(await third.innerText()) && /Counts for (10|9) more minutes/.test(await third.innerText()), (await third.innerText()).replace(/\s+/g, ' '));
    check('It says that nothing watches it', (await third.innerText()).includes('Nothing watches it'));
    await third.getByRole('button', { name: /Someone is in/ }).click();
    check('Someone there ends it at once', await area(r, 'Third-floor hallway', 'occupied'));
    const main = await r.locator('main').innerText();
    check('Never says "all clear"', !/all clear|\bcleared\b|is safe(?! to)|\bsecured\b/i.test(main.replace(/that a place, or the school, is safe|doesn't mean the place is safe/g, '')), main.slice(0, 200));
    await people(2);
    await r.waitForTimeout(2600);
    await beat({ config_version: 1, cameras: [{ camera_id: cams[0].camera_id, status: 'offline' }] });
    check('A camera that stops is "unavailable", not empty', await area(r, 'Second-floor hallway', 'unavailable'));
  });

  await step('building', async () => {
    await go(r, 'building');
    await r.getByRole('tab', { name: 'Building layout' }).click();
    const start = await r.locator('main').innerText();
    check('A new school has three floors and seven bathrooms', ['First floor', 'Second floor', 'Third floor'].every((f) => start.includes(f)) && (await r.locator('main button[aria-label^="Remove "][aria-label*="bathroom"]').count()) === 7);
    await r.getByRole('button', { name: 'Add a floor' }).click();
    await r.getByRole('dialog').getByLabel('Name').fill('Basement');
    await r.getByRole('dialog').getByLabel('Level').fill('-1');
    await r.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await r.getByRole('button', { name: 'Edit Basement' }).waitFor();
    const card = r.locator('main section > div > section, main section article, main section > div > div', { has: r.getByRole('button', { name: 'Edit Basement' }) }).last();
    await card.getByRole('button', { name: 'Add an area' }).click();
    await r.getByRole('dialog').getByLabel('Name').fill('Boys locker room');
    await r.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    check('A locker room can\'t be a shared area', await seen(r, /can't be areas, because areas can get a camera/));
    await r.getByRole('dialog').getByLabel('Name').fill('Basement hallway');
    await r.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    check('An area can be added', await r.getByRole('button', { name: 'Remove Basement hallway' }).waitFor().then(() => true, () => false));
    await card.getByRole('button', { name: 'Add a bathroom' }).click();
    await r.getByRole('dialog').getByLabel('Name').fill('Basement all-gender bathroom');
    await r.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    check('A bathroom can be added', await r.getByRole('button', { name: 'Remove Basement all-gender bathroom' }).waitFor().then(() => true, () => false));
    await go(r, 'bathroom-intelligence');
    check('The new bathroom is on the Bathrooms page', await seen(r, 'Basement all-gender bathroom'));
    await go(r, 'secure');
    check('The new floor is on the Secure Mode page', (await r.getByRole('region', { name: 'Basement' }).count()) === 1);
    await go(r, 'audit-log');
    check('It is in the change history', await seen(r, 'Building layout changed'));
  });

  await step('going back to an earlier version', async () => {
    await go(r, 'cameras');
    const box = r.getByRole('region', { name: 'Main gateway' });
    await box.getByLabel('Camera health').check();
    await r.getByLabel('What did you change? (optional)').fill('Health as well');
    await r.getByRole('button', { name: 'Save and switch on' }).click();
    await seen(r, /Version 2/);
    await box.getByRole('button', { name: 'Earlier versions' }).click();
    check('Versions list who and why', /Health as well/.test(await r.getByRole('dialog').innerText()));
    await r.getByRole('dialog').getByRole('button', { name: 'Go back to this' }).click();
    await r.getByRole('alertdialog').getByRole('button', { name: 'Go back', exact: true }).click();
    check('Going back makes a new version', await seen(r, /Version 3/) && (await send('/api/edge/config')).data.cameras[0].modules.join() === 'obstruction');
    await box.getByRole('button', { name: 'Take back and stop' }).click();
    check('Taking back the view stops the camera', await seen(r, /Before it can be used/) && (await send('/api/edge/config')).data.cameras.length === 0);
  });

  await step('nothing about a camera\'s address reaches a browser', async () => {
    const all = await r.evaluate(async () => (await Promise.all(['/api/cameras', '/api/devices', '/api/state'].map((u) => fetch(u).then((x) => x.text())))).join('\n'));
    check('No stream address, user name or password', !/rtsp|password"|\b10\.0\.|:554/i.test(all.replace(/"hasPassword"/g, '')));
  });

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  check('No console errors', real.length === 0, real.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); finish(); process.exitCode = 1; });
