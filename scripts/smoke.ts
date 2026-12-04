/**
 * `pnpm smoke`: the real server with a real model, end to end. It spends money, so it runs only when
 * you have given it credentials, and otherwise says so and stops. `pnpm test` never starts a model.
 *
 *   ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN   Claude Code (the `claude` CLI must be installed)
 *   GOALKEEPER_MASTRA_MODEL (and its key)          the Mastra agent, for example anthropic/claude-haiku-5-5
 *   GOALKEEPER_SMOKE=1                             Claude Code as the `claude` CLI is signed in
 *
 * GOALKEEPER_SMOKE_RUNNER picks one when several are possible; GOALKEEPER_CLAUDE_MODEL picks the
 * Claude model (a small one is plenty). Name steps to run only those: `pnpm smoke keeper-screen`.
 * Each step starts from the same fresh data folder and repository; nothing of yours is touched.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session as Base, SessionEvent } from '@goalkeeper/sdk';
import { gitRepo, root, tmp, until } from '../test/helpers.ts';
import { discoverIntegrations } from '../packages/server/src/kernel.ts';
import { Universes } from '../packages/server/src/universes.ts';

type Session = Base & { events?: SessionEvent[] };

const wanted = (process.env.GOALKEEPER_SMOKE_RUNNER ?? '').trim();
const runnerFor = (): string | undefined => {
  if (wanted) return wanted;
  if (process.env.GOALKEEPER_MASTRA_MODEL) return 'mastra';
  if (process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.GOALKEEPER_SMOKE === '1') return 'claude-code';
  return undefined;
};
const runner = runnerFor();
if (!runner) {
  console.log('Smoke run skipped: no model credentials. See scripts/smoke.ts for what to set.');
  process.exit(0);
}

const data = tmp();
const host = new Universes(await discoverIntegrations([join(root, 'integrations')]), data);
await host.start();
const call = <T = any>(method: string, path: string, body?: unknown) => {
  const url = new URL(path, 'http://x');
  return host.handle(method, url.pathname, Object.fromEntries(url.searchParams), body) as Promise<T>;
};

const runners = await call<{ id: string; unavailable: string | null }[]>('GET', '/runners');
const chosen = runners.find(r => r.id === runner);
if (!chosen || chosen.unavailable) {
  console.log(`Smoke run skipped: the ${runner} runner is ${chosen ? `unavailable (${chosen.unavailable})` : 'not installed'}. Runners: ${runners.map(r => r.id).join(', ')}`);
  await host.stop();
  process.exit(0);
}
console.log(`Smoke run with ${runner}, data in ${data}`);

const MINUTES = Number(process.env.GOALKEEPER_SMOKE_MINUTES ?? 5);
const repo = await call<{ id: string }>('POST', '/repos', { path: gitRepo() });

/** Until the agent stops: done, waiting for you, or failed. */
async function settled(id: string): Promise<Session> {
  const deadline = Date.now() + MINUTES * 60_000;
  for (;;) {
    const session = await call<Session>('GET', `/sessions/${id}`);
    if (session.status !== 'working') return session;
    if (Date.now() > deadline) throw new Error(`Still working after ${MINUTES} minutes`);
    await new Promise(r => setTimeout(r, 1000));
  }
}

const said = (session: Session) =>
  (session.events ?? [])
    .filter(e => e.type === 'text' || e.type === 'error')
    .map(e => `${e.type}: ${'text' in e ? e.text : ''}`)
    .join('\n')
    .slice(-1500);

function check(condition: unknown, what: string, session?: Session): asserts condition {
  if (!condition) throw new Error(`${what}${session ? `\n--- what the agent said ---\n${said(session)}` : ''}`);
}

/** Ask Keeper in a fresh conversation, then apply its one proposal. */
async function askKeeper(text: string) {
  const started = await call<Session>('POST', '/helper/messages', { text, fresh: true, runner });
  const session = await settled(started.id);
  const proposals = await call<any[]>('GET', `/helper/proposals?session=${session.id}`);
  check(proposals.length, 'Keeper proposed nothing', session);
  const proposal = proposals.at(-1);
  await call('POST', `/helper/proposals/${proposal.id}`, { apply: true });
  const applied = await until(async () => {
    const now = (await call<any[]>('GET', `/helper/proposals?session=${session.id}`)).find(p => p.id === proposal.id);
    return !now.results?.some((r: string) => r.startsWith('Applying')) && now;
  });
  return { session, proposal: applied };
}

