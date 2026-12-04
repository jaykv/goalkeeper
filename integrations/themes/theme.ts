/** A theme is data: a few colours, a font, spacing and a layout. Anything else is refused. */
import { z } from 'zod';
import { DEFAULT_LAYOUT } from '../../packages/sdk/src/layout.ts';

export const TOKENS = ['background', 'foreground', 'sidebar', 'card', 'muted', 'muted-foreground', 'border'] as const;

export const FONTS = {
  default: '',
  system: 'system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
  readable: '"Atkinson Hyperlegible", Verdana, sans-serif',
} as const;

// Only plain colour notations: a value goes into a style sheet, where url() would fetch.
const colour = z.string().regex(/^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab)\([\d.%\s,/+-]+\))$/, 'is not a colour such as #1a1a1a or oklch(0.7 0.1 200)');
const palette = z.partialRecord(z.enum(TOKENS), colour).default({});
// The shell's areas, and "page:<id>" for the sections a page offers to arrange.
const area = z.string().regex(/^(rail|panel|tabs|settings|page:[a-z0-9-]{1,40})$/);
const ids = z
  .record(area, z.array(z.string().max(60)).max(80))
  .refine(r => Object.keys(r).length <= 40, 'too many areas')
  .default({});

export const themeSchema = z.object({
  name: z.string().trim().min(1).max(60),
  light: palette,
  dark: palette,
  font: z.enum(Object.keys(FONTS) as [keyof typeof FONTS, ...(keyof typeof FONTS)[]]).default('default'),
  /** Corner rounding, as a multiple of the usual. */
  corners: z.number().min(0).max(2).default(1),
  /** Spacing, as a multiple of the usual: under 1 is denser. */
  density: z.number().min(0.75).max(1.3).default(1),
  /** The widest a page's column of text goes, in rem. */
  width: z.number().min(30).max(120).default(42),
  layout: z
    .object({
      rail: z.enum(['left', 'right', 'top', 'bottom']).default('left'),
      panel: z.enum(['left', 'right', 'hidden']).default('left'),
      panelWidth: z.number().min(180).max(480).default(256),
      helper: z.enum(['right', 'left', 'hidden']).default('right'),
      start: z.string().regex(/^\/[\w/-]*$/).max(80).default('/'),
      hidden: ids,
      order: ids,
    })
    .default(DEFAULT_LAYOUT),
});

export type Theme = z.infer<typeof themeSchema> & { id: string };

const preset = (id: string, theme: z.input<typeof themeSchema>): Theme => ({ id, ...themeSchema.parse(theme) });

export const PRESETS: Theme[] = [
  preset('default', { name: 'Standard' }),
  preset('paper', {
    name: 'Paper',
    font: 'serif',
    light: { background: '#fbf7ee', sidebar: '#f3ecdd', card: '#fffdf7', foreground: '#2b2618', 'muted-foreground': '#6d6450', border: '#e3d9c2', muted: '#efe7d4' },
    dark: { background: '#1d1a14', sidebar: '#16140f', card: '#26221a', foreground: '#ece4d2', 'muted-foreground': '#a89f89', border: '#38321f', muted: '#2d2820' },
  }),
  preset('midnight', {
    name: 'Midnight',
    light: { background: '#f4f6fb', sidebar: '#e9edf7', card: '#ffffff', foreground: '#10172a', 'muted-foreground': '#505a75', border: '#d5dbeb', muted: '#e4e9f5' },
    dark: { background: '#0b1020', sidebar: '#070b17', card: '#121933', foreground: '#dfe6ff', 'muted-foreground': '#8f9bc4', border: '#222b4d', muted: '#18213f' },
  }),
  preset('contrast', {
    name: 'High contrast',
    light: { background: '#ffffff', sidebar: '#ffffff', card: '#ffffff', foreground: '#000000', 'muted-foreground': '#222222', border: '#555555', muted: '#eeeeee' },
    dark: { background: '#000000', sidebar: '#000000', card: '#000000', foreground: '#ffffff', 'muted-foreground': '#e6e6e6', border: '#aaaaaa', muted: '#222222' },
  }),
  preset('terminal', {
    name: 'Terminal',
    font: 'mono',
    corners: 0,
    density: 0.85,
    width: 60,
    dark: { background: '#050805', sidebar: '#020402', card: '#0a100a', foreground: '#b8f5b8', 'muted-foreground': '#6fae6f', border: '#1c331c', muted: '#102010' },
  }),
  preset('focus', { name: 'Focus', width: 52, layout: { ...DEFAULT_LAYOUT, panel: 'hidden', rail: 'bottom' } }),
];

const block = (palette: Theme['light']) =>
  Object.entries(palette)
    .map(([token, value]) => `--${token}:${value};`)
    .join('');

export function css(theme: Theme): string {
  const rules = [
    theme.font !== 'default' && `--font-body:${FONTS[theme.font]};--font-sans:${FONTS[theme.font]};`,
    theme.corners !== 1 && ['md:6', 'lg:10', 'xl:14', '2xl:16'].map(r => r.split(':')).map(([name, px]) => `--radius-${name}:${Number(px) * theme.corners}px;`).join(''),
    theme.density !== 1 && `--spacing:${(0.25 * theme.density).toFixed(4)}rem;`,
    theme.width !== 42 && `--container-2xl:${theme.width}rem;`,
  ]
    .filter(Boolean)
    .join('');
  return [
    rules && `html:root:root{${rules}}`,
    Object.keys(theme.light).length && `html:root:root{${block(theme.light)}}`,
    Object.keys(theme.dark).length && `html.dark:root:root{${block(theme.dark)}}`,
    theme.font !== 'default' && `body{font-family:${FONTS[theme.font]}}`,
  ]
    .filter(Boolean)
    .join('\n');
}
