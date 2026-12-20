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

module.exports = { suite, open, urlFor };
