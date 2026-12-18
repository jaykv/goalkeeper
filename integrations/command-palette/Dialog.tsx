/** The palette itself: loaded the first time it opens, so the first page load doesn't carry it. */
import { waitingNow, type Decision, type Session } from '@goalkeeper/sdk';
import { say } from '@goalkeeper/sdk/ui';
import { api, runCommand, useApi, useCommands, type Command } from '@goalkeeper/sdk/web';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@mastra/playground-ui/components/Command';
import { Zap, Bot, ChevronRight, Pause, Play, CircleCheck, Inbox, LoaderCircle, MessageCircle, Settings, Workflow } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { typedAhead } from './typed.ts';
import { useNavigate } from 'react-router';

interface BotSummary {
  id: string;
  name: string;
  goal?: string;
  intervalMinutes?: number;
  paused?: boolean;
}
type DecisionSummary = Pick<Decision, 'id' | 'title' | 'status' | 'snoozedUntil' | 'kind'>;

export default function PaletteDialog({ open, setOpen, resolvedTheme }: { open: boolean; setOpen: (open: boolean) => void; resolvedTheme?: string }) {
  const [search, setSearch] = useState('');
  // Each opening starts empty: typing after Ctrl K never lands on the end of last time's words.
  useEffect(() => {
    if (!open) setSearch('');
  }, [open]);
  // Letters typed while the dialog was still coming in, handed over once its input has focus.
  const takeTyped = () => {
    const t = typedAhead.take();
    if (t) setSearch(s => s + t);
  };
  const commands = useCommands();
  // With Keeper on, whatever you type can go to it instead: the palette's way out when nothing fits.
  const keeper = commands.find(c => c.id === 'keeper.ask');
  const navigate = useNavigate();
  // Read only while open, so a closed palette costs nothing.
  const sessions = useApi<Session[]>('/sessions', { enabled: open, interval: false });
  const bots = useApi<BotSummary[]>('/bots', { enabled: open, interval: false });
  const decisions = useApi<DecisionSummary[]>('/decisions', { enabled: open, interval: false });
  const workflows = useApi<{ id: string; name: string; enabled: boolean }[]>('/workflows', { enabled: open, interval: false });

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
      <CommandInput autoFocus onFocus={takeTyped} placeholder={keeper ? 'Go to, do, or ask Keeper…' : 'Go to, open, or do…'} value={search} onValueChange={setSearch} />
      <CommandList>
        {!(keeper && search.trim().length > 2) && <CommandEmpty>Nothing matches.</CommandEmpty>}
        {open_.length > 0 && (
          <CommandGroup heading="Needs you">
            {open_.slice(0, 8).map(d => item(`decision-${d.id}`, d.title, <Inbox size={14} />, go(`/needs-you?open=${d.id}`), d.kind))}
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
        {(bots.data?.length ?? 0) > 0 && (
          <CommandGroup heading="Bots">
            {bots.data!.map(b => item(`bot-${b.id}`, b.name, <Bot size={14} />, go(`/bots/${b.id}`), b.goal))}
            {/* Waking only asks a Bot to look now: what it finds still comes to Needs you. */}
            {search.trim() &&
              bots.data!.map(b =>
                item(`wake-${b.id}`, `Wake ${b.name}`, <Zap size={14} />, () => {
                  void api(`/bots/${b.id}/wake`, 'POST', {}).then(
                    () => say(`${b.name} is looking now. What it finds comes to Needs you`),
                    (e: Error) => say(e.message, { error: true }),
                  );
                  go(`/bots/${b.id}`)();
                }, 'look now', ['wake', 'run', 'now']),
              )}
            {/* A schedule stops or starts again in place; the Bot keeps its interval. */}
            {search.trim() &&
              bots.data!.filter(b => b.intervalMinutes).map(b =>
                item(`pause-${b.id}`, `${b.paused ? 'Resume' : 'Pause'} ${b.name}`, b.paused ? <Play size={14} /> : <Pause size={14} />, () => {
                  setOpen(false);
                  // Arrive once it has taken, so the page shows the new state.
                  void api(`/bots/${b.id}/pause`, 'POST', { on: !b.paused })
                    .then(
                      () => say(b.paused ? `${b.name} is back on its schedule` : `${b.name} is paused; it wakes only when you ask`),
                      (e: Error) => say(e.message, { error: true }),
                    )
                    .finally(() => navigate(`/bots/${b.id}`));
                }, b.paused ? 'back on its schedule' : 'wakes only when asked', ['pause', 'resume', 'stop', 'schedule']),
              )}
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
        {(workflows.data?.length ?? 0) > 0 && (
          <CommandGroup heading="Workflows">
            {workflows.data!.map(w => item(`workflow-${w.id}`, w.name, <Workflow size={14} />, go(`/workflows/${w.id}`), w.enabled ? undefined : 'off'))}
          </CommandGroup>
        )}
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
