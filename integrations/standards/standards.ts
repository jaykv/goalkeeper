/**
 * Team standards: how an organization and a codebase like things done, each marked locked (holds for
 * everyone) or default (a starting point a person's taste may lean away from). Kept as principles,
 * so agents are told and taste respects the lock, and written into the repository's AGENTS.md, so
 * the code carries its own rules and other tools read them too.
 */

export interface Standard {
  text: string;
  locked: boolean;
}

export interface Standards {
  org: Standard[];
  codebase: Standard[];
}

const START = '<!-- goalkeeper:standards -->';
const END = '<!-- /goalkeeper:standards -->';
const ORG = '### Organization';
const CODEBASE = '### This codebase';

/** One line each: a standard is a sentence, so a line break inside one would split it in the file. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Drops blanks and repeats, keeping the first of each and whether it was locked. */
export function tidy(list: Standard[]): Standard[] {
  const seen = new Set<string>();
  return list.flatMap(s => {
    const text = line(s.text);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) return [];
    seen.add(key);
    return [{ text, locked: !!s.locked }];
  });
}

const item = (s: Standard) => `- **${s.locked ? 'Locked' : 'Default'}:** ${s.text}`;

/** The section goalkeeper owns in AGENTS.md, markers included. */
function render({ org, codebase }: Standards): string {
  const part = (title: string, list: Standard[]) => (list.length ? ['', title, '', ...tidy(list).map(item)] : []);
  return [
    START,
    '## Team standards',
    '',
    '**Locked** standards hold for everyone: nobody’s own preference overrides them. **Default** standards are how we work unless the person you are working for says otherwise.',
    ...part(ORG, org),
    ...part(CODEBASE, codebase),
    END,
  ].join('\n');
}

/** The standards in a file's goalkeeper section, as written by `render` or edited by hand since. */
export function parse(markdown: string): Standards {
  const found: Standards = { org: [], codebase: [] };
  const start = markdown.indexOf(START);
  const end = markdown.indexOf(END, start);
  if (start < 0 || end < 0) return found;
  let into: Standard[] | undefined;
  for (const raw of markdown.slice(start + START.length, end).split('\n')) {
    const text = raw.trim();
    if (text.startsWith('#')) into = text === ORG ? found.org : text === CODEBASE ? found.codebase : undefined;
    const m = /^[-*]\s+\*\*(Locked|Default):\*\*\s+(.+)$/i.exec(text);
    if (m && into) into.push({ text: m[2]!.trim(), locked: m[1]!.toLowerCase() === 'locked' });
  }
  return { org: tidy(found.org), codebase: tidy(found.codebase) };
}

/** The file with its section replaced, or added at the end; everything else in it stays as it was. */
export function place(existing: string, standards: Standards): string {
  const section = render(standards);
  const start = existing.indexOf(START);
  const end = existing.indexOf(END, start);
  if (start >= 0 && end >= 0) return existing.slice(0, start) + section + existing.slice(end + END.length);
  if (!existing.trim()) return `${section}\n`;
  return `${existing.trimEnd()}\n\n${section}\n`;
}

/** Starting points for the organization's part. Each is a specific choice a person can take or leave. */
export const ORG_SUGGESTIONS = [
  'Say how you know a change works, with the command you ran and what it printed.',
  'Keep each change to one concern; put unrelated fixes in their own change.',
  'Ask before adding a new dependency.',
  'Never put secrets, tokens or customer data in code, logs or commit messages.',
  'For a bug, write the failing test first, then the fix.',
  'Commit messages say why, not only what.',
];

const CODEBASE_GENERAL = ['Follow the patterns already in the file you change over your own preference.', 'Tests live next to the code they test.'];

/**
 * Standards this repository's own files suggest: the commands it already has. Specific on purpose:
 * "run `pnpm test`" can be checked, "write good tests" cannot. `read` gives a file's text, or nothing.
 */
export function detect(read: (path: string) => string | undefined): string[] {
  const found: string[] = [];
  const pkg = read('package.json');
  if (pkg) {
    let scripts: Record<string, string> = {};
    try {
      scripts = JSON.parse(pkg).scripts ?? {};
    } catch {
      // Not valid JSON: nothing to suggest from it.
    }
    const pm = read('pnpm-lock.yaml') !== undefined ? 'pnpm' : read('bun.lock') !== undefined || read('bun.lockb') !== undefined ? 'bun' : read('yarn.lock') !== undefined ? 'yarn' : 'npm';
    const run = (script: string) => (pm === 'npm' && script !== 'test' ? `npm run ${script}` : pm === 'bun' && script !== 'test' ? `bun run ${script}` : `${pm} ${script}`);
    if (scripts.test) found.push(`Run \`${run('test')}\` before saying a change works.`);
    const types = ['typecheck', 'type-check', 'check-types', 'tsc'].find(s => scripts[s]);
    if (types) found.push(`Run \`${run(types)}\`; a change that does not type-check is not done.`);
    if (scripts.lint) found.push(`Run \`${run('lint')}\` and fix what it finds instead of silencing it.`);
    const format = ['format', 'fmt', 'prettier'].find(s => scripts[s]);
    if (format) found.push(`Format with \`${run(format)}\` before committing.`);
  }
  const py = `${read('pyproject.toml') ?? ''}\n${read('requirements.txt') ?? ''}\n${read('requirements-dev.txt') ?? ''}`;
  if (/\bpytest\b/.test(py) || read('pytest.ini') !== undefined) found.push('Run `pytest` before saying a change works.');
  if (/\bruff\b/.test(py)) found.push('Run `ruff check` and fix what it finds instead of silencing it.');
  if (/\bmypy\b/.test(py)) found.push('Run `mypy`; a change that does not type-check is not done.');
  if (read('Cargo.toml') !== undefined) found.push('Run `cargo test` before saying a change works.', 'Run `cargo clippy -- -D warnings` and fix what it finds.');
  if (read('go.mod') !== undefined) found.push('Run `go test ./...` before saying a change works.', 'Run `go vet ./...` and fix what it finds.');
  const make = read('Makefile');
  if (make && /^test:/m.test(make) && !found.some(s => /before saying a change works/.test(s))) found.push('Run `make test` before saying a change works.');
  return [...found, ...CODEBASE_GENERAL];
}

/** A standard a command could hold: the interview says so, since a check holds every time. */
export function commandCould(text: string): boolean {
  return /`[^`]+`/.test(text) || /\b(run|tests? pass|lint|type-?check|format(ted)?)\b/i.test(text);
}

/** What every agent will hear, read back before anything is written. */
export function readBack({ org, codebase }: Standards, projectName: string): { locked: string[]; defaults: string[] } {
  const all = [...tidy(org).map(s => ({ ...s, where: 'every project' })), ...tidy(codebase).map(s => ({ ...s, where: projectName }))];
  const say = (s: { text: string; where: string }) => `${s.text.replace(/[.\s]+$/, '')} (${s.where}).`;
  return { locked: all.filter(s => s.locked).map(say), defaults: all.filter(s => !s.locked).map(say) };
}
