import { describe, expect, it, afterAll } from 'vitest';
import { getTutorial, prepareHardware, type BoardId } from '@fabric/core';
import { buildBitstream, type BuildInput } from '../src/index.js';
import { BuildPool } from '../dist/index.js';

function inputFor(boardId: BoardId, tutorialId = 'reaction'): BuildInput {
  const hw = prepareHardware(getTutorial(tutorialId)!.solution(), boardId);
  if (!hw.files) throw new Error('project has errors');
  return {
    family: hw.board.family,
    verilog: {
      'fabric_core.v': hw.files['fabric_core.v'],
      'fabric_board.v': hw.files['fabric_board.v'],
    },
    constraints: hw.files.constraints,
    nextpnrArgs: hw.board.nextpnrArgs,
    packDevice: hw.board.packDevice,
    clockHz: hw.board.clockHz,
    bitstreamName: `fabric${hw.board.bitstreamExtension}`,
  };
}

describe('buildBitstream', () => {
  it('builds a bitstream for the iCEBreaker', async () => {
    const result = await buildBitstream(inputFor('icebreaker'));
    if (!result.ok) throw new Error(`${result.error}\n${result.log}`);
    expect(result.filename).toBe('fabric.bin');
    expect(result.bitstream.length).toBeGreaterThan(100_000);
    expect(result.logic.name).toBe('ICESTORM_LC');
    expect(result.logic.used).toBeGreaterThan(50);
    expect(result.logic.available).toBe(5280);
    expect(result.timingMet).toBe(true);
    expect(result.fmaxMhz).toBeGreaterThan(12);
  });

  it('builds a bitstream for the iCEstick', async () => {
    const result = await buildBitstream(inputFor('icestick', 'counter'));
    if (!result.ok) throw new Error(`${result.error}\n${result.log}`);
    expect(result.logic.available).toBe(1280);
  });

  it('reports Verilog errors as a failed build with a log', async () => {
    const input = inputFor('icebreaker');
    input.verilog['fabric_board.v'] =
      'module fabric_board(input CLK); this is not verilog endmodule';
    const result = await buildBitstream(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('yosys failed');
      expect(result.log).toMatch(/syntax error/i);
    }
  });

  it.skipIf(!process.env.FABRIC_TEST_GOWIN)(
    'builds a bitstream for the Tang Nano 9K (needs internet)',
    async () => {
      const result = await buildBitstream(inputFor('tangnano9k'));
      if (!result.ok) throw new Error(`${result.error}\n${result.log}`);
      expect(result.filename).toBe('fabric.fs');
    },
  );
});

describe('BuildPool', () => {
  const pool = new BuildPool({ size: 1, maxQueue: 2 });
  afterAll(() => pool.close());

  it('runs builds on a worker thread and queues extra builds', async () => {
    const [a, b] = await Promise.all([
      pool.submit(inputFor('icebreaker', 'blink')),
      pool.submit(inputFor('icestick', 'blink')),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(pool.stats).toEqual({ running: 0, queued: 0, size: 1, workers: 1 });
  });

  it('refuses builds when the queue is full', async () => {
    const jobs = [0, 1, 2].map(() => pool.submit(inputFor('icestick', 'blink')));
    await expect(pool.submit(inputFor('icestick', 'blink'))).rejects.toThrow(/queue is full/);
    await Promise.all(jobs);
  });

  it('stops builds that take too long', async () => {
    const slow = new BuildPool({ size: 1, timeoutMs: 50 });
    const result = await slow.submit(inputFor('icebreaker'));
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/took longer/);
    await slow.close();
  });

  it('stops idle workers to free their memory, then starts a new one', async () => {
    const idle = new BuildPool({ size: 1, idleTimeoutMs: 200 });
    expect((await idle.submit(inputFor('icestick', 'blink'))).ok).toBe(true);
    expect(idle.stats.workers).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(idle.stats.workers).toBe(0);
    expect((await idle.submit(inputFor('icestick', 'blink'))).ok).toBe(true);
    await idle.close();
  });
});

describe('tooBigMessage', async () => {
  const { tooBigMessage } = await import('../src/build.js');
  it('explains designs that do not fit', () => {
    const log =
      'Info: Device utilisation:\nInfo: \t         ICESTORM_LC:    1339/   1280   104%\nERROR: Failed to expand region';
    expect(tooBigMessage(log)).toContain('needs 1,339 logic cells but the chip has 1,280');
    expect(tooBigMessage('Info: \t ICESTORM_LC:    20/   1280   1%')).toBeNull();
  });
});
