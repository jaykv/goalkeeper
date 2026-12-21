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
