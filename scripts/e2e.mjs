/**
 * End-to-end smoke test: drives the built app in headless Chrome.
 *
 *   npm run build && npm start          (in one terminal)
 *   CHROME_PATH=/path/to/chrome node scripts/e2e.mjs [http://localhost:3000]
 *
 * Screenshots are written to ./e2e-screenshots.
 */
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:3000';
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const out = 'e2e-screenshots';
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning')
    problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const clickText = async (selector, text) => {
  await page.waitForFunction(
    (s, t) => [...document.querySelectorAll(s)].some((e) => e.textContent?.trim().startsWith(t)),
    { timeout: 15000 },
    selector,
    text,
  );
  await page.evaluate(
    (s, t) =>
      [...document.querySelectorAll(s)].find((e) => e.textContent?.trim().startsWith(t)).click(),
    selector,
    text,
  );
};
const ledsOnCount = () => page.evaluate(() => document.querySelectorAll('.board .led.on').length);

try {
  await step('home page renders', async () => {
    await page.goto(base, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.hero h1');
    await shot('01-home');
  });

  await step('tutorial: load solution and run it in the simulator', async () => {
    await page.goto(`${base}/tutorials/blink`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.blocklySvg');
    await clickText('button', 'Show solution');
    await clickText('.modal button', 'Show solution');
    await page.waitForFunction(() => document.querySelectorAll('.blocklyDraggable').length > 3);
    await page.click('.flag-button');
    let sawOn = false;
    for (let i = 0; i < 20 && !sawOn; i++) {
      await new Promise((r) => setTimeout(r, 100));
      sawOn = (await ledsOnCount()) > 0;
    }
    if (!sawOn) throw new Error('LED never turned on');
    await shot('02-tutorial-running');
    await clickText('button', 'Check my work');
    await page.waitForSelector('.note-success');
  });

  await step('Code tab shows the generated Verilog', async () => {
    await clickText('.tabs button', 'Code');
    await page.waitForSelector('.code');
    const text = await page.$eval('.code', (e) => e.textContent);
    if (!text.includes('module fabric_core')) throw new Error('no Verilog');
    await page.evaluate(() => {
      // select the "wait" block to highlight its lines
      const blocks = [...document.querySelectorAll('.blocklyDraggable')];
      const wait = blocks.find((b) => b.textContent?.includes('wait'));
      wait?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 0 }),
      );
    });
    await shot('03-verilog');
  });

  const username = `e2e${Date.now() % 100000}`;
  await step('sign up', async () => {
    await page.goto(`${base}/signup`, { waitUntil: 'networkidle0' });
    await page.type('input[autocomplete="username"]', username);
    await page.type('input[autocomplete="new-password"]', 'e2e password 123');
    await clickText('button', 'Create account');
    await page.waitForFunction(() => location.pathname === '/mystuff');
    await shot('04-mystuff-empty');
  });

  await step('new project autosaves to the account', async () => {
    await page.goto(`${base}/editor`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.blocklySvg');
    // Load the counter tutorial solution through the file loader API: simulate by pasting via the File menu is
    // awkward in headless mode, so use the tutorial's solution through the page's own module instead.
    await page.evaluate(async () => {
      const title = document.querySelector('.title-input');
      title.focus();
    });
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.type('My first circuit');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => location.pathname.endsWith('/edit'), { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelector('.save-status')?.textContent === 'All changes saved',
      { timeout: 15000 },
    );
    await shot('05-editor-saved');
  });

  await step('edits from another tab are detected, not overwritten', async () => {
    // Another tab saves a new title (revision goes up) behind this editor's back.
    await page.evaluate(async () => {
      const id = location.pathname.split('/')[2];
      await fetch(`/api/projects/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Renamed elsewhere' }),
      });
    });
    await page.focus('.title-input');
    await page.keyboard.type('!');
    await page.waitForFunction(
      () => document.querySelector('.modal')?.textContent?.includes('another tab'),
      { timeout: 15000 },
    );
    await clickText('.modal button', 'Load the other version');
    await page.waitForFunction(
      () => document.querySelector('.title-input')?.value === 'Renamed elsewhere',
    );
    // Put our title back and make sure it saves normally.
    await page.click('.title-input', { clickCount: 3 });
    await page.keyboard.type('My first circuit');
    await page.keyboard.press('Tab');
    await page.waitForFunction(
      () => document.querySelector('.save-status')?.textContent === 'All changes saved',
      { timeout: 15000 },
    );
  });

  await step('build a real bitstream for the iCEBreaker', async () => {
    await clickText('.tabs button', 'Build');
    await clickText('button', 'Build for');
    await page.waitForSelector('.note-success', { timeout: 120000 });
    const meter = await page.$eval('.meter-head', (e) => e.textContent);
    console.log(`(${meter.replace(/\s+/g, ' ')})`);
    await shot('06-build');
  });

  await step('share it and find it in Explore', async () => {
    await clickText('.editor-bar button', 'Share');
    await clickText('.modal button', 'OK');
    await page.goto(`${base}/explore`, { waitUntil: 'networkidle0' });
    await page.waitForFunction(
      (t) => document.body.textContent.includes(t),
      {},
      'My first circuit',
    );
    await shot('07-explore');
  });

  await step('teacher creates a class', async () => {
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }));
    await page.goto(`${base}/signup`, { waitUntil: 'networkidle0' });
    await clickText('.role-picker button', "I'm a teacher");
    await page.type('input[autocomplete="username"]', `t${username}`);
    await page.type('input[autocomplete="new-password"]', 'e2e password 123');
    await clickText('button', 'Create account');
    await page.waitForFunction(() => location.pathname === '/classes');
    await page.type('input[placeholder^="Class name"]', 'Period 3');
    await clickText('button', 'Create');
    await page.waitForSelector('.join-code');
    await shot('08-classes');
  });

  await step('teacher creates student accounts and resets a password', async () => {
    await clickText('a', 'Period 3');
    await clickText('button', 'Create student accounts');
    await page.type('.create-students textarea', 'Ada Lovelace\nAlan Turing');
    await clickText('.create-students button', 'Create accounts');
    await page.waitForSelector('.logins-table');
    const rows = await page.$$eval('.logins-table tbody tr', (r) => r.length);
    if (rows !== 2) throw new Error(`expected 2 accounts, got ${rows}`);
    await shot('09-student-accounts');
    await clickText('.create-students button', 'Done');
    await clickText('button', 'Reset password');
    await clickText('.modal button', 'Reset password');
    await page.waitForFunction(() =>
      /New password for @/.test(document.querySelector('.modal')?.textContent ?? ''),
    );
    await clickText('.modal button', 'OK');
  });

  await step('no console errors', async () => {
    // The 409 is the expected answer to the stale save in the conflict test.
    const serious = problems.filter((p) => !p.includes('DevTools') && !p.includes('status of 409'));
    if (serious.length) throw new Error(serious.join('\n'));
  });
  console.log(`\nAll good. Screenshots in ./${out}`);
} catch (error) {
  console.log('FAILED');
  await shot('failure').catch(() => {});
  console.error(error);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
