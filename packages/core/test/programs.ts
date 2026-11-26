/** Sample programs shared by the simulator and Verilog cross-check tests. */
import {
  add,
  and,
  bitAnd,
  bitNot,
  bitOf,
  bitOr,
  bitsOf,
  bitXor,
  itemOf,
  lengthOf,
  replaceItem,
  ge,
  le,
  ne,
  shiftLeft,
  shiftRight,
  broadcast,
  buttonPressed,
  changeVar,
  clearDisplay,
  divide,
  eq,
  forever,
  gt,
  ifElse,
  ifThen,
  ledIsOn,
  ledOff,
  ledOn,
  lt,
  mod,
  multiply,
  not,
  or,
  random,
  repeat,
  repeatUntil,
  resetTimer,
  setLed,
  setVar,
  showOnDisplay,
  showOnLeds,
  stop,
  subtract,
  switchOn,
  timer,
  toggleLed,
  variable,
  wait,
  waitUntil,
  whenButton,
  whenFlag,
  whenReceive,
} from '../src/blocks/builder.js';
import { ProjectBuilder } from '../src/blocks/builder.js';
import type { FabricProject } from '../src/project.js';

export interface Stimulus {
  /** Tick at which inputs change. */
  at: number;
  buttons?: number;
  switches?: number;
}

export interface SampleProgram {
  name: string;
  project: FabricProject;
  ticks: number;
  stimulus: Stimulus[];
}

