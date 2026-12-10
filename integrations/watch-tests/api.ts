/** Watch it being tested: what an agent's test runs look like, read from its session. Pure, so a test can hold it. */
import type { SessionEvent } from '@goalkeeper/sdk';
import type { GateResult, LiveGates } from '../gates/api.ts';

/** One check the agent ran in its own copy, as its record shows it. */
export interface TestRun {
  /** Position in the session's record, so a note can point at it. */
  index: number;
  at: number;
  command: string;
  output: string;
  /**
   * Read from what it printed and how the agent's tool ended: no runner reports an exit code for
   * every command, so `ran` is said rather than guessed.
   */
  result: 'passed' | 'failed' | 'ran';
  /** It is one of the repository's gates. */
  gate?: string;
}

/** Something the person said while watching, on its way to the agent or already there. */
export interface Note {
  id: string;
  sessionId: string;
  text: string;
  /** The command it is about, when it was written on one. */
  about?: string;
  at: number;
  /** `step`: told mid-turn, with the next tool result. `message`: sent as a message. */
  how?: 'step' | 'message';
  deliveredAt?: number;
}

export interface Watch {
  working: boolean;
  tests: TestRun[];
  /** Gates going now, or the last round on this session. */
  gates?: { live?: LiveGates; last?: { passed: boolean; revisions: number; results: GateResult[]; at: number } };
  /** Files it changed that someone looks at: a screenshot is the proof. */
  ui: string[];
  notes: Note[];
}

const READS = /^(read|edited|wrote|searched|blocked|refused|withheld|restored|compacted|set up|started)\b/i;
const LOOKS = /^\s*(cat|less|head|tail|ls|grep|rg|find|sed|awk|echo|git|cd \S+ && (cat|ls|grep|git))\b/;
const TESTS =
  /(^|[\s/:'"])(test|tests|vitest|jest|pytest|mocha|rspec|phpunit|playwright|cypress|tsc|typecheck|type-check|lint|eslint|biome|ruff|mypy|pyright|clippy|tox|nox|vet)([\s:'"]|$)|cargo (test|check|clippy)|go (test|vet)|make (check|test)|npm t\b/;

/** A command that checks the code, or one of the repository's own gates. */
export const isTest = (command: string, gates: string[] = []) => gates.includes(command.trim()) || (!LOOKS.test(command) && TESTS.test(command));

const FAILED = /exit code [1-9]|\b[1-9]\d* (failed|failing|errors?)\b|^\s*FAIL\b|\bFAILED\b|error TS\d+|AssertionError|Traceback \(most recent|panicked at|^npm ERR!|ELIFECYCLE/im;
const PASSED = /\b\d+ passed\b|\ball tests passed\b|\bFound 0 errors\b|\b0 failed\b|^\s*(ok|PASS)\b|✓|no issues found|\bpassed\b/im;

export function resultOf(verb: string, output: string): TestRun['result'] {
  if (/^failed\b/i.test(verb) || FAILED.test(output)) return 'failed';
  return PASSED.test(output) ? 'passed' : 'ran';
}

/** The checks an agent ran in its session, oldest first. `gates` maps a gate's command to its name. */
export function testsOf(events: SessionEvent[], gates: Record<string, string> = {}): TestRun[] {
  return events.flatMap((e, index) => {
    if (e.type !== 'step' || READS.test(e.verb) || !isTest(e.target, Object.keys(gates))) return [];
    const output = e.output ?? '';
    return [{ index, at: e.at, command: e.target, output: output.slice(-4000), result: resultOf(e.verb, output), ...(gates[e.target.trim()] && { gate: gates[e.target.trim()] }) }];
  });
}

const SCREEN = /\.(tsx|jsx|vue|svelte|astro|html?|css|scss|sass|less|erb|hbs|ejs|swift|kt|dart|xaml)$/i;

/** Files the agent wrote that change what a person sees. */
export function uiChanges(events: SessionEvent[]): string[] {
  const files = events.flatMap(e => (e.type === 'step' && /^(edited|wrote|edit|write|write_file|edit_file)/i.test(e.verb) && SCREEN.test(e.target.trim()) ? [e.target.trim()] : []));
  return [...new Set(files)];
}

/** What the agent reads: the person's words, and the run they were watching when they wrote them. */
export const told = (notes: Pick<Note, 'text' | 'about'>[]) =>
  notes.map(n => `A person watching your tests says${n.about ? ` about \`${n.about}\`` : ''}: ${n.text}`).join('\n\n');
