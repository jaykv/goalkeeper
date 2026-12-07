/**
 * The only things an agent can draw. It describes them as json-render specs; nothing it writes is
 * ever run, and anything outside this list is refused.
 */
import { applySpecPatch, validateSpec, type Spec } from '@json-render/core';
import { z } from 'zod';

const text = z.string().max(2000);
const tone = z.enum(['neutral', 'good', 'warning', 'bad']).optional();

export const components = {
  Stack: { description: 'Lays children out in a column, or a row.', props: z.object({ direction: z.enum(['column', 'row']).optional() }).strict(), children: true },
  Card: { description: 'A titled box around children.', props: z.object({ title: text.optional() }).strict(), children: true },
  Heading: { description: 'A heading.', props: z.object({ text }).strict() },
  Text: { description: 'A paragraph.', props: z.object({ text, tone }).strict() },
  Stat: { description: 'One number with its label.', props: z.object({ label: text, value: text, note: text.optional(), tone }).strict() },
  Badge: { description: 'A short status label.', props: z.object({ text, tone }).strict() },
  Table: { description: 'Rows under column names.', props: z.object({ columns: z.array(text).min(1).max(12), rows: z.array(z.array(text)).max(200) }).strict() },
  Bars: { description: 'A bar chart of named values, none negative.', props: z.object({ title: text.optional(), items: z.array(z.object({ label: text, value: z.number().min(0) })).min(1).max(40) }).strict() },
  Progress: { description: 'How far along, from 0 to 100.', props: z.object({ label: text, percent: z.number().min(0).max(100) }).strict() },
  Checklist: { description: 'Steps, done or not.', props: z.object({ items: z.array(z.object({ text, done: z.boolean() })).max(50) }).strict() },
  Reply: { description: 'A button that, once the person confirms, sends `say` as their message.', props: z.object({ label: text, say: z.string().max(500) }).strict() },
  Wake: {
    description: "On a Bot's page: a button that, once the person confirms, wakes the Bot with `note` as what they ask.",
    props: z.object({ label: text, note: z.string().max(500) }).strict(),
  },
  Form: {
    description: "On a Bot's page: a form whose entries are saved to the Bot's log `log`, which it reads each time it wakes. `wake` also wakes it on each entry.",
    props: z
      .object({
        log: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
        title: text.optional(),
        submit: text.optional(),
        wake: z.boolean().optional(),
        fields: z
          .array(
            z
              .object({
                name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
                label: text,
                kind: z.enum(['text', 'long', 'number', 'choice', 'when', 'yes-no']),
                options: z.array(text).max(20).optional(),
                required: z.boolean().optional(),
              })
              .strict(),
          )
          .min(1)
          .max(12),
      })
      .strict(),
  },
  Log: {
    description: "On a Bot's page: the newest entries of its log `log`, as a live table.",
    props: z.object({ log: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/), title: text.optional(), limit: z.number().int().min(1).max(100).optional() }).strict(),
  },
} as const;

export const MAX_ELEMENTS = 150;

/** Names a screen an integration declares in its manifest. */
export const SCREEN_ID = /^[a-z][a-z0-9-]{0,40}$/;

export const guide = () =>
  Object.entries(components)
    .map(([name, c]) => {
      const fields = Object.entries((c.props as z.ZodObject).shape).map(([key, type]) => ((type as z.ZodType).safeParse(undefined).success ? `${key}?` : key));
      return `- ${name}{${fields.join(', ')}}${'children' in c ? ' with children' : ''}: ${c.description}`;
    })
    .join('\n');

/** Throws with every problem at once, so the agent can fix them in one go. */
export function checked(spec: unknown): Spec {
  const shape = z.object({
    root: z.string(),
    elements: z.record(z.string(), z.object({ type: z.string(), props: z.record(z.string(), z.unknown()).default({}), children: z.array(z.string()).default([]) }).strict()),
  });
  const parsed = shape.parse(spec) as Spec;
  const entries = Object.entries(parsed.elements);
  if (entries.length > MAX_ELEMENTS) throw new Error(`At most ${MAX_ELEMENTS} elements`);
  const problems = entries.flatMap(([key, element]) => {
    const component = components[element.type as keyof typeof components];
    if (!component) return [`${key}: there is no component "${element.type}"`];
    const result = component.props.safeParse(element.props);
    return result.success ? [] : result.error.issues.map(i => `${key}.${i.path.join('.')}: ${i.message}`);
  });
  problems.push(...validateSpec(parsed).issues.filter(i => i.severity === 'error').map(i => i.message));
  // The renderer follows children, so a loop would never finish.
  const walk = (key: string, above: Set<string>): boolean =>
    above.has(key) || (parsed.elements[key]?.children ?? []).some(child => walk(child, new Set([...above, key])));
  if (!problems.length && walk(parsed.root, new Set())) problems.push('An element contains itself');
  if (problems.length) throw new Error(problems.slice(0, 12).join('; '));
  return parsed;
}

export const patched = (spec: Spec, patches: { op: string; path: string; value?: unknown; from?: string }[]): Spec =>
  checked(patches.reduce((current, patch) => applySpecPatch(current, patch as any), structuredClone(spec)));
