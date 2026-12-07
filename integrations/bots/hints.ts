/**
 * Gentle checks on a new Bot's brief, as you type. Automating a step instead of the goal behind it,
 * and a goal with no number, are the two ways a Bot ends up re-prompted every week.
 */

/** Runs a new Bot is checked on, one at a time, before it asks to run on its own. */
export const TRIAL_RUNS = 3;

const STEP = /^\s*(send|fill|write|reply|post|copy|paste|update|file|email|answer|forward|enter|click|move|upload|download|schedule)\b/i;

export function goalHint(goal: string): string | undefined {
  if (STEP.test(goal)) return 'That reads like a step. What is it for: more revenue, less cost, fewer incidents, happier users?';
}

export function numberHint(goal: string, measure: string, metricCommand: string): string | undefined {
  if (!goal.trim() && !measure.trim()) return;
  if (/\d|zero|none|every|all\b|no\s/i.test(`${goal} ${measure}`) || metricCommand.trim()) return;
  return 'Add a number so it can tell whether it worked, such as "under 2 seconds" or "zero failed checkouts".';
}

const when = (minutes: number) => {
  if (!minutes) return 'when you ask';
  if (minutes % 1440 === 0) return minutes === 1440 ? 'every day' : `every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'every hour' : `every ${minutes / 60} hours`;
  return `every ${minutes} min`;
};

/** What a good brain-dump of the process covers. Each starts a line the person finishes. */
export const COVER = [
  { label: 'Steps', start: 'The steps I take:' },
  { label: 'What I watch for', start: 'What I watch out for:' },
  { label: 'Tools', start: 'The apps and tools I use:' },
  { label: 'How I check it', start: 'How I check it was done right:' },
  { label: 'What done means', start: 'It is done when:' },
  { label: "What's still open", start: 'What can be left open, and how I avoid doing it twice:' },
  { label: 'Where the information comes from', start: 'Where I get the information:' },
  { label: 'When sources disagree', start: 'When two sources disagree, I trust:' },
  { label: 'Where feedback comes from', start: 'Where I hear how it went:' },
  { label: 'IDs that link records', start: 'The IDs that tie my records together:' },
];

/** Starts a new line for one of the things to cover, unless it is already there. */
export function cover(process: string, start: string): string {
  if (process.includes(start)) return process;
  return `${process.trimEnd()}${process.trim() ? '\n' : ''}${start} `;
}

export interface Brief {
  goal: string;
  measure: string;
  process: string;
  processMode?: string;
  may: string;
  askFirst: string;
  never?: string;
  intervalMinutes: number;
  supervised: boolean;
}

/** The brief read back in the first person, so a gap shows before anything runs. */
export function readBack(b: Brief): string[] {
  const clip = (s: string) => s.trim().replace(/[.\s]+$/, '');
  return [
    b.goal.trim() ? `I own one outcome: ${clip(b.goal)}.` : 'I do not know what I am for yet.',
    b.measure.trim() ? `I know it is working when ${clip(b.measure).replace(/^./, c => c.toLowerCase())}.` : 'I cannot tell yet whether it is working.',
    b.process.trim() &&
      (b.processMode === 'exact'
        ? 'I follow your process exactly as you described it, and only suggest changes.'
        : 'I start from your process as you described it, and say so when a shorter way gets to the goal.'),
    b.may.trim() && `On my own I may ${clip(b.may)}.`,
    b.askFirst.trim() && `I ask you before ${clip(b.askFirst)}.`,
    b.never?.trim() && `I never ${clip(b.never).replace(/^never\s+/i, '')}, even if asked.`,
    b.intervalMinutes
      ? b.supervised
        ? `I wake ${when(b.intervalMinutes)}, but each run waits until you have read the last one. After a few, I ask whether I may go on alone.`
        : `I wake ${when(b.intervalMinutes)} on my own.`
      : 'I wake when you ask.',
  ].filter((line): line is string => !!line);
}
