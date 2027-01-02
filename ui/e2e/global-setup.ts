import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const UI = resolve(__dirname, '..');
const REPO = resolve(UI, '..');

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => ok(port));
    });
  });
}

async function waitUntilUp(url: string, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the test server did not answer at ${url}`);
}

/**
 * Builds the server with the current web build embedded and starts it on a
 * spare port, with a temporary database and data folder and a fresh admin.
 * Everything is removed afterwards.
 */
export default async function globalSetup() {
  if (!existsSync(join(UI, 'dist', 'index.html'))) {
    throw new Error('No web build in ui/dist: run `npm run export:web` first.');
  }
  const dir = mkdtempSync(join(tmpdir(), 'immerle-e2e-'));
  const bin = join(dir, 'immerle');
  execFileSync('go', ['build', '-o', bin, './cmd/immerle'], { cwd: REPO, stdio: 'inherit' });
  mkdirSync(join(dir, 'music'));

  const port = await freePort();
  const admin = { username: 'admin', password: randomBytes(12).toString('hex') };
  // cwd is the temporary folder, so no .env from the checkout is picked up.
  const server = spawn(bin, [], {
    cwd: dir,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      NODE_ENV: 'production',
      PATH: process.env.PATH,
      HOME: dir,
      PORT: String(port),
      AUTH_SECRET: randomBytes(24).toString('hex'),
      ADMIN_USERNAME: admin.username,
      ADMIN_PASSWORD: admin.password,
      DATABASE_DSN: join(dir, 'immerle.db'),
      LIBRARY_DATA_DIR: join(dir, 'data'),
      LIBRARY_PATHS: join(dir, 'music'),
      RADIO_STATIONS_URL: '',
      LOG_LEVEL: 'warn',
    },
  });
  const stop = () => {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    await waitUntilUp(`http://127.0.0.1:${port}/api/v1/capabilities`, Date.now() + 60_000);
  } catch (e) {
    stop();
    throw e;
  }

  // Handed to the tests (Playwright passes the environment on to its workers).
  process.env.E2E_BASE_URL = `http://immerle.test:${port}`;
  process.env.E2E_ADMIN_USERNAME = admin.username;
  process.env.E2E_ADMIN_PASSWORD = admin.password;
  return stop;
}
