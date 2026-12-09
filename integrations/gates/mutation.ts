/**
 * Mutation testing: plant small bugs in the code (flip a `<`, drop a call, return 0) and run the
 * tests against each one. A planted bug the tests still pass on is a bug they would miss. It is
 * slow, so it runs on a schedule in its own copy and never holds a change back; what it finds goes
 * to Needs you as one card, and a person picks whether an agent writes the missing tests.
 *
 * Which tool, the command, and what counts as caught are all decided here, by reading files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NewDecision } from '../needs-you/api.ts';
import type { MutationRun, MutationSetup, MutationTool, Survivor } from './api.ts';

const DAY = 86_400_000;

const read = (dir: string, file: string) => {
  try {
    return readFileSync(join(dir, file), 'utf8');
  } catch {
    return undefined;
  }
};

/** Where Stryker's json reporter writes, relative to the copy. */
const STRYKER_REPORT = 'reports/mutation/mutation.json';

/**
 * The mutation tool for each stack the repository has, read from its own files. `ready` says the
 * tool is already set up there; otherwise `install` is what a person would add first.
 */
export function detectMutation(dir: string): MutationSetup[] {
  const found: MutationSetup[] = [];
  const pkg = read(dir, 'package.json');
  if (pkg !== undefined) {
    const deps = (() => {
      try {
        const json = JSON.parse(pkg);
        return { ...json.dependencies, ...json.devDependencies };
      } catch {
        return {};
      }
    })();
    const config = ['stryker.conf.json', 'stryker.conf.js', 'stryker.conf.mjs', 'stryker.config.json', 'stryker.config.mjs', 'stryker.config.js', '.stryker.conf.json'].find(f => existsSync(join(dir, f)));
    const installed = '@stryker-mutator/core' in deps;
    found.push({
      tool: 'stryker',
      stack: existsSync(join(dir, 'tsconfig.json')) ? 'TypeScript' : 'JavaScript',
      command: `npx stryker run --reporters json,clear-text`,
      from: installed ? 'package.json @stryker-mutator/core' : config ?? 'package.json',
      ready: installed,
      ...(!installed && { install: 'npm install --save-dev @stryker-mutator/core, then npx stryker init' }),
    });
  }
  const py = ['pyproject.toml', 'setup.cfg', 'setup.py', 'requirements.txt', 'requirements-dev.txt'].map(f => [f, read(dir, f)] as const).filter(([, text]) => text !== undefined);
  if (py.length) {
    const has = py.find(([, text]) => /mutmut/.test(text!));
    found.push({
      tool: 'mutmut',
      stack: 'Python',
      command: 'mutmut run; mutmut results',
      from: has ? `${has[0]} mutmut` : py[0]![0],
      ready: !!has,
      ...(!has && { install: 'pip install mutmut' }),
    });
  }
  if (read(dir, 'Cargo.toml') !== undefined) {
    const config = existsSync(join(dir, '.cargo/mutants.toml'));
    found.push({
      tool: 'cargo-mutants',
      stack: 'Rust',
      command: 'cargo mutants --no-shuffle',
      from: config ? '.cargo/mutants.toml' : 'Cargo.toml',
      ready: config,
      ...(!config && { install: 'cargo install --locked cargo-mutants' }),
    });
  }
  const gomod = read(dir, 'go.mod');
  if (gomod !== undefined) {
    const has = /go-mutesting/.test(gomod) || /go-mutesting/.test(read(dir, 'tools.go') ?? '');
    found.push({
      tool: 'go-mutesting',
      stack: 'Go',
      command: 'go-mutesting ./...',
      from: has ? 'go.mod go-mutesting' : 'go.mod',
      ready: has,
      ...(!has && { install: 'go install github.com/avito-tech/go-mutesting/cmd/go-mutesting@latest' }),
    });
  }
  return found;
}

interface Tally {
  killed: number;
  survived: number;
  /** Planted bugs that decided something: caught or missed. Ones that did not build are left out. */
  total: number;
  survivors: Survivor[];
}

