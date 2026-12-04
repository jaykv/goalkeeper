import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { readConfig } from './config.ts';
import { discoverIntegrations, Kernel, missingEnv } from './kernel.ts';

const root = resolve(import.meta.dirname, '../../..');
const config = readConfig(process.env);
// Keep the token out of the environment agent processes inherit.
delete process.env.GOALKEEPER_TOKEN;

const integrations = await discoverIntegrations([join(root, 'integrations')]);
const kernel = new Kernel(integrations, config.dataDir);
await kernel.start();

const app = createApp(kernel, config.token, config.publicUrl?.host);
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use('/*', serveStatic({ root: dist }));
  app.get('/*', serveStatic({ path: join(dist, 'index.html') }));
}

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  const ui = process.env.GOALKEEPER_UI_URL ?? config.publicUrl?.origin ?? `http://127.0.0.1:${config.port}`;
  // A token you set is yours to keep; only a generated one is printed.
  console.log(config.tokenGiven ? `goalkeeper is running at ${ui}. Sign in with GOALKEEPER_TOKEN.` : `goalkeeper is running. Open ${ui}/#token=${config.token}`);
  for (const { manifest } of integrations) {
    const missing = missingEnv(manifest);
    if (missing.length) console.log(`  ${manifest.name}: not configured (${missing.join(', ')})`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void kernel.stop().then(() => process.exit(0)));
}
