# The Fabric block language

Fabric's blocks look and behave like Scratch's, with one big difference: your project becomes a
circuit, not a program running on a computer. This page lists every block and what it turns
into in hardware.

## The rules that matter

1. **Every script is its own machine.** Each script under a hat block becomes a state machine,
   and all of them run at the same time, all the time. That's what "parallel" means in
   hardware.
2. **One block per clock tick.** A script moves to its next block on every tick of the board's
   clock (12 million times a second on the iCEBreaker). Only `wait`, `wait until` and the
   heavy math blocks take longer.
3. **Values change together.** In a tick, every script reads values as they were at the start
   of the tick, and every change lands at the end of it. If two scripts set the same variable
   or LED in the same tick, the script further down the workspace wins, and Fabric warns you.
4. **Whole numbers only.** Numbers are unsigned whole numbers. Math happens in 32 bits, and the
   result is cut down to fit the variable it's stored in. `7 / 2` is `3`; dividing by zero
   gives `0`; going below zero wraps around to a big number.

The simulator in the editor follows the same rules tick for tick, so what you see on the
virtual board is what the chip does.

## Events

| Block                     | What it does                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `when ⚑ clicked`          | Starts when the chip powers on (or when you click the green flag in the simulator) |
| `when button (n) pressed` | Starts when button _n_ is pressed, if the script isn't already running             |
| `when I receive [msg]`    | Starts, or restarts from the top, when the message is broadcast                    |
| `broadcast [msg]`         | Sends the message for one tick                                                     |

## Control

| Block               | In hardware                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `wait (s) seconds`  | A counter that counts `s × clock` ticks. The number must be fixed (not a variable): use `repeat` around a short wait for a changing delay |
| `repeat (n)`        | Loads a down-counter with _n_ (read once, when the loop starts), then runs the inside until it reaches 0                                  |
| `forever`           | Jumps back to the top of the loop                                                                                                         |
| `if <> then`        | A branch: one tick to decide                                                                                                              |
| `if <> then … else` | Same, with two paths                                                                                                                      |
| `wait until <>`     | Stays in place until the condition is true                                                                                                |
| `repeat until <>`   | Checks the condition, runs the inside, checks again                                                                                       |
| `stop this script`  | The script goes idle until its hat starts it again                                                                                        |

Every loop pass takes at least one tick, so a `forever` with nothing slow inside runs 12
million times a second. Put a `wait` inside when you want to see things change.

## Lights

The board has LEDs 0–7. Real boards have fewer (see [HARDWARE.md](HARDWARE.md)); extra LEDs
only show in the simulator.

| Block                   | What it does                                               |
| ----------------------- | ---------------------------------------------------------- |
| `turn LED (n) [on/off]` | Sets one LED                                               |
| `toggle LED (n)`        | Flips one LED                                              |
| `set LED (n) to <>`     | Sets one LED from a true/false condition                   |
| `show (v) on LEDs`      | Shows the number in binary: LED 0 is bit 0, LED 7 is bit 7 |
| `turn all LEDs off`     | Clears every LED the project uses                          |

## Display

The simulator has a 4-digit display; it shows the last four digits of the number.

| Block                 | What it does          |
| --------------------- | --------------------- |
| `show (v) on display` | Shows a number        |
| `clear display`       | Turns the display off |

None of the supported boards has a display yet, so Fabric warns that these blocks only work in
the simulator when you build for one.

## Sensing

| Block                 | Gives                                                                       |
| --------------------- | --------------------------------------------------------------------------- |
| `button (n) pressed?` | True while button _n_ is held. In the simulator, keys 1–4 press buttons 0–3 |
| `switch (n) on?`      | True while switch _n_ is on                                                 |
| `LED (n) on?`         | True if the LED is on                                                       |
| `timer (ms)`          | Milliseconds since start (or since `reset timer`)                           |
| `reset timer`         | Sets the timer back to 0                                                    |

On real hardware, buttons and switches are synchronized to the clock and debounced for 10 ms,
so one press is one press.

## Operators

