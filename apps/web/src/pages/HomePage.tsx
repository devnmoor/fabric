import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { BOARDS, TUTORIALS } from '@fabric/core';
import { api } from '../api/client';
import type { ProjectCard } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ProjectCardView } from '../components/ProjectCard';

function HeroBoard() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 256), 400);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="hero-board" aria-hidden="true">
      <div className="hero-blocks">
        <div className="hb hb-event">when ⚑ clicked</div>
        <div className="hb hb-var">set count to 0</div>
        <div className="hb hb-control">forever</div>
        <div className="hb hb-lights hb-in">show count on LEDs</div>
        <div className="hb hb-control hb-in">wait 0.4 seconds</div>
        <div className="hb hb-var hb-in">change count by 1</div>
      </div>
      <div className="hero-arrow">→</div>
      <div className="hero-chip">
        <div className="hero-leds">
          {[7, 6, 5, 4, 3, 2, 1, 0].map((i) => (
            <span
              key={i}
              className={`led ${(tick >> i) & 1 ? 'on' : ''}`}
              style={{ ['--led-hue' as string]: `${(i * 47) % 360}` }}
            />
          ))}
        </div>
        <div className="hero-chip-label">count = {tick}</div>
      </div>
    </div>
  );
}

export function HomePage() {
  const { user } = useAuth();
  const [recent, setRecent] = useState<ProjectCard[]>([]);
  useEffect(() => {
    api
      .get<{ items: ProjectCard[] }>('/api/gallery?limit=6')
      .then((r) => setRecent(r.items))
      .catch(() => setRecent([]));
  }, []);

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-text">
          <h1>
            Snap blocks.
            <br />
            Build <span className="accent">real hardware.</span>
          </h1>
          <p className="lead">
            Fabric looks and feels like Scratch, but your project becomes a real digital circuit.
            Watch it run on a virtual board, see the Verilog it turns into, and put it on an FPGA
            chip.
          </p>
          <div className="hero-actions">
            <Link className="btn btn-primary btn-large" to="/editor">
              Start creating
            </Link>
            <Link className="btn btn-secondary btn-large" to="/tutorials/blink">
              Try the first tutorial
            </Link>
          </div>
          {!user && (
            <p className="muted small">
              No account needed to try it. <Link to="/signup">Join</Link> to save projects, share
              them, and build for real boards.
            </p>
          )}
        </div>
        <HeroBoard />
      </section>

      <section className="steps-section">
        <div className="step-card">
          <span className="step-num">1</span>
          <h3>Snap blocks together</h3>
          <p>
            Events, loops, variables and lights, in the puzzle-piece blocks you already know from
            Scratch.
          </p>
        </div>
        <div className="step-card">
          <span className="step-num">2</span>
          <h3>Watch it run</h3>
          <p>
            The virtual board simulates your circuit one clock tick at a time. Running blocks glow.
          </p>
        </div>
        <div className="step-card">
          <span className="step-num">3</span>
          <h3>Put it on a chip</h3>
          <p>
            One click builds a real FPGA bitstream with open-source tools. Plug in a $25–70 board
            and flash it.
          </p>
        </div>
      </section>

      <section className="feature-grid">
        <div className="feature">
          <h3>Blocks that think like hardware</h3>
          <p>
            In Scratch, scripts take turns. On a chip, every script is its own circuit and they
            really run at the same time. Variables become registers, waits become counters, and each
            block is one state in a state machine.
          </p>
        </div>
        <div className="feature">
          <h3>See the real Verilog</h3>
          <p>
            Click any block to highlight the hardware it became. The generated Verilog is readable,
            commented, and tested tick for tick against the simulator.
          </p>
        </div>
        <div className="feature">
          <h3>Made for classrooms</h3>
          <p>
            Teachers create a class, students join with a code, and the dashboard shows who finished
            which tutorial. Every tutorial is checked automatically.
          </p>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Tutorials</h2>
          <Link to="/tutorials">See all</Link>
        </div>
        <div className="tutorial-grid">
          {TUTORIALS.map((t, i) => (
            <Link key={t.id} className="tutorial-card" to={`/tutorials/${t.id}`}>
              <span className="tutorial-num">{i + 1}</span>
              <h3>{t.title}</h3>
              <p className="muted small">{t.summary}</p>
            </Link>
          ))}
        </div>
      </section>

      {recent.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Recently shared</h2>
            <Link to="/explore">Explore</Link>
          </div>
          <div className="card-grid">
            {recent.map((p) => (
              <ProjectCardView key={p.id} project={p} />
            ))}
          </div>
        </section>
      )}

      <section className="boards-strip">
        <h2>Works with real boards</h2>
        <div className="boards-row">
          {Object.values(BOARDS).map((b) => (
            <div key={b.id} className="board-chip-card">
              <strong>
                {b.name} {b.experimental && <span className="badge">beta</span>}
              </strong>
              <span className="muted small">
                {b.chip} · ~${b.approxPriceUsd}
              </span>
            </div>
          ))}
        </div>
        <Link to="/hardware">How to flash a board →</Link>
      </section>
    </div>
  );
}