const steps: Record<string, () => Promise<string>> = {
  async session() {
    const created = await call<Session>('POST', '/sessions', { repoId: repo.id, runner, prompt: 'Create a file named hello.txt whose whole content is the single line: hello from goalkeeper' });
    const session = await settled(created.id);
    check(session.status === 'complete', `The session ended ${session.status}`, session);
    const file = join(session.workdir, 'hello.txt');
    check(existsSync(file) && readFileSync(file, 'utf8').includes('hello from goalkeeper'), 'hello.txt is missing or wrong', session);
    return `${session.events?.length ?? 0} events, hello.txt written`;
  },

  async panel() {
    const created = await call<Session>('POST', '/sessions', {
      repoId: repo.id,
      runner,
      prompt: 'Use your ui_show tool to draw a panel named "status" holding one Stat with label "Tests" and value "12". Then stop.',
    });
    const session = await settled(created.id);
    const panels = await call<any[]>('GET', `/sessions/${session.id}/panels`);
    check(panels.length, 'No panel was drawn', session);
    return `drew ${panels.map(p => p.name).join(', ')}`;
  },

  async 'keeper-change'() {
    const { session, proposal } = await askKeeper('Add a principle whose text is exactly: Say how you know.');
    check(proposal.results.every((r: string) => r.startsWith('Done')), `Applying failed: ${proposal.results.join('; ')}`, session);
    const principles = await call<{ text: string }[]>('GET', '/principles');
    check(principles.some(p => /how you know/i.test(p.text)), 'The principle is not there', session);
    return `proposed ${proposal.changes.map((c: any) => c.does).join('; ')}`;
  },

  async 'keeper-screen'() {
    const { session, proposal } = await askKeeper(
      'Write a new integration with id "smoke-tally", named Smoke tally, that adds one screen with id "count" labelled "Count". The screen shows a Card titled "Deploys" holding one Stat labelled "This week" with value "3".',
    );
    const change = proposal.changes.find((c: any) => c.kind === 'new-integration');
    check(change, 'Keeper did not propose a new integration', session);
    check(proposal.results.every((r: string) => r.startsWith('Done')), `Applying failed: ${proposal.results.join('; ')}`, session);
    await host.setEnabled(change.id, true);
    const screens = await call<{ integration: string; id: string }[]>('GET', '/screens');
    const screen = screens.find(s => s.integration === change.id);
    check(screen, `It declared no screen: ${JSON.stringify(change.screens)}`, session);
    const drawn = await call<{ spec: { elements: Record<string, { type: string; props: any }> } }>('GET', `/screens/${screen.integration}/${screen.id}`);
    const stat = Object.values(drawn.spec.elements).find(e => e.type === 'Stat');
    check(stat && String(stat.props.value) === '3', `The screen did not show the Stat: ${JSON.stringify(drawn.spec)}`, session);
    return `screen ${screen.integration}/${screen.id} drawn`;
  },
};

const only = process.argv.slice(2);
const unknown = only.filter(name => !steps[name]);
if (unknown.length) throw new Error(`No step ${unknown.join(', ')}. Steps: ${Object.keys(steps).join(', ')}`);
let failed = 0;
for (const [name, step] of Object.entries(steps)) {
  if (only.length && !only.includes(name)) continue;
  const started = Date.now();
  try {
    const note = await step();
    console.log(`✓ ${name} (${Math.round((Date.now() - started) / 1000)}s): ${note}`);
  } catch (error) {
    failed++;
    console.log(`✗ ${name} (${Math.round((Date.now() - started) / 1000)}s): ${(error as Error).message}`);
  }
}
await host.stop();
console.log(failed ? `${failed} failed. Data kept in ${data}` : 'All passed.');
process.exit(failed ? 1 : 0);
