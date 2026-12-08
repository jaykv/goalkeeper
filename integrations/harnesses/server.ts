import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { SessionsService, type AgentRunner } from '../sessions/api.ts';
import { confined, runAcp } from '../runner-acp/api.ts';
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

interface Toggle {
  id: string;
  on: boolean;
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const toggles = ctx.use(StoreService).collection<Toggle>('harnesses');
  const isOn = (h: Harness) => toggles.get(h.id)?.on === true;
  const checked = new Map<string, Promise<HarnessState>>();
  const at = new Map<string, number>();

  const registered = new Set<string>();
  /** An ACP agent becomes something sessions can run on once a person turns it on. */
  function register(h: Harness) {
    if (!('acp' in h.runs) || registered.has(h.id)) return;
    const acp = h.runs.acp;
    const runner: AgentRunner = {
      id: runnerId(h),
      label: h.label,
      unavailable: () => (!isOn(h) ? 'turned off in Settings › Your agents' : !onPath(h.cli) || !onPath(acp.command) ? `\`${!onPath(h.cli) ? h.cli : acp.command}\` is not installed` : undefined),
      run: request => runAcp(acp, request, ctx.privatePaths),
    };
    sessions.registerRunner(runner);
    registered.add(h.id);
  }
  for (const h of HARNESSES) if (isOn(h)) register(h);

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

  ctx.route('POST', '/harnesses/check', async () => Promise.all(HARNESSES.map(h => state(h, true))));

  ctx.route('POST', '/harnesses/:id', async ({ params, body }) => {
    const h = HARNESSES.find(x => x.id === params.id);
    if (!h) throw new HttpError(404, `No agent "${params.id}"`);
    if ('native' in h.runs) throw new HttpError(409, `${h.label} is turned on and off with its integration, in Settings › Integrations`);
    const on = body?.on === true;
    if (on && !onPath(h.cli)) throw new HttpError(409, `${h.label} is not installed here: \`${h.cli}\` is not on the PATH`);
    toggles.put({ id: h.id, on });
    if (on) register(h);
    return fresh(h);
  });
};
export default setup;
