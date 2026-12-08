import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { StoreService } from '../store/api.ts';
import { lastReply, SessionsService, TurnHook, type AgentRunner } from '../sessions/api.ts';
import { confined, discoverModels, othersSignIns, runAcp, type AcpModel } from '../runner-acp/api.ts';
import { signIns } from './sign-in.ts';
import { HARNESSES, readSignIn, runnerId, type Harness, type HarnessState, type SignIn } from './api.ts';

const FRESH_MS = 60_000;
const PROBE_MS = 15_000;

/** Where a program is on PATH, without starting it. */
export function onPath(program: string, path = process.env.PATH ?? ''): string | undefined {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    const file = join(dir, program);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return undefined;
}

/** Runs a short CLI command to the end, in the home folder, never in anyone's repository. */
const run = (command: string, args: string[]) =>
  new Promise<{ exitCode: number; stdout: string }>(resolve =>
    execFile(command, args, { cwd: homedir(), timeout: PROBE_MS, maxBuffer: 64 * 1024, env: process.env }, (error, stdout) =>
      resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout ?? '') }),
    ),
  );

/** Why a turn may not run on this agent, if it may not: a Bot works while nobody watches, so never on an agent we cannot confine. */
export function floor(session: { runner: string; botId?: string }, isConfined: boolean): string | undefined {
  const h = HARNESSES.find(x => 'acp' in x.runs && runnerId(x) === session.runner);
  if (!h || !session.botId || isConfined) return undefined;
  return `${h.label} is not sandboxed on this machine, so Bots do not run on it. Install bubblewrap, or choose another agent for this Bot.`;
}

interface Toggle {
  id: string;
  on: boolean;
  /** What it offered when last asked, so sessions can choose before it next runs. */
  models?: AcpModel[];
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const toggles = ctx.use(StoreService).collection<Toggle>('harnesses');
  const isOn = (h: Harness) => toggles.get(h.id)?.on === true;
  const checked = new Map<string, Promise<HarnessState>>();
  const at = new Map<string, number>();

  const remember = (h: Harness, models: AcpModel[]) => {
    const t = toggles.get(h.id);
    if (t && JSON.stringify(t.models) !== JSON.stringify(models)) toggles.put({ ...t, models });
  };
  /** Asks a turned-on agent which models it offers, without calling any of them. */
  const learn = async (h: Harness) => {
    if (!('acp' in h.runs) || !isOn(h) || !onPath(h.runs.acp.command)) return;
    const models = await discoverModels(h.runs.acp, ctx.privatePaths);
    if (models) remember(h, models);
  };

  const registered = new Set<string>();
  /** An ACP agent becomes something sessions can run on once a person turns it on. */
  function register(h: Harness) {
    if (!('acp' in h.runs) || registered.has(h.id)) return;
    const acp = h.runs.acp;
    const runner: AgentRunner = {
      id: runnerId(h),
      label: h.label,
      unavailable: () => (!isOn(h) ? 'turned off in Settings › Your agents' : !onPath(h.cli) || !onPath(acp.command) ? `\`${!onPath(h.cli) ? h.cli : acp.command}\` is not installed` : undefined),
      models: () => [{ id: 'default', label: `${h.label} default` }, ...(toggles.get(h.id)?.models ?? [])],
      run: async request => {
        const { resumeId, models } = await runAcp(acp, request, [...ctx.privatePaths, ...othersSignIns(h.cli)]);
        if (models) remember(h, models);
        return { resumeId };
      },
    };
    sessions.registerRunner(runner);
    registered.add(h.id);
  }
  for (const h of HARNESSES) if (isOn(h)) register(h);

  ctx.before(TurnHook, turn => {
    const refused = floor(turn.session, confined());
    if (refused) throw new Error(refused);
    return turn;
  });

  async function probe(h: Harness): Promise<HarnessState> {
    const native = 'native' in h.runs;
    const runner = sessions.runners().find(r => r.id === runnerId(h));
    const found = onPath(h.cli);
    const version = found ? (await run(found, ['--version'])).stdout.split('\n')[0]?.trim().slice(0, 60) : undefined;
    let signIn: SignIn = {};
    if (found && h.status) {
      const said = await run(found, h.status.args);
      signIn = readSignIn(h.status.read, said.exitCode, said.stdout);
    }
    return {
      id: h.id,
      label: h.label,
      maker: h.maker,
      runner: runnerId(h),
      native,
      installed: !!found,
      version: version || undefined,
      signIn,
      signInCommand: h.signIn,
      canSignIn: !!found && !!h.login,
      install: h.install,
      note: h.note,
      on: native ? !!runner : isOn(h),
      // Claude Code runs in its own OS sandbox, which goalkeeper sets and which fails closed.
      sandboxed: native ? true : confined(),
      models: runner?.models?.().map(m => ({ id: m.id, label: m.label })) ?? [],
      checkedAt: Date.now(),
    };
  }

