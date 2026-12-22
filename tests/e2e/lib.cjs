// Tiny helpers shared by the browser checks. No test runner: each script prints
// PASS/FAIL lines and exits non-zero if anything failed.
const { createHmac } = require('node:crypto');
const { chromium } = require('playwright');

function suite(name) {
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  — ' + extra : ''}`);
  const finish = () => {
    console.log(results.join('\n'));
    const fails = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(`\n${name}: ${results.length - fails}/${results.length} passed`);
    process.exitCode = fails ? 1 : 0;
  };
  return { results, check, finish };
}

async function open(base, path, viewport = { width: 1440, height: 900 }, extra = {}) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...extra });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  await page.goto(base.replace(/\/$/, '') + path, { waitUntil: 'networkidle' });
  return { browser, ctx, page, errors };
}

/** Normalizes a base URL plus a site path for both `next start` and the static export. */
function urlFor(base, path, staticExport) {
  const b = base.replace(/\/$/, '');
  if (!staticExport) return `${b}${path}`;
  return `${b}/${path === '/' ? 'index' : path.slice(1)}.html`;
}

/**
 * Opens a demo school from the school picker. With a server (not the static
 * preview) it also resets that demo school, so each run starts from the seed.
 */
async function enterDemo(page, { school = 'Ridgeline High School', role = 'student', reset = true } = {}) {
  await page.getByRole('button', { name: `Open ${school} as ${role}` }).click();
  await page.getByRole('button', { name: 'Switch school' }).waitFor();
  if (reset) {
    await page.evaluate(() => fetch('/api/commands', { method: 'POST', headers: { 'content-type': 'application/json', 'x-realpass': '1' }, body: JSON.stringify({ type: 'reset-demo' }) }));
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Switch school' }).waitFor();
  }
  await page.waitForTimeout(600);
}

/** The 6 digits an authenticator app would show. */
function appCode(secret, ahead = 0) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/\s/g, '')].map((c) => A.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const t = Buffer.alloc(8);
  t.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + ahead));
  const h = createHmac('sha1', key).update(t).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** What a new school asks of its administrator before anything else. Returns the key and the recovery codes. */
async function setUpTwoStep(page, password) {
  await page.getByRole('heading', { name: 'One more step to keep your school safe' }).waitFor();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await page.getByLabel('Your own password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByAltText('QR code for your authenticator app').waitFor();
  const secret = await page.locator('code').first().innerText();
  await page.getByLabel('6-digit code').fill(appCode(secret));
  await page.getByRole('button', { name: 'Turn on', exact: true }).click();
  const list = page.getByRole('list', { name: 'Recovery codes' });
  await list.waitFor();
  const codes = (await list.innerText()).split('\n').filter(Boolean);
  await page.getByRole('button', { name: 'I saved them' }).click();
  await list.waitFor({ state: 'hidden' });
  return { secret, codes };
}

module.exports = { suite, open, urlFor, enterDemo, appCode, setUpTwoStep };