| Block                      | Notes                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `( ) + ( )`, `( ) - ( )`   | One tick                                                                                      |
| `( ) * ( )`                | One tick if either side is a fixed number; otherwise 33 ticks (a shift-and-add multiplier)    |
| `( ) / ( )`, `( ) mod ( )` | One tick when dividing by a fixed power of two (1, 2, 4, 8 …); otherwise 33 ticks (a divider) |
| `( ) < ( )`, `=`, `>`      | Compare                                                                                       |
| `<> and <>`, `or`, `not`   | Logic                                                                                         |
| `pick random (a) to (b)`   | From a 16-bit random-number generator. One tick if _a_ and _b_ are fixed; otherwise 33 ticks  |

### Bits (advanced)

At the bottom of Operators. These are one tick each and map straight onto Verilog operators.

| Block                      | Verilog            | Notes                                                      |
| -------------------------- | ------------------ | ---------------------------------------------------------- |
| `( ) AND ( )`, `OR`, `XOR` | `a & b`, `\|`, `^` | Bit by bit                                                 |
| `flip bits of ( )`         | `~a`               | The result is cut to the size of the variable it goes into |
| `( ) << ( )`, `( ) >> ( )` | `a << n`, `a >> n` | Shifting by 32 or more gives 0                             |
| `bits (hi) to (lo) of ( )` | `a[hi:lo]`         | Positions are fixed numbers from 0 to 31                   |
| `bit ( ) of ( ) is 1?`     | `a[n]`             | True or false; the position can change while running       |

The slow versions exist because a full 32-bit divider in one tick would fill a small FPGA and
slow its clock. Taking 33 ticks still finishes in under 3 microseconds.

## Variables

Make a variable with **Make a Variable** in the Variables category. Each variable is a register
with a size you choose: 1, 2, 4, 8, 16 (default) or 32 bits. A 4-bit variable holds 0–15, and
`change count by 1` from 15 wraps to 0. Smaller variables use less of the chip.

| Block                 | What it does      |
| --------------------- | ----------------- |
| `(variable)`          | Its current value |
| `set [var] to ( )`    | Stores a value    |
| `change [var] by ( )` | Adds to it        |

## Lists

**Make a List** in the Variables category creates a Scratch-style list. You choose how many
items it has (1–1024) and how big each item is. In hardware a list is a **memory**: an array of
registers (or block RAM) that one block can read or write per tick.

| Block                                 | What it does                                         |
| ------------------------------------- | ---------------------------------------------------- |
| `replace item ( ) of [list] with ( )` | Writes one item (item 1 is the first, as in Scratch) |
| `(item ( ) of [list])`                | Reads one item; an item that doesn't exist reads 0   |
| `(length of [list])`                  | The number of items (fixed when you make the list)   |

Writing an item that doesn't exist does nothing. If two scripts write the same item in the same
tick, the later script wins, like variables. In the Verilog a list is
`reg [bits-1:0] list [0:length-1]` with a guarded read and write.

## Problems and warnings

The Problems tab lists anything Fabric can't turn into hardware, and the block itself gets a
warning marker. Common ones:

- A block that isn't under a hat block doesn't run.
- `wait` needs a fixed number of seconds.
- A variable or LED set by two scripts at once (the later script wins).
- A `broadcast` that no script receives, or a `when I receive` that nothing broadcasts.
- A number with a decimal point outside `wait` (Fabric only has whole numbers), or dividing by
  a fixed 0.
- An LED, button or switch the chosen board doesn't have.

## Beyond blocks

A project can also contain SystemVerilog and Verilog files, and drawn state machines and
datapaths, and any of them can run on the board instead of the blocks. See [HDL.md](HDL.md).

## Project files

Projects save as `.fabric.json`:

```json
{
  "version": 2,
  "board": "icebreaker",
  "top": { "kind": "blocks" },
  "variableBits": { "<variable id>": 16 },
  "workspace": { "blocks": { "...": "Blockly workspace JSON" } },
  "files": [{ "name": "main.sv", "content": "module main ..." }],
  "fsms": [],
  "datapaths": [],
  "lists": {},
  "layouts": {}
}
```

`top` is `{ "kind": "hdl", "module": "main" }` when a module runs on the board. Files saved in
the older version 1 format (blocks only) still open.

Projects are limited to 1 MB, and each HDL file to 200 KB.
