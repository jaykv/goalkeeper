import type { Step } from './api.ts';

const nested = (steps: Step[]): Step[] =>
  steps.flatMap(s =>
    s.kind === 'parallel' ? [s, ...s.branches.flatMap(nested)]
    : s.kind === 'repeat' ? [s, ...nested(s.steps)]
    : s.kind === 'branch' ? [s, ...nested(s.then), ...nested(s.else ?? [])]
    : [s],
  );

/** True when an agent step has nothing to do but `{{input}}`: run by hand, it needs to be told what to do. */
export const needsInput = (steps: Step[]) =>
  nested(steps).some(s => s.kind === 'agent' && /\{\{\s*input\s*\}\}/i.test(s.prompt) && !s.prompt.replace(/\{\{\s*input\s*\}\}/gi, '').trim());
