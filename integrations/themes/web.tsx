/** Themes and layouts: the look is applied everywhere; the page to change it loads when opened. */
import { api, defineWebIntegration, lazyPart, useApi, useSend } from '@goalkeeper/sdk/web';
import { DEFAULT_LAYOUT, keepLayoutsWith, setLayout, type Layout } from '@goalkeeper/sdk/layout';
import { Palette } from 'lucide-react';
import { useTheme } from '@mastra/playground-ui/components/ThemeProvider';
import { useEffect, useRef } from 'react';
import { css } from './look.ts';
import type { Theme } from './theme.ts';

const Themes = lazyPart(() => import('./Pages.tsx'), 'Themes');

export interface Themes {
  /** Light, dark or as the system is, kept with the universe; unset until first chosen. */
  mode?: 'light' | 'dark' | 'system';
  active: Theme;
  all: (Theme & { builtin: boolean })[];
}

/** `?safe` in the address draws the standard look, however badly a theme was set up. */
const safeMode = () => new URLSearchParams(location.search).has('safe');

function Apply() {
  const themes = useApi<Themes>('/themes', { interval: 5000 });
  const active = themes.data?.active;
  useEffect(() => {
    if (!active || safeMode()) return;
    const style = document.createElement('style');
    style.dataset.theme = active.id;
    style.textContent = css(active);
    document.head.append(style);
    setLayout(active.layout as Layout);
    return () => (style.remove(), setLayout(DEFAULT_LAYOUT));
  }, [JSON.stringify(active)]);
  // A page arranged in place is kept in the theme in use; arranging a built-in one makes it yours.
  const own = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!themes.data || safeMode()) return;
    const current = themes.data.all.find(t => t.id === themes.data!.active.id) ?? { ...themes.data.active, builtin: true };
    if (!current.builtin) own.current = current.id;
    keepLayoutsWith(async layout => {
      const saved = await api<Theme>('/themes', 'POST', {
        ...current,
        builtin: undefined,
        id: own.current,
        name: own.current ? current.name : `My ${current.name.toLowerCase()}`,
        layout,
      });
      own.current = saved.id;
      void themes.refetch();
    });
    return () => keepLayoutsWith(undefined);
  }, [JSON.stringify(themes.data?.active)]);
  return null;
}

/**
 * Light or dark follows the universe: a choice made here is saved with it, and one that arrives with
 * a universe (or from another browser) is taken up here.
 */
function Mode() {
  const saved = useApi<Themes>('/themes', { interval: 5000 }).data?.mode;
  const { theme, setTheme } = useTheme();
  const save = useSend<string>(mode => ['/themes/mode', 'POST', { mode }]);
  const seen = useRef({ saved, theme });
  useEffect(() => {
    const before = seen.current;
    seen.current = { saved, theme };
    if (saved && saved !== before.saved && saved !== theme) setTheme(saved);
    else if (theme !== before.theme && theme !== saved) save.mutate(theme);
  }, [saved, theme]);
  return null;
}

export default defineWebIntegration({
  rail: [{ id: 'themes', label: 'Themes and layouts', icon: Palette, to: '/themes', order: 8, placement: 'bottom' }],
  routes: [{ path: '/themes', element: <Themes /> }],
  overlays: [
    { id: 'themes', Component: Apply },
    { id: 'themes-mode', Component: Mode },
  ],
});
