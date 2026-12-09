/**
 * Mutation gates on their schedule: each one runs in a fresh copy of its repository when due, one
 * at a time, records the score, and raises one Needs you card for what the tests missed.
 */
import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import type { Inbox } from '../needs-you/api.ts';
import { ResolveHook } from '../needs-you/api.ts';
import type { Repos } from '../repos/api.ts';
import type { Sessions } from '../sessions/api.ts';
import type { Store } from '../store/api.ts';
import type { MutationGate, MutationRun, MutationTool } from './api.ts';
import { detectMutation, due, key, MUTATION_OPTIONS, mutationCard, mutationPrompt, parseMutation, shouldAskMutation, type MutationAsk } from './mutation.ts';

type Ctx = Parameters<ServerSetup>[0];
type Runner = (command: string, workdir: string) => Promise<{ exitCode: number; output: string }>;

const TOOLS: MutationTool[] = ['stryker', 'mutmut', 'cargo-mutants', 'go-mutesting'];
const TAIL = 4000;

export function mutationGates(ctx: Ctx, deps: { store: Store; repos: Repos; sessions: Sessions; inbox?: Inbox; run: Runner }) {
  const { store, repos, sessions, inbox, run } = deps;
  const gates = store.collection<MutationGate>('gates.mutation');
  const runs = store.collection<MutationRun>('gates.mutation-runs');
  const asked = store.collection<MutationAsk>('gates.mutation-asks');
  const running = new Set<string>();
  const list = (repoId?: string) => gates.all().filter(g => !repoId || g.repoId === repoId).sort((a, b) => a.createdAt - b.createdAt);
  const history = (repoId?: string) => runs.all().filter(r => !repoId || r.repoId === repoId).sort((a, b) => a.createdAt - b.createdAt);
  const repoName = (id: string) => {
    try {
      return repos.get(id).name;
    } catch {
      return id;
    }
  };

  const ask = (gate: MutationGate, result: MutationRun) => {
    if (!inbox || result.error) return;
    const open = (id: string) => inbox.list().some(d => d.id === id && d.status === 'open');
    if (!shouldAskMutation(asked.get(gate.id), result.survivors, open)) return;
    const decision = inbox.add(mutationCard(result, repoName(gate.repoId)));
    asked.put({ id: gate.id, decisionId: decision.id, seen: result.survivors.map(key) });
  };

  const runGate = async (gate: MutationGate): Promise<MutationRun> => {
    running.add(gate.id);
    gates.put({ ...gate, lastRunAt: Date.now() });
    const started = Date.now();
    const copy = repos.createCopy(gate.repoId, randomUUID());
    let result: MutationRun;
    try {
      await repos.prepare(gate.repoId, copy.workdir);
      const { exitCode, output } = await run(gate.command, copy.workdir);
      try {
        const t = parseMutation(gate.tool, output, copy.workdir);
        // Exit codes differ by tool (cargo-mutants exits 2 when it missed some), so nothing found is the failure.
        result = { id: randomUUID(), gateId: gate.id, repoId: gate.repoId, tool: gate.tool, createdAt: started, ms: Date.now() - started, ...t, ...(!t.total && { error: `Nothing was planted (exit ${exitCode}).\n${output.slice(-TAIL)}` }) };
      } catch (error) {
        result = { id: randomUUID(), gateId: gate.id, repoId: gate.repoId, tool: gate.tool, createdAt: started, ms: Date.now() - started, killed: 0, survived: 0, total: 0, survivors: [], error: `${error instanceof Error ? error.message : String(error)} (exit ${exitCode})\n${output.slice(-TAIL)}` };
      }
    } catch (error) {
      result = { id: randomUUID(), gateId: gate.id, repoId: gate.repoId, tool: gate.tool, createdAt: started, ms: Date.now() - started, killed: 0, survived: 0, total: 0, survivors: [], error: error instanceof Error ? error.message : String(error) };
    } finally {
      repos.removeCopy(copy.workdir);
      running.delete(gate.id);
    }
    if (!gates.get(gate.id)) return result;
    runs.put(result);
    ask(gate, result);
    return result;
  };

  // One at a time, checked every ten minutes: these take a long while and use every core.
  let busy = false;
  const tick = async () => {
    if (busy) return;
    const next = list().find(g => due(g));
    if (!next) return;
    busy = true;
    try {
      await runGate(next);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick().catch(error => console.error('Mutation gate:', error)), 10 * 60_000);
  ctx.onDispose(() => clearInterval(timer));

  ctx.after(ResolveHook, decision => {
    const a = asked.all().find(x => x.decisionId === decision.id);
    if (!a || a.answer) return;
    const said = decision.resolution?.trim() ?? '';
    const picked = MUTATION_OPTIONS.find(o => o.id === said)?.id ?? (said && said !== 'dismiss' ? 'other' : 'leave');
    const gate = gates.get(a.id);
    const latest = history(gate?.repoId).filter(r => r.gateId === a.id && !r.error).at(-1);
    let sessionId: string | undefined;
    if (gate && latest?.survivors.length && picked !== 'leave') {
      sessionId = sessions.create({
        prompt: mutationPrompt(latest, gate.command, picked === 'other' ? { words: said.slice(0, 2000) } : 'write-tests'),
        shown: picked === 'other' ? said.slice(0, 2000) : `Write tests that catch the ${latest.survivors.length} bugs mutation testing planted and the tests missed`,
        title: `Tests for missed bugs: ${repoName(gate.repoId)}`,
        repoId: gate.repoId,
        person: true,
      }).id;
    }
    asked.put({ ...a, answer: picked, answeredAt: Date.now(), ...(sessionId && { sessionId }) });
  });

  ctx.route('GET', '/gates/mutation', ({ query }) => ({
    gates: list(query.repoId || undefined).map(g => ({ ...g, running: running.has(g.id) })),
    runs: history(query.repoId || undefined).slice(-200),
  }));
  ctx.route('GET', '/gates/mutation/detect/:repoId', ({ params }) => detectMutation(repos.get(params.repoId!).path));
  ctx.route('POST', '/gates/mutation', ({ body }) => {
    const repoId = requireString(body, 'repoId');
    repos.get(repoId);
    const tool = TOOLS.find(t => t === body.tool);
    if (!tool) throw new HttpError(400, `tool is one of ${TOOLS.join(', ')}`);
    if (list(repoId).some(g => g.tool === tool)) throw new HttpError(409, `${tool} already runs here`);
    const everyDays = Number(body.everyDays ?? 7);
    if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 30) throw new HttpError(400, 'everyDays is 1 to 30');
    // Never run yet, so the next check (within ten minutes) starts it: the person asked for it.
    return gates.put({ id: randomUUID(), repoId, tool, command: requireString(body, 'command').trim(), everyDays, createdAt: Date.now() });
  });
  ctx.route('POST', '/gates/mutation/:id/every', ({ params, body }) => {
    const gate = gates.get(params.id!);
    if (!gate) throw new HttpError(404, 'No such mutation gate');
    const everyDays = Number(body.everyDays);
    if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 30) throw new HttpError(400, 'everyDays is 1 to 30');
    return gates.put({ ...gate, everyDays });
  });
  // Starts it now and answers at once; the score shows when it is done.
  ctx.route('POST', '/gates/mutation/:id/run', ({ params }) => {
    const gate = gates.get(params.id!);
    if (!gate) throw new HttpError(404, 'No such mutation gate');
    if (running.has(gate.id)) throw new HttpError(409, 'Already running');
    void runGate(gate).catch(error => console.error('Mutation gate:', error));
    return { started: true };
  });
  ctx.route('DELETE', '/gates/mutation/:id', ({ params }) => {
    if (!gates.get(params.id!)) throw new HttpError(404, 'No such mutation gate');
    gates.delete(params.id!);
  });
}
