import type { SessionEvent } from '@goalkeeper/sdk';
import type { Layer } from './api.ts';

/** Commands that check something, by the tools they run. */
const CHECKS: [RegExp, string, Layer][] = [
  [/\b(playwright|cypress|smoke|e2e)\b/, 'End-to-end', 'runtime'],
  [/\b(fuzz|hypothesis|fast-check|proptest)\b/, 'Fuzzing', 'runtime'],
  [/\b(tsc|typecheck|type-check|mypy|pyright|cargo check)\b/, 'Types', 'static'],
  [/\b(eslint|lint|biome|oxlint|ruff|clippy|go vet)\b/, 'Lint', 'static'],
  [/\b(knip|depcruise|dependency-cruiser)\b/, 'Boundaries', 'static'],
  [/\b(vitest|jest|pytest|mocha|cargo test|go test|test)\b/, 'Tests', 'tests'],
];

/** Files that decide what passes: an agent changing one changes the rules, not the code. */
const RULES = /(^|\/)(\.eslintrc[^/]*|eslint\.config\.[a-z]+|biome\.jsonc?|tsconfig[^/]*\.json|vitest\.config\.[a-z]+|jest\.config\.[a-z]+|playwright\.config\.[a-z]+|\.prettierrc[^/]*|ruff\.toml|mypy\.ini|setup\.cfg|clippy\.toml|\.golangci\.ya?ml|\.github\/workflows\/[^/]+)$/;

/** The part that matters: no `cd x &&`, no output trimming, no env prefix. */
export function normalize(command: string): string {
  const last = command.split('&&').map(s => s.trim()).filter(Boolean).at(-1) ?? '';
  return last
    .split(/\s\|\s|\s2>&1|\s>\s?\/dev\/null/)[0]!
    .replace(/^(\w+=\S+\s+)+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Seen {
  command: string;
  name: string;
  layer: Layer;
  /** Sessions in which an agent ran it of its own accord. */
  sessions: number;
}

export interface Touched {
  file: string;
  sessions: number;
}

/**
 * Reads what agents actually did, with no model: the checks they kept running themselves, which
 * could be gates, and the files that decide what passes, which they kept changing.
 */
export function learn(traces: { workdir: string; events: SessionEvent[] }[], gated: string[]): { commands: Seen[]; touched: Touched[] } {
  const commands = new Map<string, { name: string; layer: Layer; sessions: number }>();
  const touched = new Map<string, number>();
  const have = new Set(gated.map(normalize));
  for (const { workdir, events } of traces) {
    const ran = new Set<string>();
    const changed = new Set<string>();
    for (const e of events) {
      if (e.type !== 'step') continue;
      if (/^(ran|execute_command|bash)$/i.test(e.verb)) {
        const command = normalize(e.target);
        // A single file or test name is one task's business, not the codebase's.
        if (!command || command.length > 80 || /(\.test\.|\.spec\.|::|\s-t\s|--grep)/.test(command)) continue;
        if (CHECKS.some(([pattern]) => pattern.test(command))) ran.add(command);
      }
      if (/^(edited|wrote|write_file|edit_file)$/i.test(e.verb) && RULES.test(e.target)) {
        changed.add(e.target.startsWith(`${workdir}/`) ? e.target.slice(workdir.length + 1) : e.target.replace(/^\.\//, ''));
      }
    }
    for (const command of ran) {
      if (have.has(command)) continue;
      const [, name, layer] = CHECKS.find(([pattern]) => pattern.test(command))!;
      const was = commands.get(command);
      commands.set(command, { name, layer, sessions: (was?.sessions ?? 0) + 1 });
    }
    for (const file of changed) touched.set(file, (touched.get(file) ?? 0) + 1);
  }
  return {
    commands: [...commands].map(([command, v]) => ({ command, ...v })).filter(c => c.sessions >= 2).sort((a, b) => b.sessions - a.sessions).slice(0, 8),
    touched: [...touched].map(([file, sessions]) => ({ file, sessions })).sort((a, b) => b.sessions - a.sessions).slice(0, 8),
  };
}