const tally = (killed: number, survivors: Survivor[], survived = survivors.length): Tally => ({ killed, survived, total: killed + survived, survivors });

/** Stryker's mutation-testing-report-schema JSON. Timeouts count as caught, no coverage as missed. */
function stryker(report: string): Tally {
  const json = JSON.parse(report) as { files?: Record<string, { mutants?: { status: string; mutatorName?: string; replacement?: string; location?: { start?: { line?: number } } }[] }> };
  let killed = 0;
  const survivors: Survivor[] = [];
  for (const [file, { mutants = [] }] of Object.entries(json.files ?? {})) {
    for (const m of mutants) {
      if (m.status === 'Killed' || m.status === 'Timeout') killed++;
      else if (m.status === 'Survived' || m.status === 'NoCoverage') {
        survivors.push({ file, line: m.location?.start?.line ?? 0, what: `${m.mutatorName ?? 'Mutant'}${m.replacement !== undefined ? `: ${m.replacement}` : ''}${m.status === 'NoCoverage' ? ' (no test runs this line)' : ''}` });
      }
    }
  }
  return tally(killed, survivors);
}

/** cargo-mutants writes one line per mutant, `src/lib.rs:3:5: replace add -> i32 with 0`, into mutants.out/*.txt. */
function cargoMutants(missed: string, caught: string, timeout = ''): Tally {
  const lines = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean);
  const survivors = lines(missed).flatMap(l => {
    const m = /^(.+?):(\d+)(?::\d+)?:\s*(.+)$/.exec(l);
    return m ? [{ file: m[1]!, line: Number(m[2]), what: m[3]! }] : [];
  });
  return tally(lines(caught).length + lines(timeout).length, survivors);
}

/**
 * mutmut 3: `mutmut results` lists `pkg.mod.x_func__mutmut_3: survived`; the run's last progress
 * line carries the counts (🎉 killed, 🙁 survived, 🫥 no tests, ⏰ timeout). The line is where the
 * function starts, read from the source, since mutmut names functions rather than lines.
 */
function mutmut(output: string, dir: string): Tally {
  const survivors: Survivor[] = [];
  let killedListed = 0;
  for (const m of output.matchAll(/^\s*([\w.ǁ]+?)__mutmut_(\d+):\s*(\w[\w ]*)\s*$/gm)) {
    const status = m[3]!.trim();
    if (status === 'killed' || status === 'timeout') {
      killedListed++;
      continue;
    }
    if (status !== 'survived' && status !== 'no tests') continue;
    const [module, ...rest] = splitMutmutKey(m[1]!);
    const fn = rest.at(-1) ?? '';
    const file = pythonFile(dir, module!);
    survivors.push({ file, line: defLine(dir, file, fn), what: `${rest.join('.')} mutant ${m[2]}${status === 'no tests' ? ' (no test runs it)' : ''}` });
  }
  const counts = [...output.matchAll(/🎉\s*(\d+).*?🫥\s*(\d+).*?⏰\s*(\d+).*?🤔\s*(\d+).*?🙁\s*(\d+)/g)].at(-1);
  if (counts) {
    const [killed, noTests, timeout, , survived] = counts.slice(1).map(Number) as number[];
    return tally(killed! + timeout!, survivors, survived! + noTests!);
  }
  return tally(killedListed, survivors);
}

/** `pkg.mod.x_func` → [module path candidates joined, func]; methods are `xǁClassǁmethod`. */
function splitMutmutKey(key: string): string[] {
  const parts = key.split('.');
  const last = parts.pop()!;
  const name = last.replace(/^x_/, '').replace(/^xǁ/, '').split('ǁ').filter(Boolean);
  return [parts.join('.'), ...name];
}

