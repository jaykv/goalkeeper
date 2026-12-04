import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { readConfig } from './config.ts';
import { discoverIntegrations } from './kernel.ts';
import { Universes } from './universes.ts';

const root = resolve(import.meta.dirname, '../../..');
const config = readConfig(process.env);
// Keep the token out of the environment agent processes inherit.
delete process.env.GOALKEEPER_TOKEN;

const kernel = new Universes(await discoverIntegrations([join(root, 'integrations')]), config.dataDir);
await kernel.start();

const app = createApp(kernel, config.token, config.publicUrl?.host);
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use('/*', serveStatic({ root: dist }));
  app.get('/*', serveStatic({ path: join(dist, 'index.html') }));
}

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, async () => {
  const ui = process.env.GOALKEEPER_UI_URL ?? config.publicUrl?.origin ?? `http://127.0.0.1:${config.port}`;
  // A token you set is yours to keep; only a generated one is printed.
  console.log(config.tokenGiven ? `goalkeeper is running at ${ui}. Sign in with GOALKEEPER_TOKEN.` : `goalkeeper is running. Open ${ui}/#token=${config.token}`);
  for (const { name, missing } of await kernel.catalogue()) {
    if (missing.length) console.log(`  ${name}: not configured (${missing.join(', ')})`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void kernel.stop().then(() => process.exit(0)));
}
