/**
 * The app as a new person meets it: the real server and integrations, an empty data folder and a
 * scripted agent in place of a model. Nothing is seeded, so the first-run guide shows. Nothing here ships.
 *   tsx test/vet/fresh.ts [port]   (prints the path of a git repository to add; GK_DATA=<dir> reopens one)
 */
import { serve } from '@hono/node-server';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { createApp } from '../../packages/server/src/app.ts';
import { gitRepo, product } from '../helpers.ts';

const port = Number(process.argv[2] ?? 5398);
const token = 'vet-fresh';

const { kernel, data } = await product(async ({ session, prompt, emit }) => {
  if (session.mode === 'lead') {
    emit({ type: 'text', text: `Looked around.\n\`\`\`json\n${JSON.stringify({
      report: 'The repository has no tests yet.',
      delegate: [{ title: 'Add a first test', task: 'Add one', expectation: 'pnpm test runs one test' }],
      decisions: [{ title: 'Which test runner?', detail: 'Decides the tooling.', options: [{ label: 'vitest', recommended: true }, { label: 'node:test' }] }],
    })}\n\`\`\`` });
    return;
  }
  if (session.mode === 'dream') {
    emit({ type: 'text', text: '```json\n{"journal":"Quiet day.","notes":[],"insights":[]}\n```' });
    return;
  }
  // Say "crash" to see what a failing session sets off.
  if (/crash/i.test(prompt) && session.mode === 'normal' && !session.title.startsWith('Look into')) throw new Error('The agent ran out of memory');
  if (session.workdir) writeFileSync(join(session.workdir, 'touched'), `${prompt.slice(0, 40)}\n`);
  emit({ type: 'step', verb: 'Ran', target: 'npm test', output: '1 passed' });
  emit({ type: 'text', text: 'Done. 1 test passes.' });
  return { inputTokens: 1000, outputTokens: 200, costUsd: 0.01 };
}, { universes: true, extras: false, ...(process.env.GK_DATA && { data: process.env.GK_DATA }) });

const repo = gitRepo();
console.log(`data ${data}\nrepo ${repo}`);

serve({ fetch: createApp(kernel, token).fetch, port: 0, hostname: '127.0.0.1' }, async info => {
  process.env.VITE_GOALKEEPER_DEV_TOKEN = token;
  const vite = await createServer({
    configFile: resolve(import.meta.dirname, '../../packages/web/vite.config.ts'),
    server: { port, host: 'localhost', proxy: { '/api': { target: `http://127.0.0.1:${info.port}`, changeOrigin: true } } },
  });
  await vite.listen();
  console.log(`fresh app on ${port} (api ${info.port})`);
});
