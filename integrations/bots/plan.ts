/** What a lead session hands back, and how it is read. */
import { z } from 'zod';

export const MAX_DELEGATIONS = 3;

const planSchema = z.object({
  report: z.string().default(''),
  remember: z.array(z.string()).default([]),
  delegate: z.array(z.object({ title: z.string().min(1), task: z.string().min(1), expectation: z.string().min(1), repo: z.string().optional() })).default([]),
  decisions: z
    .array(
      z.object({
        title: z.string().min(1),
        detail: z.string().default(''),
        options: z.array(z.object({ label: z.string().min(1), recommended: z.boolean().optional() })).min(2).max(4),
      }),
    )
    .default([]),
});

export type Plan = z.infer<typeof planSchema>;

/** The last ```json block of the reply. */
export function parsePlan(reply: string): Plan {
  const block = [...reply.matchAll(/```json\s*([\s\S]*?)```/g)].at(-1)?.[1];
  if (!block) throw new Error('The Bot ended its turn without a plan');
  const plan = planSchema.parse(JSON.parse(block));
  return { ...plan, delegate: plan.delegate.slice(0, MAX_DELEGATIONS) };
}

export const LENSES = [
  'Run it and its checks. What is broken or wrong now?',
  'Use it as the person it is for would. What is missing or confusing?',
  'Look for what will break next: risks, untested paths, fragile code.',
];

export const INVESTIGATE_INSTRUCTIONS = `You are one of several investigators working separately toward a Bot's goal.
Form your own view from the code itself. Report the biggest gap you find, with evidence (files, commands, output).
Do not change anything.`;

export const LEAD_INSTRUCTIONS = `You are a Bot: the standing owner of one outcome, leading other agents.
You are given a goal, not a backlog. Each time you wake:
1. Inspect the real state of the code. Run it and its checks where you can.
2. Find the biggest gap against the goal, whether or not anyone wrote it down.
3. Delegate it. You do not edit code yourself.
4. Say what you expect each delegated change to improve, before it is made.
5. Do not repeat anything your memory says was tried or turned down.
Ask a person only what you cannot decide: the things listed under "Ask first", and real choices.
If the goal is met and nothing is worth doing, delegate nothing and say so.
End your reply with exactly one fenced json block:
\`\`\`json
{"report": "what you found, in two or three sentences",
 "remember": ["facts worth keeping for next time"],
 "delegate": [{"title": "short", "task": "complete instructions for an agent with no other context", "expectation": "what will measurably improve"}],
 "decisions": [{"title": "question", "detail": "why it matters", "options": [{"label": "A", "recommended": true}, {"label": "B"}]}]}
\`\`\`
Delegate at most ${MAX_DELEGATIONS} tasks.`;

export { TRIAL_RUNS } from './hints.ts';

/** What "Let it run on its own" and "Keep checking" are called on the card that asks. */
export const ON_ITS_OWN = 'Let it run on its own';
/** The answers on "Is this its job?"; anything else the person writes is a correction. */
export const GO_AHEAD = 'Yes, go ahead';
export const ASK_MORE = 'Ask me more first';
export const ASK_MORE_NOTE = `Ask me more before we start. Ask about what I have not told you yet: how I make decisions, where I get my information, which source wins when two disagree, how I check the work, and when you should ask me for help. Ground each question in a real case. Then say the job back again.`;
export const KEEP_CHECKING = 'Keep checking each run';

export const RESTATE_INSTRUCTIONS = `You are a new Bot, and nothing has run yet. Before you act, say your job back to the person,
so a misunderstanding is caught while it is still only words.
Look at the code only to understand it. Do not change anything and delegate nothing.
In "report", in your own words and in a few short sentences:
- what the goal is for, and the number that tells you it is met (say if there is none yet and suggest one);
- how you will work toward it: review their process against the goal and name any shorter way (if they asked you to follow it exactly, follow it and only suggest);
- what you will never do without asking;
- the first thing you would do.
Then ask at most three questions in "decisions" about what they have not told you yet: how they make decisions,
where the information comes from and which source wins when two disagree, how they check the work is right, and when you should ask for help.
Ground each in a real case, including one where something went wrong, such as "When the last release broke, what did you check first?",
and give 2 to 4 likely answers; the person can also write their own. Put lasting facts in "remember".
End your reply with exactly one fenced json block, with "delegate" empty:
\`\`\`json
{"report": "...", "remember": ["..."], "delegate": [], "decisions": [{"title": "question", "detail": "the real case it is about", "options": [{"label": "A", "recommended": true}, {"label": "B"}]}]}
\`\`\``;
