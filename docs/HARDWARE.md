# Boards and flashing

Fabric builds for three boards. Pick one in the **Build** tab; the Problems tab warns if your
project uses an LED, button or switch the board doesn't have.

| Board                                                                                     | Chip              | Clock  | Fabric LEDs | Fabric buttons | Price |
| ----------------------------------------------------------------------------------------- | ----------------- | ------ | ----------- | -------------- | ----- |
| [iCEBreaker](https://1bitsquared.com/products/icebreaker)                                 | Lattice iCE40UP5K | 12 MHz | 0–6         | 0–3            | ~$69  |
| [iCEstick](https://www.latticesemi.com/icestick)                                          | Lattice iCE40HX1K | 12 MHz | 0–4         | none           | ~$49  |
| [Tang Nano 9K](https://wiki.sipeed.com/hardware/en/tang/Tang-Nano-9K/Nano-9K.html) (beta) | Gowin GW1NR-9     | 27 MHz | 0–5         | 0–1            | ~$25  |

None of them has switches or a 4-digit display; those blocks still work in the simulator.

**The iCEBreaker is the recommended classroom board.** It has the most I/O, a well-supported
open toolchain, and Fabric's builds for it are tested on every change.

## Pin mapping

### iCEBreaker

| Fabric     | Board                    | Pin                |
| ---------- | ------------------------ | ------------------ |
| LED 0      | green LED (main board)   | 37                 |
| LED 1      | red LED (main board)     | 11                 |
| LED 2–6    | break-off PMOD LED1–LED5 | 26, 27, 25, 23, 21 |
| button 0   | user button (main board) | 10                 |
| button 1–3 | break-off PMOD BTN1–BTN3 | 20, 19, 18         |
| clock      | 12 MHz oscillator        | 35                 |

### iCEstick

| Fabric  | Board                 | Pin            |
| ------- | --------------------- | -------------- |
| LED 0–3 | red LEDs D1–D4        | 99, 98, 97, 96 |
| LED 4   | green LED D5 (center) | 95             |
| clock   | 12 MHz oscillator     | 21             |

### Tang Nano 9K

| Fabric     | Board               | Pin                    |
| ---------- | ------------------- | ---------------------- |
| LED 0–5    | the six orange LEDs | 10, 11, 13, 14, 15, 16 |
| button 0–1 | S1, S2              | 3, 4                   |
| clock      | 27 MHz oscillator   | 52                     |

Active-low LEDs and buttons are inverted in `top.v`, so in your blocks "on" always means on and
"pressed" always means pressed.

## Flashing a bitstream

After a build, click **Download** to save the bitstream (`fabric.bin` for iCE40 boards,
`fabric.fs` for the Tang Nano 9K), then plug in the board and run one of these.

**iCEBreaker and iCEstick**

```sh
iceprog fabric.bin
# or
openFPGALoader -b ice40_generic fabric.bin
```

**Tang Nano 9K**

```sh
openFPGALoader -b tangnano9k fabric.fs
```

Installing the tools:

- macOS: `brew install openfpgaloader` (or `brew install icestorm` for `iceprog`)
- Debian/Ubuntu: `sudo apt install openfpgaloader fpga-icestorm`
- Windows: use [OSS CAD Suite](https://github.com/YosysHQ/oss-cad-suite-build), which includes
  both. The first time, install the WinUSB driver for the board with
  [Zadig](https://zadig.akeo.ie/).
- Linux without `sudo`: add the [udev rules](https://github.com/trabucayre/openFPGALoader/blob/master/99-openfpgaloader.rules)
  from openFPGALoader so your user can reach the board.

`iceprog` writes the board's flash memory, so the design is still there after you unplug it.

## Tang Nano 9K status

The Gowin flow (Yosys `synth_gowin`, nextpnr-himbaechel, `gowin_pack` from Apicula) is newer
than the iCE40 one, so the board is marked beta. Synthesis and place-and-route run inside the
server like the iCE40 boards. The final packing step runs Apicula in Pyodide and downloads its
Python packages the first time it's used, so the server needs internet access to build for this
board.

## Using the Verilog yourself

The **Verilog** tab has `fabric_core.v`, `top.v` and the pin file (`board.pcf` or `board.cst`),
and **Download** saves the one you're looking at. They are plain Verilog-2005, so you can build
them with your own toolchain:

```sh
yosys -p "synth_ice40 -top top -json fabric.json" top.v fabric_core.v
nextpnr-ice40 --up5k --package sg48 --pcf board.pcf --json fabric.json --asc fabric.asc
icepack fabric.asc fabric.bin
```

Or drop `fabric_core.v` into a bigger design and connect its ports yourself.
