import { defineHook } from '@goalkeeper/sdk/hooks';
import type { Dream, Memory } from './types.ts';

/** A note about to be saved. Throw to keep it out. */
export const MemoryHook = defineHook<Memory>('memory.write');
export const DreamHook = defineHook<{ repoId: string; trigger: Dream['trigger'] }, Dream>('dream');
