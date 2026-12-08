import type { Tally, Trial, Verdict } from './api.ts';

export const tally = (trials: Trial[]): Tally => ({
  passed: trials.filter(t => t.passed).length,
  total: trials.length,
  tokens: trials.reduce((sum, t) => sum + (t.tokens ?? 0), 0),
});

/**
 * Plain counts, no statistics: with this few runs a person should read the numbers, and the
 * verdict says only which way they point. Equal pass counts are no difference, whatever it cost.
 */
export function verdict(withIt: Tally, without: Tally): Verdict {
  if (withIt.passed > without.passed) return 'helps';
  if (withIt.passed < without.passed) return 'hurts';
  return 'no difference';
}

/** Drops every line of the instructions that carries the subject, so the "without" arm is really without. */
export function strip(instructions: string, subject: string): string {
  const needle = subject.trim().toLowerCase();
  if (!needle) return instructions;
  const lines = needle.split('\n').map(l => l.trim()).filter(l => l.length >= 8);
  if (!lines.length) return instructions;
  return instructions
    .split('\n')
    .filter(line => !lines.some(l => line.toLowerCase().includes(l)))
    .join('\n');
}

/** One sentence a person can act on. */
export function sentence(withIt: Tally, without: Tally, v: Verdict): string {
  const each = withIt.total;
  const base = `With it ${withIt.passed} of ${each} passed; without it ${without.passed} of ${without.total}.`;
  const change = withIt.tokens && without.tokens ? Math.round((withIt.tokens / without.tokens - 1) * 100) : 0;
  const cost = change ? ` It used ${Math.abs(change)}% ${change > 0 ? 'more' : 'fewer'} tokens.` : '';
  const sure = each < 5 ? ' Few runs: read it as a hint, and add cases before you rely on it.' : '';
  const what = v === 'helps' ? ' Keep it.' : v === 'hurts' ? ' It made things worse: drop or rewrite it.' : ' It changed nothing a command can see: a check might hold it better, or it may not be needed.';
  return `${base}${cost}${what}${sure}`;
}
