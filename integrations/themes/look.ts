/**
 * How a theme turns into a style sheet. Kept apart from the schema in theme.ts so the page can draw a
 * theme without loading the validation library; validating happens on the server and on import.
 */
import type { Theme } from './theme.ts';

export const TOKENS = ['background', 'foreground', 'sidebar', 'card', 'muted', 'muted-foreground', 'border'] as const;

export const FONTS = {
  default: '',
  system: 'system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
  readable: '"Atkinson Hyperlegible", Verdana, sans-serif',
} as const;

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
