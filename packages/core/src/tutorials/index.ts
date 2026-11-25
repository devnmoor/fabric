import {
  buttonPressed,
  changeVar,
  forever,
  ledOff,
  ledOn,
  ledsOff,
  not,
  ProjectBuilder,
  random,
  repeat,
  resetTimer,
  setLed,
  setVar,
  showOnDisplay,
  showOnLeds,
  timer,
  variable,
  wait,
  waitUntil,
  whenFlag,
} from '../blocks/builder.js';
import { compileProject, SIM_CLOCK_HZ } from '../compiler/index.js';
import type { FabricProject } from '../project.js';
import { Simulator } from '../sim/simulator.js';

export interface TutorialStep {
  title: string;
  /** Plain text; `**bold**` marks block and category names. */
  text: string;
}

export interface CheckResult {
  passed: boolean;
  message: string;
}

/** Drives the simulator in milliseconds (the simulator runs one tick per millisecond). */
export class TutorialHarness {
  constructor(readonly sim: Simulator) {}

  ms(n: number): this {
    this.sim.run(Math.round((n * SIM_CLOCK_HZ) / 1000));
    return this;
  }

  press(button: number): this {
    this.sim.setButton(button, true);
    return this;
  }

  release(button: number): this {
    this.sim.setButton(button, false);
    return this;
  }

  led(i: number): boolean {
    return ((this.sim.ledBits >> i) & 1) === 1;
  }

  get leds(): number {
    return this.sim.ledBits;
  }

  /** Samples `fn` every millisecond for `ms` milliseconds. */
  sample<T>(ms: number, fn: (h: this) => T): T[] {
    const out: T[] = [];
    for (let i = 0; i < ms; i++) {
      this.ms(1);
      out.push(fn(this));
    }
    return out;
  }
}

export interface Tutorial {
  id: string;
  title: string;
  summary: string;
  /** What hardware idea this tutorial teaches. */
  concept: string;
  steps: TutorialStep[];
  starter: () => FabricProject;
  solution: () => FabricProject;
  check: (h: TutorialHarness) => CheckResult;
}

const pass = (message: string): CheckResult => ({ passed: true, message });
const fail = (message: string): CheckResult => ({ passed: false, message });

const starterWithFlag = () => new ProjectBuilder().script(whenFlag()).build();

function countChanges(values: (number | boolean)[]): number {
  let n = 0;
  for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1]) n++;
  return n;
}

