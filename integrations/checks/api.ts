import type { Check } from '@goalkeeper/sdk';
import { defineService } from '@goalkeeper/sdk/server';

export interface Checks {
  list(): Check[];
  /** The starting point, measured before the work begins. */
  baseline(command: string, workdir: string): Promise<number[]>;
  /** Records what a session's change is expected to improve. */
  expect(input: Pick<Check, 'sessionId' | 'botId' | 'expectation' | 'command' | 'direction' | 'baseline'>): Check;
  /** Measures again after the work and settles the verdict. */
  finish(checkId: string, workdir: string): Promise<Check>;
}

export const ChecksService = defineService<Checks>('checks');

export { verdict } from './measure.ts';
