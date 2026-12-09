/**
 * An export nothing imports is a door nobody uses: it widens what others may lean on and hides dead
 * code. Every export in the repository must be imported somewhere, a test counting. The SDK is left
 * out: it is what integrations outside this repository are written against.
 * Found one? Drop the `export`, or the code if nothing uses it at all.
 */
import { describe, expect, it } from 'vitest';
import { unused } from './unused.ts';

describe('exports', () => {
  it('are each imported somewhere', () => {
    expect(unused().filter(e => !e.startsWith('packages/sdk/'))).toEqual([]);
  });
});
