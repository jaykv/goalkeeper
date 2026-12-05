/**
 * The app as a brand-new person first sees it: every integration on, nothing made yet. For checking
 * empty states by hand (`tsx test/vet/empty.ts 5398`); the scripted agent stands in for a model.
 */
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createServer } from 'vite';
import { createApp } from '../../packages/server/src/app.ts';
import { product } from '../helpers.ts';

const port = Number(process.argv[2] ?? 5398);
const token = 'vet-harness';
const { kernel } = await product(({ emit }) => emit({ type: 'text', text: 'Done.' }), { universes: true });

const api = serve({ fetch: createApp(kernel, token).fetch, port: 0, hostname: '127.0.0.1' }, async info => {
  process.env.VITE_GOALKEEPER_DEV_TOKEN = token;
  const vite = await createServer({
    configFile: resolve(import.meta.dirname, '../../packages/web/vite.config.ts'),
    server: { port, host: 'localhost', proxy: { '/api': { target: `http://127.0.0.1:${info.port}`, changeOrigin: true } } },
  });
  await vite.listen();
  console.log(`empty harness on ${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => (api.close(), void kernel.stop().then(() => process.exit(0))));
}
