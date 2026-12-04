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
