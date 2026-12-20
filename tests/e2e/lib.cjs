// Tiny helpers shared by the browser checks. No test runner: each script prints
// PASS/FAIL lines and exits non-zero if anything failed.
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

module.exports = { suite, open, urlFor, enterDemo };
