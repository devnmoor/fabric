import { afterEach, describe, expect, it } from 'vitest';
import { build, getTutorial, ProjectBuilder } from '@fabric/core';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
afterEach(() => t.close());

describe('tutorial progress', () => {
  it('checks attempts on the server and records only passes', async () => {
    t = await createTestApp();
    const c = new Client(t.app);
    await c.signup('learner');
    const tutorial = getTutorial('counter')!;
    const fail = (await c.post('/api/progress/counter', { project: tutorial.starter() })).json();
    expect(fail.passed).toBe(false);
    expect((await c.get('/api/progress')).json().items).toEqual([]);
    const pass = (await c.post('/api/progress/counter', { project: tutorial.solution() })).json();
    expect(pass.passed).toBe(true);
    const items = (await c.get('/api/progress')).json().items;
    expect(items.map((i: { tutorialId: string }) => i.tutorialId)).toEqual(['counter']);
    expect((await c.post('/api/progress/nope', { project: tutorial.solution() })).statusCode).toBe(
      404,
    );
  });
});

describe('hardware builds', () => {
  it('compiles the project, builds it, and returns the bitstream with flashing help', async () => {
    t = await createTestApp();
    const c = new Client(t.app);
    expect(
      (await c.post('/api/build', { project: getTutorial('blink')!.solution() })).statusCode,
    ).toBe(401);
    await c.signup('builder');
    const res = await c.post('/api/build', {
      project: getTutorial('reaction')!.solution(),
      board: 'icestick',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      ok: true,
      board: 'icestick',
      filename: 'fabric.bin',
      timingMet: true,
    });
    expect(Buffer.from(body.bitstream, 'base64')).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(body.flashCommands[0].command).toBe('iceprog fabric.bin');
    // The iCEstick has no buttons or display: the student is told.
    expect(body.diagnostics.map((d: { code: string }) => d.code)).toEqual(
      expect.arrayContaining(['board-missing-io', 'board-no-display']),
    );
    const input = t.pool.calls[0]!;
    expect(input.nextpnrArgs).toEqual(['--hx1k', '--package', 'tq144']);
    expect(input.verilog['fabric_core.v']).toContain('module fabric_core');

    // Same design again: served from the cache.
    await c.post('/api/build', { project: getTutorial('reaction')!.solution(), board: 'icestick' });
    expect(t.pool.calls).toHaveLength(1);
  });

  it('explains block errors instead of building', async () => {
    t = await createTestApp();
    const c = new Client(t.app);
    await c.signup('oops');
    const p = new ProjectBuilder();
    const v = p.variable('v');
    p.script(build.whenFlag(), build.wait(build.variable(v)));
    const res = await c.post('/api/build', { project: p.build() });
    expect(res.statusCode).toBe(422);
    expect(res.json().diagnostics[0].code).toBe('wait-not-constant');
    expect(t.pool.calls).toHaveLength(0);
  });

  it('can be turned off', async () => {
    t = await createTestApp({ builds: 'disabled' });
    const c = new Client(t.app);
    await c.signup('nobuild');
    expect((await c.get('/api/build/status')).json().enabled).toBe(false);
    expect(
      (await c.post('/api/build', { project: getTutorial('blink')!.solution() })).statusCode,
    ).toBe(503);
  });
});
