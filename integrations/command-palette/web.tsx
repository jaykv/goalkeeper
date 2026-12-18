/** Ctrl/⌘+K: everywhere the app can go, every Bot and session, and a few switches, by typing. */
import { defineWebIntegration } from '@goalkeeper/sdk/web';
import { Search as SearchIcon } from 'lucide-react';
import { useTheme } from '@mastra/playground-ui/components/ThemeProvider';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { typedAhead } from './typed.ts';

const loadDialog = () => import('./Dialog.tsx');
const PaletteDialog = lazy(loadDialog);

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function Palette() {
  const [open, setOpen] = useState(false);
  // Once opened, the dialog stays mounted so it can animate closed and reopen instantly.
  const [opened, setOpened] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const isOpen = useRef(false);
  isOpen.current = open;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!isOpen.current) typedAhead.take();
        setOpened(true);
        setOpen(o => !o);
        return;
      }
      // Opening, but its input has no focus yet: keep the letters for it.
      const at = document.activeElement;
      const typing = at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || (at as HTMLElement | null)?.isContentEditable;
      if (isOpen.current && !typing && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        typedAhead.add(e.key);
      }
    };
    const onAsk = () => (setOpened(true), setOpen(true));
    window.addEventListener('keydown', onKey);
    window.addEventListener('goalkeeper:palette', onAsk);
    return () => (window.removeEventListener('keydown', onKey), window.removeEventListener('goalkeeper:palette', onAsk));
  }, []);
  // Fetched once the page is idle, so the first Ctrl K opens at once and no typed letter is lost to loading.
  useEffect(() => {
    const t = setTimeout(() => void loadDialog().catch(() => {}), 1500);
    return () => clearTimeout(t);
  }, []);
  // theme.toggle may be run from anywhere (Keeper, a key); the theme lives here.
  useEffect(() => {
    const flip = () => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
    window.addEventListener('goalkeeper:theme-toggle', flip);
    return () => window.removeEventListener('goalkeeper:theme-toggle', flip);
  }, [setTheme]);

  return opened ? (
    <Suspense fallback={null}>
      <PaletteDialog open={open} setOpen={setOpen} resolvedTheme={resolvedTheme} />
    </Suspense>
  ) : null;
}

/** In the list column: shows the shortcut, and opens the palette for those who click. */
function Opener() {
  return (
    <button
      className="mb-1 flex w-full items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
      onClick={() => window.dispatchEvent(new Event('goalkeeper:palette'))}
      data-testid="palette-open"
    >
      <SearchIcon size={14} className="shrink-0" aria-hidden />
      <span className="flex-1">Go anywhere…</span>
      <kbd className="rounded border border-border px-1 font-sans text-[11px]">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export default defineWebIntegration({
  commands: [
    { id: 'palette.open', label: 'Go anywhere', keywords: ['search', 'find'], agent: false, run: () => void window.dispatchEvent(new Event('goalkeeper:palette')) },
    { id: 'theme.toggle', label: 'Switch light or dark', keywords: ['theme', 'mode', 'appearance', 'dark', 'light'], run: () => void window.dispatchEvent(new Event('goalkeeper:theme-toggle')) },
    { id: 'session.new', label: 'Start a session', keywords: ['ask', 'task', 'new'], to: '/' },
    { id: 'bot.new', label: 'Create a Bot', keywords: ['new', 'goal'], to: '/bots/new' },
  ],
  overlays: [{ id: 'command-palette', Component: Palette }],
  panel: [{ id: 'command-palette', order: 0.5, Component: Opener }],
});
