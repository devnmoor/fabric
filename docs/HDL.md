# SystemVerilog and Verilog in Fabric

Fabric starts with blocks, but it doesn't stop there. A project can contain SystemVerilog
(`.sv`) and Verilog (`.v`) files, drawn state machines and drawn datapaths, and any module in it
can run on the virtual board and on the FPGA. The debugger and the diagrams work the same way
for blocks and for code.

## Writing HDL

- **File → New SystemVerilog file** (or **New Verilog file**) adds a file from a template that
  already blinks an LED. **File → Import .sv / .v files** adds files from your computer, and the
  **Download** button next to the tabs saves the open file.
- Files appear as tabs above the workspace. Double-click a tab to rename it; × deletes it.
- `.sv` files are read as SystemVerilog, `.v` files as Verilog-2005.
- Problems (syntax errors, missing modules, simulator limits) appear in the **Problems** tab
  and as markers in the editor. **Show line** jumps to the line.

### Running a module on the board

Pick the module under **Runs on the board** in the top bar. Its ports connect to the board
**by name**; use any of these, at most this wide:

| Port            | Direction | Width | Meaning                                          |
| --------------- | --------- | ----- | ------------------------------------------------ |
| `clk`           | input     | 1     | the board clock                                  |
| `btn`           | input     | 4     | buttons, 1 = pressed (keys 1–4 in the simulator) |
| `sw`            | input     | 4     | switches, 1 = on                                 |
| `led`           | output    | 8     | LEDs, 1 = on                                     |
| `display_value` | output    | 32    | number on the 4-digit display (simulator)        |
| `display_on`    | output    | 1     | display on/off (default: on)                     |

Narrower ports are fine (`output logic [3:0] led` drives LEDs 0–3). A module with other ports
can still be simulated (set its extra inputs in the **Debug** tab), but it can't be built for
a board.

### Timing: `CLK_HZ`

The simulator runs one clock tick per millisecond so you can watch it; the FPGA runs at 12 or
27 MHz. If your top module has a parameter named `CLK_HZ`, Fabric sets it to **1000** in the
simulator and to the board's clock in hardware builds, so code like this behaves the same in
both:

```systemverilog
module main #(parameter int CLK_HZ = 12_000_000) (input logic clk, output logic [7:0] led);
  logic [31:0] count = '0;
  always_ff @(posedge clk)
    count <= (count == CLK_HZ - 1) ? '0 : count + 1;  // wraps once a second
  assign led = {7'b0, count < CLK_HZ / 2};
endmodule
```

### What's supported

Fabric uses [Yosys](https://yosyshq.net/yosys/) to read your code, so it accepts the
synthesizable subset of SystemVerilog Yosys supports: modules and hierarchy, parameters,
`logic`, `always_ff`, `always_comb`, `typedef enum`, packed structs, `generate` loops,
functions, casts like `8'(x)`, `$clog2`, memories (`logic [7:0] mem [0:255]`) with
initializers, and signed arithmetic. Classes, interfaces with modports, assertions and other
testbench-only features are not supported.

The simulator then runs the elaborated design (all modules flattened):

- **One clock.** Every register must be clocked by the top-level `clk` on its rising edge. To
  do something slowly, keep using `clk` and add an enable (a counter that pulses once every N
  ticks), instead of making a new clock. Fabric explains this if you try.
- **No latches.** An `always_comb` block that doesn't assign a signal in every branch creates a
  latch; Fabric points at it and suggests a default value.
- **No combinational loops.** Fabric names the signals in the loop.
- **Power-on values.** Registers start at the value they're declared with (`logic [3:0] c = 5;`)
  or 0, which is what iCE40 and Gowin FPGAs do.
- **Unknown values.** Reading outside a memory or dividing by zero gives `x`, shown in red in
  the waveforms.
- Synchronous and asynchronous resets, clock enables and memories with synchronous or
  asynchronous reads are all simulated exactly. The test suite runs sample designs in Fabric
  and in Icarus Verilog and compares every output on every cycle.

## Debugging

The **Debug** tab works for blocks and HDL:

- **Start / Continue / Pause**, **Step** (one tick), **+10**, **+100**.
- **◀ Back** goes back one tick; click the waves to put a cursor on any recent tick and
  **Rewind to tick N** to continue from there (the last 5,000 ticks are kept). Going back
  replays your button and switch presses exactly.
- **Waveforms**: add any signal (ports, registers, wires, block variables, script states),
  show numbers in decimal, hex or binary, zoom (Ctrl/⌘ + scroll) and scroll through time.
  Enum states show their names.
- **Breakpoints**: right-click a block → **Add breakpoint** pauses when a script reaches it.
  **Pause when** stops on a signal: when it changes, becomes non-zero, becomes 0, or reaches a
  value (`==`, `!=`, `>`, `<`).
- **All values** lists every signal at the cursor (or now); click a name to see its code.
- **Export VCD** saves the waveforms for GTKWave or Surfer.

## FSM diagrams

The **FSM** tab draws state machines that Fabric finds in your design:

- **Block scripts**: each script is a state machine with one state per block. The highlighted
  state is the block running now.
- **HDL registers**: Fabric suggests registers that look like state machines (SystemVerilog
  enums, or names containing "state"), and you can pick any register up to 10 bits. It works
  out every transition and its condition by evaluating your next-state logic for each state,
  with everything else unknown, so it works for one- or two-process FSMs, enums or
  `localparam`s. Conditions read like code: `btn[0] || timer == 1999`. A reset is listed
  below the diagram.
- **Observed**: for any signal, a diagram of the values it actually took in the simulation and
  which value followed which.

Drag states to rearrange them (saved with the project), scroll to zoom, and click a state to
jump to its block or line of code. ⇤ makes the panel wider.

## Datapath diagrams

The **Datapath** tab draws the hardware as components and wires, generated from the netlist:
for HDL from your code (all modules flattened), for blocks from the Verilog Fabric generates.
Adders, comparators, multiplexers, registers (with a clock ▲) and memories are drawn as such;
constants appear next to the inputs they feed. While the simulation runs, wires show their
values (single bits turn green when 1). Click a component to see its line of code or block.
Very big designs show their first 250 components; **Show everything** draws them all.

## Designers

**File → New FSM design** and **File → New datapath design** open a drawing instead of a code
file. Fabric turns each drawing into `<name>.sv`, which you can run on the board, debug, build,
and read with **Show code**. A problem in the generated code is shown in the designer.

**FSM designer**: double-click to add a state, **+ Transition** (or Shift-drag) from one state to
another to add a transition, then click it to type its condition (any SystemVerilog expression
over the inputs, like `btn[0] && !sw[1]`; empty means "always"). If several transitions from a
state match, the first in its list wins (reorder with ↑). Click a state to set its outputs
(a Moore machine). Choose the start state and an optional **Reset when** condition. Inputs and
outputs are listed when nothing is selected; the default `btn` and `led` make it run on the
board straight away.

**Datapath designer**: add components (input, output, constant, register, adder, subtractor,
multiplier, AND, OR, XOR, NOT, comparisons, multiplexer, shifts, bit slice, join bits), drag
from a component's right-hand dot to another's left-hand dot to wire them, and click a
component to set its name and width. Registers store `d` on every clock tick while `en` is 1
(or always, if `en` isn't wired). The starter design adds the switches to a total while button
0 is held.

## From blocks to code

The **Code** tab shows the Verilog generated from the blocks. **Download .sv** saves it as
SystemVerilog (Verilog-2005 is valid SystemVerilog), and **Turn into an HDL file** copies it
into the project as `blocks_design.v`, so a student can keep developing the same design as
code.
