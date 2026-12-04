import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { discoverPlugins, Kernel } from './kernel.ts';

const root = resolve(import.meta.dirname, '../../..');
const dataDir = process.env.GOALKEEPER_DATA ?? join(homedir(), '.goalkeeper');
const port = Number(process.env.GOALKEEPER_PORT ?? 4300);
const token = process.env.GOALKEEPER_TOKEN ?? randomBytes(24).toString('hex');
// Keep the token out of the environment agent processes inherit.
delete process.env.GOALKEEPER_TOKEN;

const kernel = new Kernel(await discoverPlugins([join(root, 'plugins')]), dataDir);
await kernel.start();

const app = createApp(kernel, token);
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use('/*', serveStatic({ root: dist }));
  app.get('/*', serveStatic({ path: join(dist, 'index.html') }));
}

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  const ui = process.env.GOALKEEPER_UI_URL ?? `http://127.0.0.1:${port}`;
  console.log(`goalkeeper is running. Open ${ui}/#token=${token}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void kernel.stop().then(() => process.exit(0)));
}
