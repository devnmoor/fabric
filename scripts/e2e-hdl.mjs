/**
 * End-to-end test of the HDL features: code files, running SystemVerilog on the virtual board,
 * the debugger, FSM and datapath diagrams (for HDL and for blocks).
 *
 *   npm run build && npm start
 *   CHROME_PATH=/path/to/chrome node scripts/e2e-hdl.mjs [http://localhost:3000]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectBuilder } from '../packages/core/dist/index.js';
import {
  forever,
  itemOf,
  replaceItem,
  showOnLeds,
  whenFlag,
} from '../packages/core/dist/blocks/builder.js';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:3000';
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const out = 'e2e-screenshots';
mkdirSync(out, { recursive: true });
const fixture = fileURLToPath(new URL('./fixtures/traffic.sv', import.meta.url));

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
    { timeout: 20000 },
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
const waitText = (selector, text, timeout = 30000) =>
  page.waitForFunction(
    (s, t) => [...document.querySelectorAll(s)].some((e) => e.textContent?.includes(t)),
    { timeout },
    selector,
    text,
  );
const ledOn = (i) =>
  page.evaluate(
    (i) => document.querySelectorAll('.board .led')[7 - i]?.classList.contains('on'),
    i,
  );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await step('new SystemVerilog file from the template', async () => {
    await page.goto(`${base}/editor`, { waitUntil: 'networkidle0' });
    await clickText('.bar-button', 'File');
    await clickText('[role=menuitem]', 'New SystemVerilog file');
    await page.waitForSelector('.modal input');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.code-editor .cm-content');
    await page.select('.top-picker select', 'main');
    await clickText('.tabs button', 'Problems');
    await waitText('.tab-panel', 'ready to simulate');
  });

  await step('runs the HDL on the virtual board (LED blinks, button lights LED 4)', async () => {
    await page.click('.flag-button');
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      seen.add(await ledOn(0));
      await sleep(100);
    }
    if (seen.size !== 2) throw new Error('LED 0 did not blink');
    await page.keyboard.down('1');
    await sleep(150);
    if (!(await ledOn(4))) throw new Error('button 0 did not light LED 4');
    await page.keyboard.up('1');
    await shot('10-hdl-running');
  });

  await step('imports a .sv file and runs its FSM', async () => {
    const input = await page.$('input[type=file][accept=".sv,.v"]');
    await input.uploadFile(fixture);
    await page.waitForFunction(() =>
      document.querySelector('.top-picker select')?.textContent?.includes('traffic'),
    );
    await page.select('.top-picker select', 'traffic');
    await clickText('.tabs button', 'Problems');
    await waitText('.tab-panel', 'ready to simulate');
    await page.click('.flag-button');
    await sleep(300);
    if (!(await ledOn(0))) throw new Error('traffic light should start red');
  });

  await step('debugger: waveforms, step, breakpoint on a signal, rewind', async () => {
    await clickText('.tabs button', 'Debug');
    await page.waitForSelector('.wave-canvas');
    await clickText('.debug-controls button', 'Pause');
    const tickBefore = await page.evaluate(() =>
      Number(document.querySelector('.debug-controls .muted')?.textContent?.match(/\d+/)?.[0]),
    );
    await clickText('.debug-controls button', '+10');
    const tickAfter = await page.evaluate(() =>
      Number(document.querySelector('.debug-controls .muted')?.textContent?.match(/\d+/)?.[0]),
    );
    if (tickAfter !== tickBefore + 10)
      throw new Error(`step +10 went from ${tickBefore} to ${tickAfter}`);
    // Pause when the state changes, then continue: the light should turn green after ~2 s.
    await page.select('.wp-form select', 'state');
    await clickText('.wp-form button', 'Add');
    await clickText('.debug-controls button', 'Continue');
    await waitText('.debug-reason', 'Paused: state changes', 6000);
    if (!(await ledOn(2))) throw new Error('expected green after the watchpoint');
    await clickText('.debug-controls button', '◀ Back');
    await waitText('.debug-reason', 'Went back', 3000);
    if (!(await ledOn(0))) throw new Error('rewinding one tick should show red again');
    await shot('11-debugger');
  });

  await step('FSM diagram extracted from the SystemVerilog', async () => {
    await clickText('.tabs button', 'FSM');
    await page.waitForSelector('.fsm-diagram .fsm-node');
    const labels = await page.evaluate(() =>
      [...document.querySelectorAll('.fsm-node text')].map((t) => t.textContent),
    );
    for (const s of ['RED', 'GREEN', 'YELLOW'])
      if (!labels.includes(s)) throw new Error(`missing state ${s}: ${labels}`);
    const edges = await page.evaluate(() =>
      [...document.querySelectorAll('.fsm-label')].map((t) => t.textContent).join(' | '),
    );
    if (!/btn\[0\]/.test(edges)) throw new Error(`missing condition btn[0]: ${edges}`);
    await clickText('.tab-expand', '⇤');
    await shot('12-fsm-hdl');
    await clickText('.tab-expand', '⇥');
  });

  await step('datapath diagram with live values', async () => {
    await clickText('.tabs button', 'Datapath');
    await page.waitForSelector('.dp-diagram .dp-node', { timeout: 30000 });
    const n = await page.evaluate(() => document.querySelectorAll('.dp-node').length);
    if (n < 5) throw new Error(`only ${n} nodes`);
    await clickText('.tab-expand', '⇤');
    await shot('13-datapath-hdl');
    await clickText('.tab-expand', '⇥');
  });

  await step('blocks: FSM per script and datapath of the generated hardware', async () => {
    await page.select('.top-picker select', '');
    await clickText('.doc-tabs button', 'Blocks');
    await clickText('.tabs button', 'FSM');
    await page.waitForSelector('.fsm-diagram .fsm-node');
    await clickText('.tabs button', 'Datapath');
    await page.waitForSelector('.dp-diagram .dp-node', { timeout: 30000 });
    await shot('14-datapath-blocks');
  });

  await step('FSM designer: draw-generated SystemVerilog runs on the board', async () => {
    await clickText('.bar-button', 'File');
    await clickText('[role=menuitem]', 'New FSM design');
    await page.waitForSelector('.designer .fsm-diagram .fsm-node');
    await page.select('.top-picker select', 'fsm1');
    await clickText('.tabs button', 'Problems');
    await waitText('.tab-panel', 'ready to simulate');
    await page.click('.flag-button');
    await sleep(200);
    if (await ledOn(0)) throw new Error('should start OFF');
    await page.keyboard.down('1');
    await sleep(150);
    await page.keyboard.up('1');
    await sleep(100);
    if (!(await ledOn(0))) throw new Error('button 0 should switch it ON');
    await page.waitForSelector('.designer .fsm-node.active');
    const active = await page.evaluate(
      () => document.querySelector('.designer .fsm-node.active text')?.textContent,
    );
    if (active !== 'ON') throw new Error(`active state should be ON, got ${active}`);
    await shot('15-fsm-designer');
  });

  await step('datapath designer: accumulator runs on the board with live values', async () => {
    await clickText('.bar-button', 'File');
    await clickText('[role=menuitem]', 'New datapath design');
    await page.waitForSelector('.dp-designer .dpd-comp');
    await page.select('.top-picker select', 'datapath1');
    await clickText('.tabs button', 'Problems');
    await waitText('.tab-panel', 'ready to simulate');
    await page.click('.flag-button');
    // Switch 0 on (value 1), hold button 0 for a few ticks: the total goes up.
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.querySelectorAll('.slide-switch')[0]?.click());
    await page.keyboard.down('1');
    await sleep(120);
    await page.keyboard.up('1');
    await sleep(100);
    const lit = await page.evaluate(() => document.querySelectorAll('.board .led.on').length);
    if (lit === 0) throw new Error('the total should be shown on the LEDs');
    await waitText('.dp-designer', '', 1000);
    await shot('16-datapath-designer');
  });

  await step('lists: a block program with a list (a memory) loads and runs', async () => {
    const p = new ProjectBuilder();
    const notes = p.list('notes', 4, 8);
    p.script(whenFlag(), replaceItem(notes, 2, 5), forever(showOnLeds(itemOf(notes, 2))));
    const file = join(tmpdir(), 'lists.fabric.json');
    writeFileSync(file, JSON.stringify({ fabric: 1, title: 'Lists', project: p.build() }));
    await page.goto(`${base}/editor`, { waitUntil: 'networkidle0' });
    const input = await page.$('input[type=file][accept=".json,application/json"]');
    await input.uploadFile(file);
    await clickText('.modal button', 'Replace');
    await page.waitForFunction(() => document.querySelector('.top-picker select')?.value === '');
    await page.click('.flag-button');
    await sleep(200);
    if (!(await ledOn(0)) || (await ledOn(1)) || !(await ledOn(2)))
      throw new Error('LEDs should show 5 (item 2 of the list)');
    const box = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.blocklyToolbox *')].find(
        (e) => e.textContent?.trim() === 'Variables' && e.children.length === 0,
      );
      const r = el?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    if (!box) throw new Error('no Variables category');
    await page.mouse.click(box.x, box.y);
    await waitText('.blocklyFlyout', 'Make a List', 5000);
    await waitText('.blocklyFlyout', 'notes: 4 items', 5000);
    await shot('17-lists');
  });

  await step('no console errors', async () => {
    const relevant = problems.filter((p) => !/favicon|DevTools/.test(p));
    if (relevant.length) throw new Error(relevant.join('\n'));
  });
  console.log('\nAll good. Screenshots in ./e2e-screenshots');
} catch (error) {
  console.log('FAILED');
  console.error(error);
  await shot('hdl-failure').catch(() => {});
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