export function samplePrograms(): SampleProgram[] {
  const list: SampleProgram[] = [];

  list.push({
    name: 'blink',
    project: new ProjectBuilder()
      .script(whenFlag(), forever(ledOn(0), wait(0.05), ledOff(0), wait(0.03)))
      .build(),
    ticks: 400,
    stimulus: [],
  });

  {
    const p = new ProjectBuilder();
    const n = p.variable('n', 8);
    const m = p.variable('m', 4);
    p.script(
      whenFlag(),
      setVar(n, 250),
      repeat(12, changeVar(n, 1), changeVar(m, 3), showOnLeds(variable(n))),
      showOnDisplay(add(multiply(variable(n), 7), subtract(variable(m), 20))),
      setVar(m, divide(100, variable(m))),
      setVar(n, mod(variable(n), 0)),
      showOnLeds(divide(variable(n), 0)),
    );
    list.push({ name: 'arithmetic-and-wraparound', project: p.build(), ticks: 120, stimulus: [] });
  }

  {
    const p = new ProjectBuilder();
    const presses = p.variable('presses', 8);
    p.script(whenFlag(), forever(setLed(0, buttonPressed(0)), setLed(1, switchOn(2))));
    p.script(
      whenButton(1),
      changeVar(presses, 1),
      showOnDisplay(variable(presses)),
      toggleLed(7),
      wait(0.02),
    );
    list.push({
      name: 'buttons-and-switches',
      project: p.build(),
      ticks: 600,
      stimulus: [
        { at: 20, buttons: 0b0001 },
        { at: 24, buttons: 0b0000 }, // bounce: too short to count
        { at: 30, buttons: 0b0001 },
        { at: 90, buttons: 0b0000 },
        { at: 100, buttons: 0b0010, switches: 0b0100 },
        { at: 160, buttons: 0b0000 },
        { at: 200, buttons: 0b0010 },
        { at: 260, buttons: 0b0000, switches: 0 },
        { at: 300, buttons: 0b0010 },
        { at: 305, buttons: 0b0000 },
      ],
    });
  }

  {
    const p = new ProjectBuilder();
    const x = p.variable('x', 16);
    p.script(
      whenFlag(),
      forever(
        ifElse(gt(variable(x), 5), [ledOn(2), setVar(x, 0)], [changeVar(x, 1), ledOff(2)]),
        ifThen(or(eq(variable(x), 3), and(lt(variable(x), 2), not(ledIsOn(2)))), toggleLed(3)),
        broadcast('ping'),
        wait(0.004),
      ),
    );
    p.script(whenReceive('ping'), toggleLed(4), wait(0.003), ledOn(5), stop());
    list.push({ name: 'branches-and-messages', project: p.build(), ticks: 300, stimulus: [] });
  }

  {
    const p = new ProjectBuilder();
    const r = p.variable('r', 8);
    const t = p.variable('t', 32);
    p.script(
      whenFlag(),
      resetTimer(),
      repeatUntil(
        gt(timer(), 40),
        setVar(r, random(3, 9)),
        showOnLeds(random(200, 10)),
        setVar(t, timer()),
      ),
      waitUntil(gt(timer(), 60)),
      showOnDisplay(timer()),
      repeat(random(1, 4), changeVar(r, 100)),
      clearDisplay(),
    );
    list.push({ name: 'random-and-timer', project: p.build(), ticks: 200, stimulus: [] });
  }

  {
    const p = new ProjectBuilder();
    const a = p.variable('a', 32);
    const b = p.variable('b', 16);
    const c = p.variable('c', 8);
    p.script(
      whenFlag(),
      setVar(a, 123456789),
      setVar(b, 977),
      setVar(c, multiply(variable(b), variable(b))),
      showOnDisplay(add(divide(variable(a), variable(b)), mod(variable(a), 1000))),
      setVar(a, multiply(divide(variable(a), 7), add(variable(b), 3))),
      setVar(b, divide(variable(b), subtract(variable(c), variable(c)))),
      repeatUntil(gt(mod(variable(a), 13), 9), changeVar(a, 1)),
      showOnLeds(random(variable(c), 200)),
      waitUntil(eq(divide(timer(), 5), 30)),
      setVar(c, mod(random(variable(b), add(variable(b), 9)), 64)),
      broadcast('again'),
    );
    p.script(whenReceive('again'), setVar(b, multiply(variable(a), variable(a))), toggleLed(7));
    p.script(
      whenButton(0),
      setVar(c, divide(65535, add(variable(c), 1))),
      showOnDisplay(variable(c)),
    );
    list.push({
      name: 'multi-tick-math',
      project: p.build(),
      ticks: 900,
      stimulus: [
        { at: 100, buttons: 1 },
        { at: 300, buttons: 0 },
        { at: 520, buttons: 1 },
        { at: 700, buttons: 0 },
      ],
    });
  }

  {
    const p = new ProjectBuilder();
    p.script(whenFlag(), ledOn(1), ledOn(6));
    p.script(whenFlag(), ledOff(1), wait(0.005), ledOn(1));
    list.push({ name: 'write-priority', project: p.build(), ticks: 30, stimulus: [] });
  }

  {
    // Advanced operators: bitwise logic, shifts (including by 32 or more), slices, bit tests.
    const p = new ProjectBuilder();
    const x = p.variable('x', 16);
    const y = p.variable('y', 8);
    const s = p.variable('s', 8);
    p.script(
      whenFlag(),
      setVar(x, 0xa5c3),
      forever(
        setVar(s, add(variable(s), 1)),
        setVar(y, bitXor(bitAnd(variable(x), 0xff), shiftRight(variable(x), variable(s)))),
        showOnLeds(bitOr(shiftLeft(1, bitsOf(2, 0, variable(s))), bitsOf(7, 4, variable(y)))),
        showOnDisplay(bitNot(variable(x))),
        ifElse(
          and(bitOf(variable(s), variable(x)), le(variable(s), 40)),
          [setVar(x, add(variable(x), 3))],
          [setVar(x, subtract(variable(x), 1))],
        ),
        ifThen(or(ne(variable(y), 7), ge(variable(s), 200)), changeVar(y, 1)),
      ),
    );
    list.push({ name: 'bit-operations', project: p.build(), ticks: 400, stimulus: [] });
  }

  {
    // Lists: a memory written and read by two scripts, with out-of-range items.
    const p = new ProjectBuilder();
    const notes = p.list('notes', 8, 8);
    const i = p.variable('i', 8);
    const sum = p.variable('sum', 16);
    p.script(
      whenFlag(),
      setVar(i, 0),
      forever(
        changeVar(i, 1),
        replaceItem(notes, variable(i), multiply(variable(i), 3)),
        replaceItem(notes, add(lengthOf(notes), 1), 99),
        showOnLeds(itemOf(notes, subtract(variable(i), 2))),
        ifThen(gt(variable(i), 10), setVar(i, 0)),
      ),
    );
    p.script(
      whenFlag(),
      forever(
        setVar(sum, add(itemOf(notes, 1), itemOf(notes, 8))),
        showOnDisplay(add(variable(sum), itemOf(notes, 0))),
        wait(0.003),
      ),
    );
    list.push({ name: 'lists', project: p.build(), ticks: 300, stimulus: [] });
  }

  return list;
}