export const TUTORIALS: Tutorial[] = [
  {
    id: 'blink',
    title: 'Blink an LED',
    summary: 'Make LED 0 blink once a second. The "hello world" of hardware.',
    concept:
      'Your script becomes a state machine: each block is one state, and "wait" counts clock ticks.',
    steps: [
      {
        title: 'Start a script',
        text: 'A **when ⚑ clicked** block is already in the code area. Scripts under it start when the chip powers on.',
      },
      { title: 'Loop forever', text: 'From **Control**, snap a **forever** block under it.' },
      {
        title: 'On, wait, off, wait',
        text: 'Inside **forever**, add **turn LED 0 on**, **wait 0.5 seconds**, **turn LED 0 off**, **wait 0.5 seconds**. Find the LED blocks in **Lights**.',
      },
      {
        title: 'Run it',
        text: 'Click the green flag. LED 0 should blink once per second. Open the **Verilog** tab to see the state machine your blocks turned into.',
      },
    ],
    starter: starterWithFlag,
    solution: () =>
      new ProjectBuilder()
        .script(whenFlag(), forever(ledOn(0), wait(0.5), ledOff(0), wait(0.5)))
        .build(),
    check: (h) => {
      const led0 = h.sample(4000, (x) => x.led(0));
      const changes = countChanges(led0);
      if (!led0.includes(true)) return fail('LED 0 never turned on. Did you add "turn LED 0 on"?');
      if (changes < 4)
        return fail('LED 0 turned on but did not keep blinking. Is everything inside "forever"?');
      if (changes > 40)
        return fail('LED 0 is blinking too fast to see. Add a wait after each LED block.');
      return pass('LED 0 is blinking. You just built your first piece of hardware!');
    },
  },
  {
    id: 'button',
    title: 'Button-controlled light',
    summary: 'Light LED 0 only while button 0 is held down.',
    concept: 'Inputs: a real button is synchronized and debounced before your blocks see it.',
    steps: [
      { title: 'Start with forever', text: 'Under **when ⚑ clicked**, add a **forever** loop.' },
      {
        title: 'Copy the button to the LED',
        text: 'Inside it, put **set LED 0 to** from **Lights**, and drop **button 0 pressed?** from **Sensing** into its slot.',
      },
      {
        title: 'Try it',
        text: 'Click the green flag, then hold button 0 on the board (or press the 1 key). LED 0 lights while you hold it.',
      },
    ],
    starter: starterWithFlag,
    solution: () =>
      new ProjectBuilder().script(whenFlag(), forever(setLed(0, buttonPressed(0)))).build(),
    check: (h) => {
      h.ms(100);
      if (h.led(0)) return fail('LED 0 is on before the button is pressed.');
      h.press(0).ms(100);
      if (!h.led(0)) return fail('LED 0 did not turn on while button 0 was held.');
      h.release(0).ms(100);
      if (h.led(0)) return fail('LED 0 stayed on after button 0 was released.');
      h.press(0).ms(100);
      if (!h.led(0)) return fail('LED 0 only worked once. Is your block inside "forever"?');
      return pass(
        'LED 0 follows button 0. That is a real input path: pin → synchronizer → debouncer → your logic.',
      );
    },
  },
  {
    id: 'counter',
    title: 'Count in binary',
    summary: 'Use a variable as a counter and show it on the LEDs in binary.',
    concept: 'Variables become registers, and "change by 1" becomes an adder.',
    steps: [
      {
        title: 'Make a variable',
        text: 'In **Variables**, click **Make a Variable** and call it **count**. Pick 8 bits so it fits on 8 LEDs.',
      },
      { title: 'Start at zero', text: 'Under **when ⚑ clicked**, add **set count to 0**.' },
      {
        title: 'Show, wait, add one',
        text: 'Add a **forever** loop containing **show count on LEDs**, **wait 0.25 seconds** and **change count by 1**.',
      },
      {
        title: 'Watch it count',
        text: 'Click the green flag. LED 0 is the 1s place, LED 1 the 2s place, and so on. What happens after 255?',
      },
    ],
    starter: starterWithFlag,
    solution: () => {
      const p = new ProjectBuilder();
      const count = p.variable('count', 8);
      p.script(
        whenFlag(),
        setVar(count, 0),
        forever(showOnLeds(variable(count)), wait(0.25), changeVar(count, 1)),
      );
      return p.build();
    },
    check: (h) => {
      const values = h.sample(3000, (x) => x.leds);
      let steps = 0;
      for (let i = 1; i < values.length; i++) {
        if (values[i] === ((values[i - 1]! + 1) & 0xff)) steps++;
      }
      if (new Set(values).size < 2)
        return fail('The LEDs are not changing. Is "show count on LEDs" inside the loop?');
      if (steps < 4) return fail('The LEDs change, but not by counting up one at a time.');
      return pass(
        'Counting in binary! Your variable is an 8-bit register and "change by 1" is an adder.',
      );
    },
  },
  {
    id: 'traffic-light',
    title: 'Traffic light',
    summary: 'Cycle LED 0 (green), LED 1 (yellow) and LED 2 (red) like a traffic light.',
    concept:
      'Sequences: one script steps through states in order, just like a hand-written state machine.',
    steps: [
      { title: 'Loop forever', text: 'Under **when ⚑ clicked**, add **forever**.' },
      {
        title: 'Green',
        text: 'Inside it: **turn LED 0 on**, **wait 2 seconds**, **turn LED 0 off**.',
      },
      { title: 'Yellow', text: 'Then **turn LED 1 on**, **wait 1 seconds**, **turn LED 1 off**.' },
      { title: 'Red', text: 'Then **turn LED 2 on**, **wait 2 seconds**, **turn LED 2 off**.' },
      { title: 'Run it', text: 'Click the green flag. Only one light should be on at a time.' },
    ],
    starter: starterWithFlag,
    solution: () =>
      new ProjectBuilder()
        .script(
          whenFlag(),
          ledsOff(),
          forever(
            ledOn(0),
            wait(2),
            ledOff(0),
            ledOn(1),
            wait(1),
            ledOff(1),
            ledOn(2),
            wait(2),
            ledOff(2),
          ),
        )
        .build(),
    check: (h) => {
      const lights = h.sample(12000, (x) => x.leds & 0b111);
      if (lights.some((v) => v !== 0 && (v & (v - 1)) !== 0)) {
        return fail(
          'Two lights were on at the same time. Turn each LED off before the next one comes on.',
        );
      }
      const order: number[] = [];
      for (const v of lights) {
        if (v === 0) continue;
        const led = Math.log2(v);
        if (order[order.length - 1] !== led) order.push(led);
      }
      const seq = order.join('');
      if (!seq.includes('0120'))
        return fail(
          'The lights should go green (LED 0) → yellow (LED 1) → red (LED 2) and repeat.',
        );
      return pass('Your traffic light works. Each colour is a state, and the waits are counters.');
    },
  },
  {
    id: 'reaction',
    title: 'Reaction-time game',
    summary:
      'LED 0 lights up after a random delay. Press button 0 as fast as you can; the display shows your time.',
    concept:
      'Random numbers come from a shift register, and the timer counts milliseconds in hardware.',
    steps: [
      {
        title: 'Wait a random time',
        text: 'Under **when ⚑ clicked**, add **forever**. Inside, add **turn LED 0 off**, then **repeat** with **pick random 10 to 30** in its slot, and **wait 0.1 seconds** inside the repeat.',
      },
      {
        title: 'Go!',
        text: 'After the repeat, add **turn LED 0 on** and **reset timer** from **Sensing**.',
      },
      {
        title: 'Measure',
        text: 'Add **wait until button 0 pressed?**, then **show timer (ms) on display**.',
      },
      {
        title: 'Next round',
        text: 'Finish the loop with **wait until not button 0 pressed?** so one press counts once. Click the green flag and play!',
      },
    ],
    starter: starterWithFlag,
    solution: () =>
      new ProjectBuilder()
        .script(
          whenFlag(),
          forever(
            ledOff(0),
            repeat(random(10, 30), wait(0.1)),
            ledOn(0),
            resetTimer(),
            waitUntil(buttonPressed(0)),
            showOnDisplay(timer()),
            waitUntil(not(buttonPressed(0))),
          ),
        )
        .build(),
    check: (h) => {
      let waited = 0;
      while (!h.led(0) && waited < 5000) {
        h.ms(10);
        waited += 10;
      }
      if (!h.led(0))
        return fail('LED 0 never turned on. Check the random delay and "turn LED 0 on".');
      if (waited < 500)
        return fail('LED 0 came on almost right away. Is the random wait before "turn LED 0 on"?');
      h.ms(300).press(0).ms(100);
      if (!h.sim.displayOn) return fail('Nothing appeared on the display after pressing button 0.');
      const shown = h.sim.displayValue;
      if (shown < 250 || shown > 450) {
        return fail(
          `The display shows ${shown}, but the press came about 300 ms after the light. Reset the timer right when LED 0 turns on.`,
        );
      }
      h.release(0);
      return pass(
        `Measured ${shown} ms in hardware. Real chips time this to a fraction of a microsecond.`,
      );
    },
  },
];

export function getTutorial(id: string): Tutorial | undefined {
  return TUTORIALS.find((t) => t.id === id);
}

/** Runs a tutorial's check against a project, in the simulator. */
export function checkTutorial(tutorial: Tutorial, project: FabricProject): CheckResult {
  const result = compileProject(project, { clockHz: SIM_CLOCK_HZ });
  if (!result.program) {
    const first = result.diagnostics.find((d) => d.severity === 'error');
    return fail(`Fix the problems first: ${first?.message ?? 'the project has errors.'}`);
  }
  return tutorial.check(new TutorialHarness(new Simulator(result.program)));
}
