import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { BOARDS, TUTORIALS } from '@fabric/core';
import { api, errorMessage } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Spinner } from '../components/Layout';

export function TutorialsPage() {
  const { user } = useAuth();
  const [done, setDone] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!user) return;
    api
      .get<{ items: { tutorialId: string }[] }>('/api/progress')
      .then((r) => setDone(new Set(r.items.map((i) => i.tutorialId))))
      .catch(() => undefined);
  }, [user]);
  return (
    <div>
      <h1>Tutorials</h1>
      <p className="lead">
        Five short projects, from blinking a light to a reaction-time game. Each one is checked
        automatically.
      </p>
      <div className="tutorial-list">
        {TUTORIALS.map((t, i) => (
          <Link key={t.id} to={`/tutorials/${t.id}`} className="tutorial-row">
            <span className={`tutorial-num ${done.has(t.id) ? 'done' : ''}`}>
              {done.has(t.id) ? '✓' : i + 1}
            </span>
            <div>
              <h3>{t.title}</h3>
              <p className="muted">{t.summary}</p>
              <p className="small concept-line">{t.concept}</p>
            </div>
          </Link>
        ))}
      </div>
      {!user && (
        <p className="muted">
          <Link to="/signup">Make an account</Link> to keep track of the tutorials you finish.
        </p>
      )}
    </div>
  );
}

export function HardwarePage() {
  return (
    <div className="prose">
      <h1>Hardware guide</h1>
      <p className="lead">
        Everything in Fabric runs in the simulator. When you want the real thing, Fabric builds a
        bitstream (the file that configures an FPGA chip) using the open-source Yosys and nextpnr
        tools.
      </p>

      <h2>Boards</h2>
      <div className="table-wrap">
        <table className="progress-table">
          <thead>
            <tr>
              <th>Board</th>
              <th>Chip</th>
              <th>Clock</th>
              <th>LEDs</th>
              <th>Buttons</th>
              <th>Approx. price</th>
              <th>Flash with</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(BOARDS).map((b) => (
              <tr key={b.id}>
                <td>
                  <a href={b.infoUrl} target="_blank" rel="noreferrer">
                    {b.name}
                  </a>{' '}
                  {b.experimental && <span className="badge">beta</span>}
                </td>
                <td>{b.chip}</td>
                <td>{b.clockHz / 1e6} MHz</td>
                <td>{b.leds.length}</td>
                <td>{b.buttons.length}</td>
                <td>${b.approxPriceUsd}</td>
                <td>
                  <code>
                    {b.flashCommands[0]?.command.replace('{file}', `fabric${b.bitstreamExtension}`)}
                  </code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        The virtual board has 8 LEDs, 4 buttons, 4 switches and a 4-digit display. On a real board,
        Fabric's LED 0 is the board's first LED, and so on. If your project uses something the board
        doesn't have, the Build tab tells you.
      </p>

      <h2>Flashing a board</h2>
      <ol>
        <li>
          Open your project and go to the <strong>Build</strong> tab. Pick your board and click
          Build.
        </li>
        <li>Download the bitstream file.</li>
        <li>
          Install <a href="https://github.com/trabucayre/openFPGALoader">openFPGALoader</a> (works
          with every board here) or <code>iceprog</code> for the iCE40 boards.
        </li>
        <li>Plug the board in with USB and run the command shown in the Build tab.</li>
      </ol>

      <h2>How your blocks become hardware</h2>
      <div className="table-wrap">
        <table className="progress-table">
          <thead>
            <tr>
              <th>Blocks</th>
              <th>Hardware</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>A script (a "when" block and everything under it)</td>
              <td>
                A state machine. All scripts run at the same time, each in its own piece of the
                chip.
              </td>
            </tr>
            <tr>
              <td>Each block in a script</td>
              <td>One state. Most blocks take one clock tick.</td>
            </tr>
            <tr>
              <td>Variable</td>
              <td>
                A register with the number of bits you chose. Going past the biggest number wraps
                around to 0.
              </td>
            </tr>
            <tr>
              <td>wait 1 seconds</td>
              <td>A counter that counts clock ticks (12 million of them on a 12 MHz board).</td>
            </tr>
            <tr>
              <td>repeat (10)</td>
              <td>A counter that counts down each time the loop runs.</td>
            </tr>
            <tr>
              <td>+, −, &lt;, =, &gt;, and, or, not</td>
              <td>Adders, comparators and logic gates: done in the same tick.</td>
            </tr>
            <tr>
              <td>×, ÷, mod (of two changing numbers)</td>
              <td>A small math unit that works one bit per tick: 33 ticks per operation.</td>
            </tr>
            <tr>
              <td>button pressed?</td>
              <td>The pin, through a synchronizer and a 10 ms debouncer.</td>
            </tr>
            <tr>
              <td>pick random</td>
              <td>A 16-bit linear-feedback shift register that changes every tick.</td>
            </tr>
            <tr>
              <td>broadcast / when I receive</td>
              <td>A one-tick pulse that starts (or restarts) the receiving scripts.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        When two scripts change the same thing on the same clock tick, the script lower on the
        screen wins. The Problems tab points out places where that can happen.
      </p>
      <p>
        <Link to="/editor">Open the editor</Link> or <Link to="/tutorials">start a tutorial</Link>.
      </p>
    </div>
  );
}

export function SettingsPage() {
  const { user, loading, setUser } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => setDisplayName(user?.displayName ?? ''), [user]);
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: '/settings' }} replace />;

  return (
    <div className="narrow">
      <h1>Settings</h1>
      {message && <div className="note">{message}</div>}
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await api.patch<{ user: User }>('/api/auth/me', { displayName });
            setUser(r.user);
            setMessage('Saved.');
          } catch (err) {
            setMessage(errorMessage(err));
          }
        }}
      >
        <h2>Profile</h2>
        <label className="field">
          <span>Display name</span>
          <input
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={40}
            required
          />
        </label>
        <p className="muted small">
          Username: @{user.username} · {user.role === 'teacher' ? 'Teacher' : 'Student'} account
        </p>
        <button className="btn btn-primary">Save</button>
      </form>

      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.patch('/api/auth/me', { currentPassword, newPassword });
            setCurrentPassword('');
            setNewPassword('');
            setMessage('Password changed. Other devices were logged out.');
          } catch (err) {
            setMessage(errorMessage(err));
          }
        }}
      >
        <h2>Change password</h2>
        <label className="field">
          <span>Current password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>New password</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
        </label>
        <button className="btn btn-primary">Change password</button>
      </form>

      <form
        className="panel danger-zone"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.delete('/api/auth/me', { password: deletePassword });
            setUser(null);
            navigate('/');
          } catch (err) {
            setMessage(errorMessage(err));
          }
        }}
      >
        <h2>Delete account</h2>
        <p className="muted">
          This deletes your account and all your projects. It can't be undone.
        </p>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
            required
          />
        </label>
        <button className="btn btn-danger">Delete my account</button>
      </form>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="empty">
      <h1>Page not found</h1>
      <p>That page doesn't exist.</p>
      <Link className="btn btn-primary" to="/">
        Go home
      </Link>
    </div>
  );
}