function pythonFile(dir: string, module: string): string {
  const path = module.replaceAll('.', '/');
  return [`${path}.py`, `src/${path}.py`, `${path}/__init__.py`, `src/${path}/__init__.py`].find(f => existsSync(join(dir, f))) ?? `${path}.py`;
}

function defLine(dir: string, file: string, fn: string): number {
  const lines = read(dir, file)?.split('\n') ?? [];
  const at = lines.findIndex(l => new RegExp(`^\\s*(async\\s+)?def\\s+${fn.replace(/[^\w]/g, '')}\\b`).test(l));
  return at + 1;
}

/**
 * go-mutesting prints a unified diff for each mutant the tests missed, then `FAIL "<tmp file>"`,
 * and `PASS` for one they caught, and ends with `The mutation score is … (6 passed, 2 failed, …)`.
 */
function goMutesting(output: string, dir: string): Tally {
  const lines = output.split('\n');
  const survivors: Survivor[] = [];
  let killed = 0;
  let diff: { file?: string; line?: number; what?: string } = {};
  let hunk = 0;
  for (const l of lines) {
    const header = /^--- (\S+)/.exec(l);
    if (header && !l.startsWith('--- Original')) {
      diff = { file: header[1] };
      continue;
    }
    const at = /^@@ -(\d+)/.exec(l);
    if (at) {
      hunk = Number(at[1]);
      continue;
    }
    if (diff.file && hunk && diff.line === undefined) {
      if (l.startsWith('-') && !l.startsWith('---')) diff = { ...diff, line: hunk, what: `changed: ${l.slice(1).trim()}` };
      else if (l.startsWith(' ') || l === '') hunk++;
    }
    const status = /^(PASS|FAIL|SKIP)\s+"(.+?)"/.exec(l);
    if (!status) continue;
    if (status[1] === 'PASS') killed++;
    if (status[1] === 'FAIL') {
      const file = relative(dir, diff.file) ?? fromTemp(dir, status[2]!);
      survivors.push({ file, line: diff.line ?? 0, what: diff.what ?? 'mutant' });
    }
    diff = {};
    hunk = 0;
  }
  const score = /\((\d+) passed, (\d+) failed/.exec(output);
  return score ? tally(Number(score[1]), survivors, Number(score[2])) : tally(killed, survivors);
}

const relative = (dir: string, file?: string) => (file ? (file.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : file.replace(/^\.\//, '')) : undefined);

/** go-mutesting names its copy `<tmp>/<path with / as ->.go.<n>`; find which real file it was. */
function fromTemp(dir: string, temp: string): string {
  const name = temp.split('/').pop()!.replace(/\.\d+$/, '');
  const parts = name.split('-');
  for (let i = 0; i < 2 ** Math.min(parts.length - 1, 10); i++) {
    const path = parts.reduce((acc, p, j) => (j === 0 ? p : `${acc}${i & (1 << (j - 1)) ? '-' : '/'}${p}`), '');
    if (existsSync(join(dir, path))) return path;
  }
  return name;
}

/** What one run found, read from what the tool printed and the report files it left in `dir`. */
export function parseMutation(tool: MutationTool, output: string, dir: string): Tally {
  switch (tool) {
    case 'stryker': {
      const report = read(dir, STRYKER_REPORT);
      if (!report) throw new Error(`Stryker left no ${STRYKER_REPORT}; run it with --reporters json`);
      return stryker(report);
    }
    case 'cargo-mutants': {
      const missed = read(dir, 'mutants.out/missed.txt');
      if (missed === undefined) throw new Error('cargo-mutants left no mutants.out/missed.txt');
      return cargoMutants(missed, read(dir, 'mutants.out/caught.txt') ?? '', read(dir, 'mutants.out/timeout.txt'));
    }
    case 'mutmut':
      return mutmut(output, dir);
    case 'go-mutesting':
      return goMutesting(output, dir);
  }
}

/** Percent of planted bugs the tests caught, or undefined when nothing was planted. */
export const score = (t: Pick<Tally, 'killed' | 'total'>) => (t.total ? Math.round((t.killed / t.total) * 100) : undefined);

/** Due when it never ran, or its interval has passed since it last started. */
export const due = (gate: { everyDays: number; lastRunAt?: number }, now = Date.now()) => !gate.lastRunAt || now - gate.lastRunAt >= gate.everyDays * DAY;

export const key = (s: Survivor) => `${s.file}:${s.line}:${s.what}`;

/** What a person was asked about a mutation gate's survivors, so the same ones are asked about once. */
export interface MutationAsk {
  /** The mutation gate's id. */
  id: string;
  decisionId: string;
  /** The survivors shown on that card. */
  seen: string[];
  answer?: 'write-tests' | 'leave' | 'other';
  answeredAt?: number;
  sessionId?: string;
}

/**
 * One card per gate at a time. Left alone: asked again only for survivors it has not shown. Being
 * worked on: asked again a week later if they still survive, by when that work should have landed.
 */
export function shouldAskMutation(ask: MutationAsk | undefined, survivors: Survivor[], open: (decisionId: string) => boolean, now = Date.now()): boolean {
  if (!survivors.length) return false;
  if (!ask) return true;
  if (!ask.answer) return !open(ask.decisionId);
  const fresh = survivors.some(s => !ask.seen.includes(key(s)));
  if (ask.answer === 'leave') return fresh;
  return fresh || now - (ask.answeredAt ?? 0) >= 7 * DAY;
}

export const MUTATION_OPTIONS = [
  { id: 'write-tests', label: 'Write a test for each', recommended: true },
  { id: 'leave', label: 'Leave them' },
] as const;

const SHOWN = 20;
const where = (s: Survivor) => (s.line ? `${s.file}:${s.line}` : s.file);

export function mutationCard(run: MutationRun, repoName: string): NewDecision {
  const n = run.survivors.length;
  // One row per missed bug, file and line first, so each reads on its own line.
  const rows = run.survivors.slice(0, SHOWN).map(s => ({ label: where(s), value: s.what }));
  if (n > SHOWN) rows.push({ label: 'And', value: `${n - SHOWN} more` });
  return {
    kind: 'choose',
    title: `Tests would miss ${n} ${n === 1 ? 'bug' : 'bugs'} in ${repoName}`,
    detail: [
      `${run.tool} planted ${run.total} small bugs in a copy of ${repoName}, one at a time, and ran the tests against each. They caught ${run.killed}. These ${n === 1 ? 'one' : n} still passed: a real bug in the same place would too.`,
      'Pick "Write a test for each" and an agent writes tests that fail on these bugs, without touching the code they check; its change comes back to you like any other. Or say in your own words which ones matter. Some planted bugs change nothing a caller could see, and are fine to leave.',
    ].join('\n\n'),
    options: MUTATION_OPTIONS.map(o => ({ ...o })),
    evidence: [
      { label: 'Caught', value: `${score(run) ?? 0}% (${run.killed} of ${run.total})` },
      ...rows,
    ],
  };
}

/** What the agent is asked: tests that catch these bugs, and nothing that weakens a test or the code. */
export function mutationPrompt(run: MutationRun, command: string, which: 'write-tests' | { words: string }): string {
  return [
    `Mutation testing (\`${command}\`, ${run.tool}) planted small bugs in this code and the tests still passed on these:`,
    ...run.survivors.slice(0, 100).map(s => `- ${where(s)}: ${s.what}`),
    typeof which === 'object' ? `The person said, in their own words: ${which.words}` : 'Write a test for each.',
    'For each one: read the code there, write a test that passes on the code as it is and would fail with that bug planted, and check it does by planting the bug yourself, running the test, and putting the code back.',
    'Do not change the code under test, and do not loosen any existing test.',
    'If a planted bug changes nothing a caller could ever see (an equivalent mutant), write no test for it and say so in your reply with the reason.',
    'Finish by running the tests, and say which ones you added for which line.',
  ].join('\n');
}
