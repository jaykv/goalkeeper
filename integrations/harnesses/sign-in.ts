/**
 * Signing an agent in from the page: goalkeeper starts the agent's own login command on this
 * machine and shows what it says (the link to open, a code to type), passing back anything the
 * person types. The sign-in itself stays in the agent's folder; goalkeeper never reads it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';

const TAIL = 4000;
const LIMIT_MS = 10 * 60_000;

export interface SignInRun {
  /** What it printed, last part, without terminal colours. */
  output: string;
  /** The first web address it printed: what the person opens to sign in. */
  url?: string;
  running: boolean;
  exitCode?: number;
  startedAt: number;
}

// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '\n');

/** The first https address in what a CLI printed, trimmed of the punctuation around it. */
export const firstUrl = (text: string) => text.match(/https?:\/\/[^\s"'<>)\]]+/)?.[0]?.replace(/[.,;:]+$/, '');

export function signIns(onDone: (id: string) => void) {
  const runs = new Map<string, SignInRun & { child?: ChildProcess }>();
  const view = ({ child: _child, ...run }: SignInRun & { child?: ChildProcess }): SignInRun => run;
  return {
    get: (id: string) => {
      const run = runs.get(id);
      return run ? view(run) : undefined;
    },
    /** Starts the login, or returns the one already running. */
    start(id: string, command: string, args: string[]) {
      const now = runs.get(id);
      if (now?.running) return view(now);
      const child = spawn(command, args, { cwd: homedir(), env: { ...process.env, NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
      const run: SignInRun & { child?: ChildProcess } = { output: '', running: true, startedAt: Date.now(), child };
      runs.set(id, run);
      const take = (chunk: Buffer) => {
        run.output = plain(run.output + chunk.toString()).slice(-TAIL);
        run.url ??= firstUrl(run.output);
      };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      const timer = setTimeout(() => child.kill(), LIMIT_MS);
      const end = (code: number | null) => {
        clearTimeout(timer);
        if (!run.running) return;
        run.running = false;
        run.exitCode = code ?? 1;
        run.child = undefined;
        onDone(id);
      };
      child.on('exit', end);
      child.on('error', error => {
        run.output += `\n${error.message}`;
        end(1);
      });
      return view(run);
    },
    /** What the person typed, such as a code the CLI asked for. */
    type(id: string, text: string) {
      const run = runs.get(id);
      if (!run?.running || !run.child?.stdin?.writable) return false;
      run.child.stdin.write(`${text}\n`);
      return true;
    },
    stop(id: string) {
      runs.get(id)?.child?.kill();
    },
    stopAll() {
      for (const run of runs.values()) run.child?.kill();
    },
  };
}
