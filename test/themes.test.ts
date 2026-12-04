import { describe, expect, it } from 'vitest';
import { css, PRESETS, themeSchema } from '../integrations/themes/theme.ts';
import { arrange, DEFAULT_LAYOUT } from '../packages/sdk/src/layout.ts';
import { product } from './helpers.ts';

describe('themes and layouts', () => {
  it('save your own, never over a built-in one, and refuse anything that could fetch', async () => {
    const p = await product(() => {});
    const saved = await p.call('POST', '/themes', { id: 'midnight', name: 'Mine', dark: { background: '#101010' }, density: 0.9 });
    expect(saved.id).not.toBe('midnight');
    expect((await p.call('GET', '/themes')).active.name).toBe('Mine');
    for (const value of ['url(https://evil.test/x)', 'red;}body{display:none', 'var(--x)']) {
      await expect(p.call('POST', '/themes', { name: 'x', light: { background: value } })).rejects.toThrow('not a colour');
    }
    await expect(p.call('POST', '/themes', { name: 'x', light: { 'evil}': '#000' } })).rejects.toThrow();
    await expect(p.call('POST', '/themes', { name: 'x', layout: { start: 'https://evil.test' } })).rejects.toThrow('layout.start');
    await p.call('DELETE', `/themes/${saved.id}`);
    expect((await p.call('GET', '/themes')).active.id).toBe('default');
    await p.kernel.stop();
  });

  it('turn into style rules and an arrangement', () => {
    const theme = { id: 't', ...themeSchema.parse({ name: 't', light: { card: '#fff' }, dark: { card: 'oklch(0.2 0.01 200)' }, font: 'mono', corners: 0 }) };
    expect(css(theme)).toContain('--radius-xl:0px');
    expect(css(theme)).toContain('html.dark:root:root{--card:oklch(0.2 0.01 200);}');
    expect(css(PRESETS[0]!)).toBe('');
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'themes' }];
    const layout = { ...DEFAULT_LAYOUT, hidden: { rail: ['a', 'themes'] }, order: { rail: ['c'] } };
    expect(arrange(items, 'rail', layout, ['themes']).map(i => i.id)).toEqual(['c', 'b', 'themes']);
  });
});

describe('arranging a page', () => {
  it('keeps the order and hidden sections of a page, and refuses areas that are not one', () => {
    const layout = { order: { 'page:overview': ['numbers', 'needs-you'] }, hidden: { 'page:overview': ['activity'] } };
    expect(themeSchema.parse({ name: 'mine', layout }).layout).toMatchObject(layout);
    expect(themeSchema.safeParse({ name: 'mine', layout: { hidden: { 'page:Over View': ['x'] } } }).success).toBe(false);
    expect(themeSchema.safeParse({ name: 'mine', layout: { hidden: { anything: ['x'] } } }).success).toBe(false);
  });
});
