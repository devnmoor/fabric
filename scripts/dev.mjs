/**
 * `npm run dev`: starts the API server (port 3000, auto-restarts) and the web app with
 * hot reload (port 5173, proxies /api to the server). Open http://localhost:5173.
 */
import { spawn } from 'node:child_process';

const procs = [
  { name: 'server', color: 35, args: ['run', 'dev', '-w', '@fabric/server'] },
  { name: 'web', color: 36, args: ['run', 'dev', '-w', '@fabric/web'] },
].map(({ name, color, args }) => {
  const child = spawn('npm', args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1' },
  });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const forward = (stream, out) =>
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) if (line) out.write(prefix + line + '\n');
    });
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(`${prefix}exited with code ${code}`);
    shutdown(code ?? 0);
  });
  return child;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
