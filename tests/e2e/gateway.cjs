// Everything together: a real RealPass server, the real gateway program (edge/),
// its setup page, and a stand-in camera with ONVIF and a live H.264 stream.
// Usage: REALPASS_EDGE_PYTHON=python node tests/e2e/gateway.cjs http://localhost:3000
const { execFileSync, spawn } = require('node:child_process');
const { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { suite } = require('./lib.cjs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const PYTHON = process.env.REALPASS_EDGE_PYTHON || 'python3';
const { check, finish } = suite('gateway');
const STAMP = Date.now() % 1000000;
const PAGE_PORT = Number(new URL(BASE).port) + 8;
const PAGE = `http://127.0.0.1:${PAGE_PORT}`;
const PAGE_PASSWORD = 'orchid tunnel 2027';
const CAMERA_PASSWORD = 's3cret-pass';
const data = mkdtempSync(join(tmpdir(), 'realpass-edge-'));
const env = { ...process.env, REALPASS_EDGE_ALLOW_LOOPBACK: '1', PYTHONUNBUFFERED: '1' };
const edge = (args, input) => execFileSync(PYTHON, ['-m', 'realpass_edge', '--data', data, ...args], { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

(async () => {
  let said = '';
  let gateway;
  const camera = spawn(PYTHON, ['edge/tests/stand_in.py'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  let wake;
  camera.stdout.on('data', (d) => { lines.push(...d.toString().trim().split('\n')); wake?.(); });
  const line = async () => { while (!lines.length) await new Promise((ok) => (wake = ok)); return JSON.parse(lines.shift()); };
  const viewers = async () => { camera.stdin.write('status\n'); return (await line()).viewers; };
  const until = async (f, ms = 25000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 250))) if (await f()) return true; return false; };

  const browser = await chromium.launch();
  const errors = [];
  const newPage = async () => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    page.setDefaultTimeout(15000);
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    return page;
  };
  // Every step needs the one before. After a crash the rest fails at once instead of waiting.
  let crashed = false;
  const step = async (name, fn, always = false) => {
    if (crashed && !always) return check(name, false, 'not reached');
    try { await fn(); } catch (e) { crashed = true; check(name, false, 'CRASH ' + e.message.split('\n').slice(0, 6).join(' / ')); }
  };
  const seen = (p, text, ms = 20000) => p.getByText(text).filter({ visible: true }).first().waitFor({ timeout: ms }).then(() => true, () => false);
  const go = async (p, v) => { await p.evaluate((x) => { location.hash = x; }, v); await p.waitForTimeout(400); };
  const area = (p, name, status, ms = 30000) => p.locator(`main li[data-status="${status}"]`, { hasText: name }).first().waitFor({ timeout: ms }).then(() => true, () => false);

  const r = await newPage();
  const g = await newPage();
  let code = '';
  const ports = await line();

  await step('getting ready', async () => {
    const out = execFileSync('npm', ['run', '-s', 'school:create', '--', '--name', 'Gateway Test High', '--code', `GW-${STAMP}`, '--timezone', 'America/Chicago', '--admin-email', `head${STAMP}@gateway.example`], { env: process.env, encoding: 'utf8' });
    await r.goto(BASE + out.match(/\/app\/invite#token=\S+/)[0], { waitUntil: 'networkidle' });
    await r.getByLabel('Your name', { exact: true }).fill('Pat Principal');
    await r.getByLabel('Password').first().fill('violet kettle 2027');
    await r.getByLabel('Password again', { exact: true }).fill('violet kettle 2027');
    await r.getByRole('button', { name: 'Create my account' }).click();
    await r.getByRole('button', { name: 'Sign out' }).waitFor();
    await go(r, 'cameras');
    await r.getByLabel('Name of the gateway').fill('Main gateway');
    await r.getByRole('button', { name: 'Make a sign-up code' }).click();
    code = (await r.locator('code', { hasText: 'rpe_' }).first().innerText()).trim();

    execFileSync(PYTHON, ['-c', `import sys; sys.path.insert(0, 'edge/tests'); import tiny_model, pathlib; tiny_model.make(pathlib.Path(${JSON.stringify(join(data, 'new'))}))`], { env });
    edge(['model', 'add', join(data, 'new/tiny-1.0.0.onnx'), join(data, 'new/tiny-1.0.0.json')]);
    const used = edge(['model', 'use', 'tiny', '1.0.0']);
    check('A model is tried before it is used, and an unmeasured one is named as such', /Trying tiny/.test(used) && /Nobody wrote down how accurate/.test(used), used);
    edge(['password'], `${PAGE_PASSWORD}\n${PAGE_PASSWORD}\n`);
    gateway = spawn(PYTHON, ['-m', 'realpass_edge', '--data', data, 'run', '--page-port', String(PAGE_PORT), '--every', '5'], { env });
    gateway.stdout.on('data', (d) => (said += d));
    gateway.stderr.on('data', (d) => (said += d));
    check('The gateway starts', await until(() => said.includes('is running')), said.slice(-600));
  });

  await step('the setup page', async () => {
    await g.goto(PAGE, { waitUntil: 'networkidle' });
    await g.getByLabel('Password').fill('not the password');
    await g.getByRole('button', { name: 'Sign in' }).click();
    check('A wrong password is refused', await seen(g, /isn't the password/));
    await g.getByLabel('Password').fill(PAGE_PASSWORD);
    await g.getByRole('button', { name: 'Sign in' }).click();
    check('It warns about bathrooms first', await seen(g, /Never add a camera that shows a bathroom/));
    await g.getByLabel('RealPass address').fill(BASE);
    await g.getByLabel('Sign-up code').fill(code);
    await g.getByRole('button', { name: 'Sign up', exact: true }).click();
    check('It signs up with the code', await seen(g, /Signed up as Main gateway/));
    await g.getByRole('button', { name: 'Add a camera' }).click();
    await g.getByLabel('Name', { exact: true }).fill('East hallway camera');
    await g.getByLabel('IP address').fill('127.0.0.1');
    await g.getByLabel('ONVIF port').fill(String(ports.onvif));
    await g.getByLabel('User name on the camera').fill('viewer');
    await g.getByLabel('Password on the camera').fill(CAMERA_PASSWORD);
    await g.getByRole('button', { name: 'Ask the camera' }).click();
    check('The camera says what it is', await seen(g, /Acme.*answered/));
    check('The small stream is offered first', /640 × 360/.test(await g.getByRole('combobox', { name: 'Stream' }).locator('option').first().innerText()) && (await g.getByLabel('Stream path').inputValue()) === '/stream2');
    await g.getByRole('button', { name: 'Check and save' }).click();
    check('It is saved after a picture arrived', await seen(g, /Saved. A picture arrived/, 25000));
    check('The password is not shown again', !(await g.content()).includes(CAMERA_PASSWORD) && !(await g.evaluate(() => fetch('/api/status').then((x) => x.text()))).includes(CAMERA_PASSWORD));
  });

  await step('drawing', async () => {
    await g.getByRole('button', { name: 'Draw areas and lines' }).click();
    const canvas = g.locator('canvas');
    await g.getByRole('button', { name: 'Take one picture' }).click();
    const drawn = () => canvas.evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let min = 255, max = 0; for (let i = 0; i < d.length; i += 4001 * 4) { min = Math.min(min, d[i]); max = Math.max(max, d[i]); } return max - min > 30; });
    check('One picture is shown for drawing', await until(drawn, 20000));
    const click = async (x, y) => { const b = await canvas.boundingBox(); await g.mouse.click(b.x + x * b.width, b.y + y * b.height); };
    await canvas.scrollIntoViewIfNeeded();
    await g.getByRole('button', { name: 'Draw an area' }).click();
    for (const [x, y] of [[0.01, 0.4], [0.99, 0.4], [0.99, 0.98], [0.01, 0.98]]) await click(x, y);
    await g.getByRole('button', { name: 'Finish the area' }).click();
    await g.getByLabel('Name of this area').fill('Hall floor');
    await g.getByRole('button', { name: 'Draw a line' }).click();
    await click(0.5, 0.98);
    await click(0.5, 0.5);
    await g.getByLabel('Name of this line').fill('Hall middle');
    if (process.env.E2E_SHOTS) await g.screenshot({ path: join(process.env.E2E_SHOTS, 'setup-draw.png'), fullPage: true });
    await g.getByRole('button', { name: 'Save', exact: true }).click();
    check('Area and line are saved', await seen(g, /Drawn: Hall floor, Hall middle/));
    check('Nobody watches the stream yet', (await until(async () => (await viewers()) === 0, 8000)));
  });

  const box = r.getByRole('region', { name: 'Main gateway' });
  await step('switching on in RealPass', async () => {
    await box.getByRole('heading', { name: 'East hallway camera' }).waitFor({ timeout: 30000 });
    const t = await box.innerText();
    check('RealPass lists the camera, without its address', /Acme/.test(t) && !/127\.0\.0\.1|stream2|viewer/.test(t), t.slice(0, 300));
    await box.getByRole('button', { name: 'Confirm the view' }).click();
    await r.getByRole('button', { name: 'I looked. None of these is in view.' }).click();
    await seen(r, /Pat Principal looked/);
    await box.getByLabel('Blocked or moved camera').check();
    await box.getByLabel('People in an area').check();
    await box.getByLabel('Area shown by Hall floor').selectOption({ label: 'Second-floor hallway (Second floor)' });
    await r.getByRole('button', { name: 'Save and switch on' }).click();
    check('The gateway picks it up by itself', await seen(r, /Version 1 · in use on the gateway/, 40000));
    check('Now the stream is read, once', await until(async () => (await viewers()) === 1));
    await r.getByRole('region', { name: 'Main gateway' }).getByRole('button', { name: 'What it sent' }).click();
    check('Real numbers from the live picture arrive in test mode', await seen(r, /About [1-4] (person|people) there \(medium reliability\)/, 30000), (await r.getByRole('dialog').innerText()).slice(0, 400));
    await r.keyboard.press('Escape');
    await go(r, 'secure');
    check('Test mode changes no area', await area(r, 'Second-floor hallway', 'unknown', 6000));
    await go(r, 'cameras');
    await box.getByRole('button', { name: 'Go live' }).click();
    await r.getByRole('alertdialog').getByRole('button', { name: 'Go live' }).click();
    await seen(r, 'Main gateway is live.');
    await go(r, 'secure');
    check('Live: the hallway is occupied', await area(r, 'Second-floor hallway', 'occupied', 60000));
  });

  await step('the picture stops', async () => {
    camera.stdin.write('pause\n');
    check('No picture means "camera unavailable", never empty', await area(r, 'Second-floor hallway', 'unavailable', 45000));
    camera.stdin.write('go\n');
    check('It comes back by itself', await area(r, 'Second-floor hallway', 'occupied', 60000));
  });

  await step('comparing with an own count', async () => {
    await g.reload({ waitUntil: 'networkidle' });
    if (process.env.E2E_SHOTS) await g.screenshot({ path: join(process.env.E2E_SHOTS, 'setup-home.png'), fullPage: true });
    await g.getByRole('button', { name: 'Compare with your own count' }).click();
    await g.getByRole('button', { name: 'Start' }).click();
    await g.getByLabel('People you see there right now').fill('2');
    await g.getByRole('button', { name: 'Compare and finish' }).click();
    check('The difference is told', await seen(g, /You: 2\. Difference: \d/));
  });

  await step('taking the camera back', async () => {
    await go(r, 'cameras');
    await box.getByRole('button', { name: 'Take back and stop' }).click();
    check('The gateway stops looking', await until(async () => (await viewers()) === 0, 30000));
    await go(r, 'secure');
    check('The hallway is not called empty', !(await area(r, 'Second-floor hallway', 'verified-empty', 1500)));
  });

  await step('ending', async () => {
    gateway.kill('SIGTERM');
    check('It ends when asked', (await Promise.race([new Promise((ok) => gateway.on('close', ok)), new Promise((ok) => setTimeout(() => ok('late'), 20000))])) === 0);
    const files = readdirSync(data, { recursive: true }).map((f) => join(data, f)).filter((f) => statSync(f).isFile());
    const pictures = files.filter((f) => !f.endsWith('.onnx') && readFileSync(f).includes(Buffer.from([0xff, 0xd8, 0xff])));
    check('No picture is on the disk', files.length > 3 && pictures.length === 0, pictures.join());
    const open = files.filter((f) => !f.includes('/new/') && readFileSync(f).includes(CAMERA_PASSWORD));
    check('The camera\'s password is in no file and no log line', open.length === 0 && !said.includes(CAMERA_PASSWORD) && !said.includes('127.0.0.1:' + ports.rtsp), open.join());
    check('The gateway had no trouble', !/ERROR|Traceback/.test(said), said.split('\n').filter((l) => /ERROR|Traceback|Error/.test(l)).slice(0, 5).join(' | '));
  }, true);

  check('No console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  if (gateway && gateway.exitCode === null) gateway.kill('SIGKILL');
  camera.stdin.write('quit\n');
  await browser.close();
  rmSync(data, { recursive: true, force: true });
  finish();
})();
