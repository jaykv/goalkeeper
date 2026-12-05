/** Ctrl/⌘+K: everywhere the app can go, every Bot and session, and a few switches, by typing. */
import { waitingNow, type Decision, type Session } from '@goalkeeper/sdk';
import { defineWebIntegration, useApi, useSlots } from '@goalkeeper/sdk/web';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@mastra/playground-ui/components/Command';
import { useTheme } from '@mastra/playground-ui/components/ThemeProvider';
import { Bot, CircleCheck, Inbox, LoaderCircle, Moon, Plus, Settings, Sun } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

interface BotSummary {
  id: string;
  name: string;
  goal?: string;
}
type DecisionSummary = Pick<Decision, 'id' | 'title' | 'status' | 'snoozedUntil'>;

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function Palette() {
  const [open, setOpen] = useState(false);
  const { rail, settings } = useSlots();
  const navigate = useNavigate();
  const { resolvedTheme, setTheme } = useTheme();
  // Read only while open, so a closed palette costs nothing.
  const sessions = useApi<Session[]>('/sessions', { enabled: open, interval: false });
  const bots = useApi<BotSummary[]>('/bots', { enabled: open, interval: false });
  const decisions = useApi<DecisionSummary[]>('/decisions', { enabled: open, interval: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    const onAsk = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('goalkeeper:palette', onAsk);
    return () => (window.removeEventListener('keydown', onKey), window.removeEventListener('goalkeeper:palette', onAsk));
  }, []);

  const go = (to: string) => () => (setOpen(false), navigate(to));
  const item = (key: string, label: string, icon: ReactNode, run: () => void, hint?: string, keywords: string[] = []) => (
    <CommandItem key={key} value={`${label} ${key}`} keywords={keywords} onSelect={run}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <CommandShortcut className="truncate">{hint}</CommandShortcut>}
    </CommandItem>
  );
  const open_ = (decisions.data ?? []).filter(d => waitingNow(d));

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Go anywhere" description="Type to find a page, Bot, session or action">
      <CommandInput placeholder="Go to, open, or do…" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {open_.length > 0 && (
          <CommandGroup heading="Needs you">
            {open_.slice(0, 5).map(d => item(`decision-${d.id}`, d.title, <Inbox size={14} />, go('/needs-you'), 'decide'))}
          </CommandGroup>
        )}
        <CommandGroup heading="Go to">
          {rail.map(r => item(`rail-${r.id}`, r.label, <r.icon size={14} />, go(r.to)))}
          {settings.map(s => item(`settings-${s.id}`, `Settings: ${s.label}`, <Settings size={14} />, go(`/settings/${s.id}`)))}
        </CommandGroup>
        <CommandGroup heading="Do">
          {item('new-session', 'Start a session', <Plus size={14} />, go('/'), undefined, ['ask', 'task', 'new'])}
          {item('new-bot', 'Create a Bot', <Plus size={14} />, go('/bots/new'), undefined, ['new', 'goal'])}
          {item(
            'theme',
            resolvedTheme === 'dark' ? 'Switch to light' : 'Switch to dark',
            resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />,
            () => (setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'), setOpen(false)),
            undefined,
            ['theme', 'mode', 'appearance'],
          )}
        </CommandGroup>
        {(bots.data?.length ?? 0) > 0 && (
          <CommandGroup heading="Bots">
            {bots.data!.map(b => item(`bot-${b.id}`, b.name, <Bot size={14} />, go(`/bots/${b.id}`), b.goal))}
          </CommandGroup>
        )}
        {(sessions.data?.length ?? 0) > 0 && (
          <CommandGroup heading="Sessions">
            {sessions.data!.slice(0, 30).map(s =>
              item(
                `session-${s.id}`,
                s.title,
                s.status === 'working' ? <LoaderCircle size={14} className="animate-spin" /> : <CircleCheck size={14} />,
                go(`/sessions/${s.id}`),
                s.status,
              ),
            )}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

/** In the list column: shows the shortcut, and opens the palette for those who click. */
function Opener() {
  return (
    <button
      className="mb-1 flex w-full items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
      onClick={() => window.dispatchEvent(new Event('goalkeeper:palette'))}
      data-testid="palette-open"
    >
      <span className="flex-1">Go anywhere…</span>
      <kbd className="rounded border border-border px-1 font-sans text-[11px]">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export default defineWebIntegration({
  overlays: [{ id: 'command-palette', Component: Palette }],
  panel: [{ id: 'command-palette', order: 0.5, Component: Opener }],
});