  const state = (h: Harness, again = false) => {
    if (again || !checked.has(h.id) || Date.now() - (at.get(h.id) ?? 0) > FRESH_MS) {
      checked.set(h.id, probe(h));
      at.set(h.id, Date.now());
    }
    return checked.get(h.id)!;
  };
  /** A toggle takes effect at once, whatever the last check said. */
  const fresh = async (h: Harness): Promise<HarnessState> => {
    const s = await state(h);
    return 'native' in h.runs ? s : { ...s, on: isOn(h) };
  };

  ctx.route('GET', '/harnesses', async () => Promise.all(HARNESSES.map(fresh)));

  ctx.route('POST', '/harnesses/check', async () => {
    await Promise.all(HARNESSES.map(learn));
    return Promise.all(HARNESSES.map(h => state(h, true)));
  });

  // One small real turn, so a person knows the agent answers before a Bot depends on it. It reads
  // nothing and changes nothing; it costs one short reply on the person's own plan.
  sessions.registerMode({ id: 'agent-test', label: 'Test', readOnly: true, instructions: 'This is a check that you can answer. Do not use any tools. Reply with one short sentence naming yourself and your model.' });
  ctx.route('POST', '/harnesses/:id/test', async ({ params, body }) => {
    const h = known(params.id!);
    const runner = sessions.runners().find(r => r.id === runnerId(h));
    const why = runner ? runner.unavailable() : `${h.label} is not turned on`;
    if (!runner || why) throw new HttpError(409, `${h.label} cannot run: ${why}`);
    const repo = repos.list().find(r => !r.hidden);
    if (!repo) throw new HttpError(409, 'Add a repository first: every session, even a test, runs in a copy of one');
    const model = typeof body?.model === 'string' && body.model ? body.model : undefined;
    const started = Date.now();
    const s = sessions.create({ prompt: 'Say hello.', repoId: repo.id, runner: runner.id, model, mode: 'agent-test', purpose: 'quick', chosenBy: 'You', title: `Test: ${h.label}`, hidden: true });
    const done = await sessions.settled(s.id);
    const events = sessions.events(s.id);
    const reply = lastReply(events).trim();
    const error = events.findLast(e => e.type === 'error');
    return { ok: done.status !== 'failed' && !!reply, reply: reply.slice(0, 400) || (error && 'text' in error ? error.text.slice(0, 400) : 'It gave no answer.'), ms: Date.now() - started, costUsd: done.usage?.costUsd, sessionId: s.id };
  });

  // Sign in from the page: the agent's own login, started here, its words shown there.
  const logins = signIns(id => checked.delete(id));
  ctx.onDispose(() => logins.stopAll());
  const known = (id: string) => {
    const h = HARNESSES.find(x => x.id === id);
    if (!h) throw new HttpError(404, `No agent "${id}"`);
    return h;
  };
  ctx.route('GET', '/harnesses/:id/sign-in', ({ params }) => ({ run: logins.get(known(params.id!).id) ?? null }));
  ctx.route('POST', '/harnesses/:id/sign-in', ({ params }) => {
    const h = known(params.id!);
    const cli = onPath(h.cli);
    if (!h.login) throw new HttpError(409, `${h.label} signs in from a terminal: ${h.signIn}`);
    if (!cli) throw new HttpError(409, `${h.label} is not installed here: \`${h.cli}\` is not on the PATH`);
    return logins.start(h.id, cli, h.login);
  });
  ctx.route('POST', '/harnesses/:id/sign-in/type', ({ params, body }) => {
    const h = known(params.id!);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || !logins.type(h.id, text)) throw new HttpError(409, 'Its sign-in is not waiting for anything');
    return logins.get(h.id);
  });
  ctx.route('DELETE', '/harnesses/:id/sign-in', ({ params }) => {
    logins.stop(known(params.id!).id);
  });

  ctx.route('POST', '/harnesses/:id', async ({ params, body }) => {
    const h = HARNESSES.find(x => x.id === params.id);
    if (!h) throw new HttpError(404, `No agent "${params.id}"`);
    if ('native' in h.runs) throw new HttpError(409, `${h.label} is turned on and off with its integration, in Settings › Integrations`);
    const on = body?.on === true;
    if (on && !onPath(h.cli)) throw new HttpError(409, `${h.label} is not installed here: \`${h.cli}\` is not on the PATH`);
    toggles.put({ ...toggles.get(h.id), id: h.id, on });
    if (on) {
      register(h);
      await learn(h);
    }
    checked.delete(h.id);
    return fresh(h);
  });
};
export default setup;
