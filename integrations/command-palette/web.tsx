/** Ctrl/⌘+K: everywhere the app can go, every Bot and session, and a few switches, by typing. */
import { waitingNow, type Decision, type Session } from '@goalkeeper/sdk';
import { defineWebIntegration, runCommand, useApi, useCommands, type Command } from '@goalkeeper/sdk/web';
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
import { Bot, ChevronRight, CircleCheck, Inbox, LoaderCircle, MessageCircle, Settings } from 'lucide-react';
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
  const [search, setSearch] = useState('');
  const commands = useCommands();
  // With Keeper on, whatever you type can go to it instead: the palette's way out when nothing fits.
  const keeper = commands.find(c => c.id === 'keeper.ask');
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
  // theme.toggle may be run from anywhere (Keeper, a key); the theme lives here.
  useEffect(() => {
    const flip = () => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
    window.addEventListener('goalkeeper:theme-toggle', flip);
    return () => window.removeEventListener('goalkeeper:theme-toggle', flip);
  }, [setTheme]);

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
      <CommandInput placeholder={keeper ? 'Go to, do, or ask Keeper…' : 'Go to, open, or do…'} value={search} onValueChange={setSearch} />
      <CommandList>
        {!(keeper && search.trim().length > 2) && <CommandEmpty>Nothing matches.</CommandEmpty>}
        {open_.length > 0 && (
          <CommandGroup heading="Needs you">
            {open_.slice(0, 5).map(d => item(`decision-${d.id}`, d.title, <Inbox size={14} />, go('/needs-you'), 'decide'))}
          </CommandGroup>
        )}
        {groups(commands).map(([heading, list]) => (
          <CommandGroup key={heading} heading={heading}>
            {list.map(c =>
              item(
                c.id,
                c.id === 'theme.toggle' ? (resolvedTheme === 'dark' ? 'Switch to light' : 'Switch to dark') : c.label,
                c.id.startsWith('settings.') ? <Settings size={14} /> : <ChevronRight size={14} />,
                () => (setOpen(false), void runCommand(c, { navigate })),
                heading === 'Go to' ? undefined : c.id,
                c.keywords,
              ),
            )}
          </CommandGroup>
        ))}
        {keeper && search.trim().length > 2 && (
          <CommandGroup heading="Keeper" forceMount>
            <CommandItem
              value={`ask keeper ${search}`}
              forceMount
              onSelect={() => (setOpen(false), setSearch(''), window.dispatchEvent(new CustomEvent('goalkeeper:keeper', { detail: { text: search.trim() } })))}
            >
              <MessageCircle size={14} />
              <span className="min-w-0 flex-1 truncate">Ask Keeper: {search.trim()}</span>
            </CommandItem>
          </CommandGroup>
        )}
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

/** Go to first, then Do, then the rest by heading. */
function groups(commands: Command[]): [string, Command[]][] {
  const by = new Map<string, Command[]>([['Go to', []], ['Do', []]]);
  for (const c of commands) by.set(c.group ?? 'Do', [...(by.get(c.group ?? 'Do') ?? []), c]);
  return [...by].filter(([, list]) => list.length);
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
  commands: [
    { id: 'palette.open', label: 'Go anywhere', keywords: ['search', 'find'], agent: false, run: () => void window.dispatchEvent(new Event('goalkeeper:palette')) },
    { id: 'theme.toggle', label: 'Switch light or dark', keywords: ['theme', 'mode', 'appearance', 'dark', 'light'], run: () => void window.dispatchEvent(new Event('goalkeeper:theme-toggle')) },
    { id: 'session.new', label: 'Start a session', keywords: ['ask', 'task', 'new'], to: '/' },
    { id: 'bot.new', label: 'Create a Bot', keywords: ['new', 'goal'], to: '/bots/new' },
  ],
  overlays: [{ id: 'command-palette', Component: Palette }],
  panel: [{ id: 'command-palette', order: 0.5, Component: Opener }],
});
