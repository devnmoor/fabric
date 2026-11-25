# Fabric

**Snap blocks. Build real hardware.**

Fabric is a Scratch-style block editor for FPGAs. Students write programs with the puzzle-piece
blocks they already know from Scratch (`when ⚑ clicked`, `forever`, `wait 0.5 seconds`,
`if … then`), and Fabric turns each script into a real digital circuit. Programs run on a
virtual board in the browser, the generated Verilog sits one tab away, and one click builds a
bitstream for a $25–70 FPGA board.

![The Fabric editor running the "Blink an LED" tutorial](docs/images/editor.png)

| See the hardware                                                 | Build for a real board                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| ![Generated Verilog next to the blocks](docs/images/verilog.png) | ![Building a bitstream for the iCEBreaker](docs/images/build.png) |

## What's in it

- **Block editor**: Events, Control, Lights, Display, Sensing, Operators and Variables
  categories, built on Google's Blockly with Scratch-style puzzle blocks. Every script runs in
  parallel, just as it would in Scratch, and just as hardware does.
- **Cycle-accurate simulator**: the virtual board has 8 LEDs, a 4-digit display, 4 buttons
  (keys 1–4) and 4 switches. Running blocks glow. Step one clock tick at a time or slow it down.
- **Real hardware compiler**: each script becomes a finite-state machine. Fabric writes
  readable Verilog (`fabric_core.v`, `top.v`, pin constraints), with the code for the selected
  block highlighted. The simulator and the Verilog are checked against each other tick for tick
  with Icarus Verilog in the test suite.
- **One-click FPGA builds** with Yosys and nextpnr compiled to WebAssembly (YoWASP), so the
  server needs no native toolchain. Supported boards: iCEBreaker, iCEstick, and Tang Nano 9K
  (beta).
- **Tutorials** with automatic checking: Blink an LED, Button, Counter, Traffic light and
  Reaction game. Progress is checked on the server by running the student's program in the
  simulator.
- **Accounts and sharing**: save projects, autosave, share to the Explore gallery, remix,
  profiles, and download/upload `.fabric.json` files. No account is needed to try it.
- **Classes**: teachers create a class with a join code, see each student's tutorial progress
  and open their projects.

## Quick start

You need Node.js 22 (20.19 or newer works).

```sh
npm install
npm run dev
```

Open <http://localhost:5173>. The API runs on port 3000 and stores its data in an embedded
PostgreSQL database (PGlite) under `.data/`, so there is nothing else to install.

To run the production build locally:

```sh
npm run build
npm start          # serves the app and API on http://localhost:3000
```

## Deploying

Fabric is a single Node.js service plus PostgreSQL. Three ready-made options:

- **Render**: `render.yaml` is a Blueprint that creates the web service and database.
- **Docker Compose**: `docker compose up --build` runs Fabric with PostgreSQL 16.
- **Any container host**: build the `Dockerfile` and set `DATABASE_URL`.

FPGA builds need about 1.7 GB of memory while they run, so give the service at least 2 GB.
See [docs/DEPLOY.md](docs/DEPLOY.md) for every setting.

## Repository layout

```
apps/
  server/        Fastify API, sessions, projects, gallery, classes, builds; serves the web app
  web/           React + Blockly editor and site
packages/
  core/          The block language: parser, FSM compiler, simulator, Verilog generator,
                 boards and tutorials (shared by the browser and the server)
  toolchain/     Yosys + nextpnr (WebAssembly) bitstream builds on worker threads
scripts/         dev runner and the browser end-to-end test
docs/            architecture, language reference, hardware and deployment guides
```

## Development

| Command                              | What it does                                               |
| ------------------------------------ | ---------------------------------------------------------- |
| `npm run dev`                        | API + web app with hot reload                              |
| `npm test`                           | All unit and integration tests (real FPGA builds included) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript                                        |
| `npm run format`                     | Prettier                                                   |
| `npm run build`                      | Production build of every package                          |
| `node scripts/e2e.mjs`               | Browser test against a running server (needs Chrome)       |
| `npm run db:generate`                | New migration after editing `apps/server/src/db/schema.ts` |

Install [Icarus Verilog](https://steveicarus.github.io/iverilog/) (`apt install iverilog`,
`brew install icarus-verilog`) to run the Verilog-versus-simulator checks; they are skipped
without it. Set `TEST_DATABASE_URL` to also run the server tests against a real PostgreSQL.

More reading:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how blocks become hardware, and how the pieces
  fit together
- [docs/LANGUAGE.md](docs/LANGUAGE.md): every block and exactly what it does in hardware
- [docs/HARDWARE.md](docs/HARDWARE.md): boards, pins, and flashing a bitstream
- [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md)

## Credits

Fabric stands on excellent open-source work:
[Blockly](https://github.com/google/blockly) (Apache-2.0),
[Yosys](https://github.com/YosysHQ/yosys), [nextpnr](https://github.com/YosysHQ/nextpnr) and
[Project IceStorm](https://github.com/YosysHQ/icestorm) (ISC), packaged for WebAssembly by
[YoWASP](https://yowasp.org/), [Apicula](https://github.com/YosysHQ/apicula) (MIT) for Gowin
chips, [Fastify](https://fastify.dev/), [Drizzle ORM](https://orm.drizzle.team/),
[PGlite](https://pglite.dev/) and [React](https://react.dev/).

Fabric's blocks are inspired by [Scratch](https://scratch.mit.edu/). Scratch is a project of
the Scratch Foundation in collaboration with the Lifelong Kindergarten Group at the MIT Media
Lab. Fabric is an independent project and is not affiliated with or endorsed by the Scratch
Foundation or MIT. Its blocks, colors and artwork are its own.

## License

[MIT](LICENSE)
