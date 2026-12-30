// Website checks: every page loads, links and CTAs resolve, screenshots load,
// pricing is correct and labeled, the demo-request form is honest, mobile menu
// works, and nothing overflows horizontally.
// Usage: node tests/e2e/site.cjs http://localhost:3000 [--static]
const { chromium } = require('playwright');
const { suite, urlFor } = require('./lib.cjs');
const BASE = process.argv[2] || 'http://localhost:3000';
const STATIC = process.argv.includes('--static');
const { check, finish } = suite('site');
const PAGES = ['/', '/platform', '/how-it-works', '/pricing', '/request-demo'];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()} ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  const text = () => page.locator('body').innerText();

  const seen = new Set();
  for (const path of PAGES) {
    const res = await page.goto(urlFor(BASE, path, STATIC), { waitUntil: 'networkidle' });
    check(`${path} loads`, res && res.ok(), String(res && res.status()));
    check(`${path} has one h1`, (await page.locator('h1').count()) === 1);
    check(`${path} has a title`, /HallTempo/.test(await page.title()));
    check(`${path} header has Request a demo`, (await page.locator('header').getByRole('link', { name: 'Request a demo' }).count()) >= 1);
    check(`${path} never shows the old name`, !/RealPass|PassSmart/i.test(await page.content().then((h) => h.replace(/realpass-[a-z-]+/g, ''))));
    const imgs = await page.locator('main img').evaluateAll((els) => els.map((e) => { e.loading = 'eager'; return e.src; }));
    await page.waitForTimeout(300);
    for (const src of imgs) {
      if (seen.has(src)) continue;
      seen.add(src);
      const r = await page.request.get(src);
      check(`image ${src.split('/').pop()} loads`, r.ok());
    }
    const hrefs = await page.locator('a[href]').evaluateAll((els) => els.map((a) => a.href));
    for (const h of hrefs) {
      const url = h.split('#')[0];
      if (seen.has(url) || !url.startsWith(new URL(BASE).origin)) continue;
      seen.add(url);
      const r = await page.request.get(url);
      check(`link ${url.replace(new URL(BASE).origin, '')} resolves`, r.ok(), String(r.status()));
    }
  }

  await page.goto(urlFor(BASE, '/', STATIC), { waitUntil: 'networkidle' });
  check('Home: primary CTA', (await page.locator('main').getByRole('link', { name: 'Request a demo' }).count()) >= 1);
  check('Home: secondary CTA', (await page.locator('main').getByRole('link', { name: /Explore the interactive demo/ }).count()) >= 1);
  const home = await text();
  for (const s of ['Administrators', 'Teachers', 'Students', 'never assumes the bathroom is empty', 'No facial recognition', 'Common questions', '$250', '$500', '$1,000'])
    check(`Home mentions: ${s}`, home.includes(s));

  // Demo videos: they start in view, really play, and can be stopped.
  const videos = page.locator('#videos video');
  check('Home: two demo videos', (await videos.count()) === 2);
  check('Videos wait until they are in view', await videos.evaluateAll((els) => els.every((v) => v.paused && v.played.length === 0 && v.muted && v.controls)));
  await page.locator('main').getByRole('link', { name: 'Watch the demo' }).click();
  await page.waitForTimeout(2500);
  check('Watch the demo: both videos start in view', await videos.evaluateAll((els) => els.every((v) => !v.paused && v.currentTime > 0.3)));
  await videos.nth(0).evaluate((v) => v.pause());
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(700);
  check('Out of view they stop', await videos.evaluateAll((els) => els.every((v) => v.paused)));
  await page.evaluate(() => document.getElementById('videos').scrollIntoView());
  await page.waitForTimeout(1500);
  check('A video someone paused stays paused, the other goes on', (await videos.evaluateAll((els) => els.map((v) => v.paused).join())) === 'true,false');
  const calm = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  await calm.goto(urlFor(BASE, '/', STATIC) + '#videos', { waitUntil: 'networkidle' });
  await calm.waitForTimeout(1200);
  check('With reduced motion they stay still', await calm.locator('#videos video').evaluateAll((els) => els.every((v) => v.paused && v.played.length === 0)));
  await calm.close();
  for (let i = 0; i < await videos.count(); i++) {
    const v = await videos.nth(i).evaluate(async (el) => {
      const file = el.src.split('/').pop();
      const still = await fetch(el.poster).then((r) => r.ok);
      try { await el.play(); } catch (e) { return { file, still, error: String(e) }; }
      for (let t = 0; t < 40 && el.currentTime < 0.5; t++) await new Promise((r) => setTimeout(r, 100));
      const out = { file, still, at: el.currentTime, size: `${el.videoWidth}x${el.videoHeight}` };
      el.pause();
      return out;
    });
    check(`video ${v.file} plays`, v.at >= 0.5 && v.still && v.size === '1280x720', JSON.stringify(v));
  }
  check('Videos say what they are', /Recorded footage, not a live camera and not a school/.test(home) && /still in development/.test(home) && /CAVIAR project, CC BY-SA/.test(home));

  await page.goto(urlFor(BASE, '/platform', STATIC), { waitUntil: 'networkidle' });
  const plat = await text();
  for (const s of ['Digital passes', 'Automatic bathroom approval', 'Occupancy and congestion', 'Staff dashboards', 'Overdue and follow-up alerts', 'Hallway monitoring', 'Reporting and admin controls'])
    check(`Platform covers: ${s}`, plat.includes(s));

  await page.goto(urlFor(BASE, '/how-it-works', STATIC), { waitUntil: 'networkidle' });
  check('How it works has 5 steps', (await page.getByText(/^Step \d of 5$/).count()) === 5);

  await page.goto(urlFor(BASE, '/pricing', STATIC), { waitUntil: 'networkidle' });
  const pr = await text();
  check('Pricing labeled proposed launch pricing', /proposed launch pricing/i.test(pr));
  for (const [plan, price, size] of [['Starter', '$250', '500'], ['School', '$500', '1,000'], ['Campus', '$1,000', '2,500']]) {
    const card = page.locator('main ul > li', { hasText: plan }).filter({ hasText: price }).first();
    check(`${plan} card: ${price}, up to ${size} students`, (await card.count()) === 1 && (await card.innerText()).includes(`Up to ${size} students`));
  }
  check('Contact sales for larger deployments', pr.includes('More than 2,500 students') && (await page.getByRole('link', { name: /Contact sales/ }).count()) === 1);
  check('Hardware listed separately', pr.includes('Hardware, installation and third-party costs'));
  check('Comparison table present', (await page.locator('table').count()) === 1);
  check('No invented testimonials or stats', !/testimonial|trusted by|\d+% of schools|customers love/i.test(pr + home + plat));

  // Demo-request form: validation and honest result.
  await page.goto(urlFor(BASE, '/request-demo', STATIC), { waitUntil: 'networkidle' });
  check('Request-demo page shows the phone number as a call link', (await page.locator('main a[href="tel:+16039312434"]').filter({ hasText: '603-931-2434' }).count()) === 1);
  check('Footer shows the demo phone number', (await page.locator('footer a[href="tel:+16039312434"]').count()) === 1);
  await page.getByRole('button', { name: 'Request a demo' }).last().click();
  check('Empty form shows errors', (await page.locator('[aria-invalid="true"]').count()) === 4);
  await page.getByLabel('School or district name').fill('Test High School');
  await page.getByLabel('Work email').fill('not-an-email');
  await page.getByLabel('Your role').selectOption({ index: 1 });
  await page.getByLabel('Approximate enrollment').selectOption({ index: 2 });
  await page.getByRole('button', { name: 'Request a demo' }).last().click();
  check('Invalid email rejected', (await page.locator('#email[aria-invalid="true"]').count()) === 1);
  await page.getByLabel('Work email').fill('principal@example.org');
  await page.getByRole('button', { name: 'Request a demo' }).last().click();
  await page.waitForTimeout(400);
  const after = await text();
  check('Without a backend the form says it was not sent', /not sent|not delivered/i.test(after) && !/Request sent/.test(after));
  check('Unsent request offers the phone number', /call 603-931-2434/i.test(after));
  check('Request kept locally', (await page.evaluate(() => JSON.parse(localStorage.getItem('realpass-demo-requests') || '[]').length)) === 1);

  // Widths and mobile menu.
  for (const w of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const path of PAGES) {
      await page.goto(urlFor(BASE, path, STATIC), { waitUntil: 'networkidle' });
      const ov = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (ov > 1) check(`No overflow at ${w}px on ${path}`, false, `${ov}px`);
    }
  }
  check('No horizontal overflow at 320–1440px', true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(urlFor(BASE, '/', STATIC), { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.locator('#site-menu');
  check('Mobile menu opens', await menu.isVisible());
  await menu.getByRole('link', { name: 'Pricing' }).click();
  await page.waitForLoadState('networkidle');
  check('Mobile menu navigates', /pricing/.test(page.url()));

  check('No console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  await browser.close();
  finish();
})().catch((e) => { console.error('CRASH', e); process.exitCode = 1; });
