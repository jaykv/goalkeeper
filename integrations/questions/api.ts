import { defineService } from '@goalkeeper/sdk/server';

/** A question an agent stopped to ask: a short form, answered in the chat. */
export interface Field {
  id: string;
  label: string;
  kind: 'choice' | 'choices' | 'text' | 'number' | 'yes-no';
  options?: string[];
}
export interface Question {
  id: string;
  sessionId: string;
  title: string;
  fields: Field[];
  at: number;
}
export type Answers = Record<string, string | number | boolean | string[]>;

interface Questions {
  /** Asks the person of a session and waits. Undefined when nobody answers, or nobody is there to. */
  ask(sessionId: string, title: string, fields: Field[], callId?: string): Promise<Answers | undefined>;
}
export const QuestionsService = defineService<Questions>('questions');

/** A form for a JSON Schema of an answer, for an agent that asks that way. Parts a person cannot type are left out. */
export function fieldsOf(schema: unknown): Field[] {
  const { properties, required } = (schema ?? {}) as { properties?: Record<string, any>; required?: string[] };
  const fields = Object.entries(properties ?? {}).flatMap(([id, p]): Field[] => {
    const label = String(p?.title ?? p?.description ?? id.replace(/[_-]/g, ' ').replace(/^./, c => c.toUpperCase())).slice(0, 300);
    const listed: unknown[] | undefined = p?.enum ?? p?.oneOf?.map((o: { const?: unknown }) => o.const) ?? p?.examples;
    if (p?.type === 'boolean') return [{ id, label, kind: 'yes-no' }];
    if (p?.type === 'number' || p?.type === 'integer') return [{ id, label, kind: 'number' }];
    if (p?.type === 'array' && p.items?.enum) return [{ id, label, kind: 'choices', options: p.items.enum.map(String) }];
    if (p?.type === 'object' || p?.type === 'array') return [];
    return [listed?.length ? { id, label, kind: 'choice', options: listed.map(String) } : { id, label, kind: 'text' }];
  });
  const needed = fields.filter(f => required?.includes(f.id));
  return (needed.length ? needed : fields).slice(0, 8);
}

/** The form as JSON Schema, which is how AG-UI tells another app what answer fits. */
export const schemaOf = (fields: Field[]) => ({
  type: 'object',
  properties: Object.fromEntries(
    fields.map(f => [
      f.id,
      {
        title: f.label,
        ...(f.kind === 'choices'
          ? { type: 'array', items: { type: 'string', enum: f.options } }
          : f.kind === 'choice'
            ? // Suggested, not required: a person may answer in their own words.
              { type: 'string', examples: f.options }
            : { type: f.kind === 'yes-no' ? 'boolean' : f.kind === 'number' ? 'number' : 'string' }),
      },
    ]),
  ),
  required: fields.map(f => f.id),
});

/** Checks answers against the form; throws with what is wrong. */
export function fitting(fields: Field[], given: unknown): Answers {
  const answers = (given && typeof given === 'object' ? given : {}) as Record<string, unknown>;
  return Object.fromEntries(
    fields.map(f => {
      const value = answers[f.id];
      const bad = () => new Error(`"${f.label}" needs ${f.kind === 'yes-no' ? 'yes or no' : f.kind === 'number' ? 'a number' : f.kind === 'choices' ? 'one or more of its options' : 'an answer'}`);
      if (f.kind === 'yes-no' ? typeof value !== 'boolean' : f.kind === 'number' ? typeof value !== 'number' || !Number.isFinite(value) : f.kind === 'choices' ? !Array.isArray(value) || value.some(v => !f.options?.includes(v)) : typeof value !== 'string' || !value.trim()) throw bad();
      return [f.id, (typeof value === 'string' ? value.trim().slice(0, 4000) : value) as Answers[string]];
    }),
  );
}
