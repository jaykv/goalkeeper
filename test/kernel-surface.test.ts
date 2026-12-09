/**
 * AGENTS.md: "A feature is an integration. Do not add product features to the kernel or the shell."
 * The kernel and shell (`packages/`) may offer only what test/fixtures/kernel-surface.json records: each
 * exported name, and each member of an exported interface, type or class. A feature that needs more
 * belongs in an integration's api.ts. When the kernel truly must change, change it on purpose:
 * `pnpm tsx test/surface.ts --write`, and say why in the commit.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixture, surface } from './surface.ts';

const flat = (s: Record<string, string[]>) => Object.entries(s).flatMap(([file, names]) => names.map(n => `${file} › ${n}`));

describe('the kernel and shell', () => {
  const now = flat(surface());
  const recorded = flat(JSON.parse(readFileSync(fixture, 'utf8')));

  it('offer nothing new without a deliberate change', () => {
    expect(now.filter(n => !recorded.includes(n))).toEqual([]);
  });

  it('keep the record exact, so what was taken out cannot quietly come back', () => {
    expect(recorded.filter(n => !now.includes(n))).toEqual([]);
  });
});
