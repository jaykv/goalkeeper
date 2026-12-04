/** Runs the server and the Vite dev server together. */
import { spawn } from 'node:child_process';

const env = { ...process.env, GOALKEEPER_UI_URL: 'http://127.0.0.1:5300' };
const children = [
  spawn('pnpm', ['exec', 'tsx', 'packages/server/src/main.ts'], { stdio: 'inherit', env }),
  spawn('pnpm', ['exec', 'vite', '--config', 'packages/web/vite.config.ts'], { stdio: 'inherit', env }),
];
const stop = () => children.forEach(child => child.kill('SIGTERM'));
for (const child of children) child.on('exit', stop);
process.on('SIGINT', stop);
