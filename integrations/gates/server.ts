import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ChangeHook } from '../bots/api.ts';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { type Hidden, hiddenFrom, privateSandbox, ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';
import { StoreService, type Store } from '../store/api.ts';
import { GatesService, LAYERS, summary, type Gate, type GateResult, type GateRun, type Gates, type Layer, type LiveGates } from './api.ts';
import { health } from './health.ts';
import { card, flakes, OPTIONS, prompt, shouldAsk, type FlakyAsk } from './flaky.ts';
import { learn } from './learn.ts';
import { mutationGates } from './scheduled.ts';
import { suggest } from './suggest.ts';

/** Rounds of "here is what failed, fix it" before a change is held back. Cheap: no model judges. */
const REVISIONS = 2;
export { summary };
const TAIL = 4000;

type Runner = (command: string, workdir: string) => Promise<{ exitCode: number; output: string }>;

/** Runs a command in the sandbox, because the copy it runs in holds code an agent wrote. */
const sandboxed =
  (hidden?: Hidden, timeout = 15 * 60_000): Runner =>
  async (command, workdir) => {
    const sandbox = await privateSandbox({ workingDirectory: workdir, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', CI: '1' } }, hidden);
    await sandbox._start();
    try {
      const run = await sandbox.executeCommand!('sh', ['-c', command], { timeout });
      return { exitCode: run.success ? 0 : (run.exitCode ?? 1), output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
    } finally {
      await sandbox.destroy?.();
    }
  };

/** What the agent is sent when its change fails: the failures, and the one thing it may not do. */
const feedback = (failed: GateResult[], gates: Gate[]) =>
  [
    `Your change fails ${failed.length === 1 ? 'one of the codebase’s own gates' : `${failed.length} of the codebase’s own gates`}. These are commands, not opinions: fix the code until they pass.`,
    'Do not edit, skip, weaken or delete a gate, a test or a lint rule to get them green; if one is wrong, leave it and say why in your reply.',
    ...failed.map(r => `## ${r.name}: \`${gates.find(g => g.id === r.gateId)?.command}\` (exit ${r.exitCode})\n\`\`\`\n${r.output.slice(-TAIL)}\n\`\`\``),
  ].join('\n\n');

function createGates(store: Store, runner: Runner, onFlaky?: (gate: Gate, result: GateResult) => void): Gates & { runOne: (gate: Gate, workdir: string) => Promise<GateResult> } {
  const gates = store.collection<Gate>('gates');
  const runs = store.collection<GateRun>('gate-runs');
  const once = async (gate: Gate, workdir: string): Promise<GateResult> => {
    const started = Date.now();
    try {
      const { exitCode, output } = await runner(gate.command, workdir);
      return { gateId: gate.id, name: gate.name, passed: exitCode === 0, exitCode, output: output.slice(-TAIL), ms: Date.now() - started };
    } catch (error) {
      return { gateId: gate.id, name: gate.name, passed: false, exitCode: -1, output: error instanceof Error ? error.message : String(error), ms: Date.now() - started };
    }
  };
  // A failure is tried once more on the same code. If it passes then, the change was fine and the
  // gate is flaky: the change goes on, and the gate is marked so a person sees it before they learn
  // to shrug at red.
  const runOne = async (gate: Gate, workdir: string): Promise<GateResult> => {
    const first = await once(gate, workdir);
    if (first.passed) return first;
    const again = await once(gate, workdir);
    if (!again.passed) return { ...first, ms: first.ms + again.ms };
    // Keeps what the failing try printed: that is the clue to why it flakes.
    const flaky = { ...again, output: `First try failed (exit ${first.exitCode}):\n${first.output}`.slice(-TAIL), ms: first.ms + again.ms, flaky: true };
    if (gate.repoId) onFlaky?.(gate, flaky);
    return flaky;
  };
  const live = new Map<string, LiveGates>();
  const list = (repoId?: string) => gates.all().filter(g => !repoId || g.repoId === repoId).sort((a, b) => a.createdAt - b.createdAt);
  return {
    list,
    runOne,
    // One at a time: gates often share caches and ports, and the first failure is the most useful.
    async run(repoId, workdir, sessionId) {
      const results: GateResult[] = [];
      const own = list(repoId);
      try {
        for (const gate of own) {
          if (sessionId) live.set(sessionId, { running: gate.name, startedAt: Date.now(), done: [...results], total: own.length });
          results.push(await runOne(gate, workdir));
        }
      } finally {
        if (sessionId) live.delete(sessionId);
      }
      return results;
    },
    live: sessionId => live.get(sessionId),
    runs: () => runs.all().sort((a, b) => b.createdAt - a.createdAt),
    command: (name, command, workdir) => runOne({ id: name, repoId: '', name, layer: 'tests', command, createdAt: 0 }, workdir),
  };
}

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const repos = ctx.use(ReposService);
  const sessions = ctx.use(SessionsService);
  const run = sandboxed(hiddenFrom(ctx.privatePaths));
  const inbox = ctx.optional(InboxService);
  const asked = store.collection<FlakyAsk>('gates.flaky');
  // Raised after the run is recorded, so the card counts this run too.
  const flaky = (gate: Gate, result: GateResult) =>
    setTimeout(() => {
      if (!inbox || !gates.get(gate.id)) return;
      const open = (id: string) => inbox.list().some(d => d.id === id && d.status === 'open');
      if (!shouldAsk(asked.get(gate.id), open)) return;
      let name = gate.repoId;
      try {
        name = repos.get(gate.repoId).name;
      } catch {}
      const decision = inbox.add(card(gate, result, name, flakes(gate.id, service.runs())));
      asked.put({ id: gate.id, decisionId: decision.id });
    }, 0);
  const service = createGates(store, run, flaky);
  const gates = store.collection<Gate>('gates');
  const runs = store.collection<GateRun>('gate-runs');

  ctx.after(ResolveHook, decision => {
    const ask = asked.all().find(a => a.decisionId === decision.id);
    const said = decision.resolution?.trim() ?? '';
    // Dismissed counts as "Leave it"; anything the person wrote is what the agent is told to do.
    const picked = OPTIONS.find(o => o.id === said)?.id ?? (said && said !== 'dismiss' ? 'other' : 'leave');
    if (!ask || ask.answer) return;
    const gate = gates.get(ask.id);
    let sessionId: string | undefined;
    if (gate && picked !== 'leave') {
      const output = decision.evidence.find(e => e.label === 'First try')?.value ?? '';
      const title = picked === 'fix-gate' ? 'Fix flaky gate' : picked === 'fix-code' ? 'Fix flaky code' : 'Flaky gate';
      sessionId = sessions.create({
        prompt: prompt(gate, picked === 'other' ? { words: said.slice(0, 2000) } : picked, output),
        shown: picked === 'fix-gate' ? `Make the gate “${gate.name}” stop flaking` : picked === 'fix-code' ? `Fix the code “${gate.name}” sometimes fails on` : said.slice(0, 2000),
        title: `${title}: ${gate.name}`,
        repoId: gate.repoId,
        person: true,
      }).id;
    }
    asked.put({ ...ask, answer: picked, answeredAt: Date.now(), ...(sessionId && { sessionId }) });
  });
  ctx.provide(GatesService, service);
  // Mutation testing takes long enough that it gets hours, not minutes.
  mutationGates(ctx, { store, repos, sessions, ...(inbox && { inbox }), run: sandboxed(hiddenFrom(ctx.privatePaths), 3 * 60 * 60_000) });

  // Every agent working in a repository with gates is told them up front, so it can run them
  // itself while it works: the fastest loop is the one that never leaves the agent's copy.
  sessions.addContext(session => {
    const own = service.list(session.repoId);
    if (!own.length) return '';
    return [
      'This codebase checks itself. Before you finish, run its gates in your copy and make them pass; a change that fails them is not offered to anyone for merging:',
      ...own.map(g => `- ${g.name}: \`${g.command}\``),
      'Prefer making the right thing checkable (a type, a lint rule, a test) over a rule an agent has to remember.',
    ].join('\n');
  }, 'Gates');

  // Runs first: a command is cheaper and surer than a reviewer, so a reviewer only sees code that passes.
  ctx.before(
    ChangeHook,
    async change => {
      const own = service.list(change.session.repoId);
      if (!own.length) return { ...change, evidence: [...change.evidence, { label: 'Gates', value: 'none set for this repository' }] };
      let results = await service.run(change.session.repoId, change.session.workdir, change.session.id);
      let revisions = 0;
      const earlier: GateResult[][] = [];
      while (results.some(r => !r.passed) && revisions < REVISIONS) {
        earlier.push(results);
        sessions.send(change.session.id, feedback(results.filter(r => !r.passed), own));
        await sessions.settled(change.session.id);
        revisions++;
        results = await service.run(change.session.repoId, change.session.workdir, change.session.id);
      }
      const passed = results.every(r => r.passed);
      runs.put({ id: randomUUID(), sessionId: change.session.id, repoId: change.session.repoId, botId: change.bot.id, revisions, results, ...(earlier.length && { earlier }), passed, createdAt: Date.now() });
      const evidence = [...change.evidence, { label: 'Gates', value: summary(results, revisions) }];
      if (passed) return { ...change, evidence };
      const failed = results.filter(r => !r.passed);
      return { ...change, evidence, held: `It still fails the codebase’s own gates after ${revisions} ${revisions === 1 ? 'try' : 'tries'} to fix it: ${failed.map(r => r.name).join(', ')}.` };
    },
    { priority: -20, limitMs: 3 * 60 * 60_000 },
  );

  ctx.route('GET', '/gates', ({ query }) => ({ gates: service.list(query.repoId || undefined), layers: LAYERS }));
  // How each gate has behaved lately: how often it passes, how long it takes, and when it was flaky.
  ctx.route('GET', '/gates/health', ({ query }) => health(service.list(query.repoId || undefined), service.runs(), Date.now(), Number(query.days) || undefined));
  ctx.route('GET', '/gates/runs', ({ query }) => service.runs().filter(r => !query.repoId || r.repoId === query.repoId).slice(0, 50));
  ctx.route('GET', '/gates/suggest/:repoId', ({ params }) => {
    const repo = repos.get(params.repoId!);
    const have = new Set(service.list(repo.id).map(g => g.command));
    return suggest(repo.path).filter(s => !have.has(s.command));
  });
  // What agents did here, read for guardrails: checks they kept running that are not gates yet,
  // and the files that decide what passes, which they kept changing.
  ctx.route('GET', '/gates/learn/:repoId', ({ params }) => {
    const repo = repos.get(params.repoId!);
    const traces = sessions
      .list()
      .filter(s => s.repoId === repo.id && !s.hidden)
      .slice(-200)
      .map(s => ({ workdir: s.workdir, events: sessions.events(s.id) }));
    return { sessions: traces.length, ...learn(traces, service.list(repo.id).map(g => g.command)) };
  });
  ctx.route('POST', '/gates', ({ body }) => {
    const repoId = requireString(body, 'repoId');
    repos.get(repoId);
    const layer = (Object.keys(LAYERS) as Layer[]).find(l => l === body.layer) ?? 'tests';
    const command = requireString(body, 'command').trim();
    if (service.list(repoId).some(g => g.command === command)) throw new HttpError(409, 'That command is already a gate here');
    return gates.put({ id: randomUUID(), repoId, name: String(body.name ?? '').trim() || command, layer, command, createdAt: Date.now() });
  });
  // Before a person merges a session by hand: its change, run through the gates in its own copy.
  // Nothing is held back here; the answer goes next to the Merge button for the person to weigh.
  ctx.route('POST', '/gates/session/:id', async ({ params }) => {
    const s = sessions.get(params.id!);
    if (s.status === 'working') throw new HttpError(409, 'Wait for the session to finish');
    const own = service.list(s.repoId);
    if (!own.length) return { gates: 0, passed: true, results: [] };
    const results = await service.run(s.repoId, s.workdir, s.id);
    const passed = results.every(r => r.passed);
    runs.put({ id: randomUUID(), sessionId: s.id, repoId: s.repoId, botId: s.botId, revisions: 0, results, passed, createdAt: Date.now() });
    return { gates: own.length, passed, results, summary: summary(results, 0) };
  });
  ctx.route('DELETE', '/gates/:id', ({ params }) => {
    if (!gates.get(params.id!)) throw new HttpError(404, 'No such gate');
    gates.delete(params.id!);
  });
  // Tries one on the repository as it is now, in a fresh copy, so a person knows it passes
  // before every change has to.
  ctx.route('POST', '/gates/:id/try', async ({ params }) => {
    const gate = gates.get(params.id!);
    if (!gate) throw new HttpError(404, 'No such gate');
    const copy = repos.createCopy(gate.repoId, randomUUID());
    try {
      await repos.prepare(gate.repoId, copy.workdir);
      return await service.runOne(gate, copy.workdir);
    } finally {
      repos.removeCopy(copy.workdir);
    }
  });
};

export default setup;
