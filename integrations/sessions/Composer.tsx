import { Menu, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSlots } from '@goalkeeper/sdk/web';
import { ArrowUp, Paperclip, Slash, Square } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { SentFile } from './api.ts';
import { Chosen, readFiles } from './attached.tsx';
import { commandIn, filterCommands, grouped, slashQuery, type MenuCommand } from './commands.ts';

interface Props {
  placeholder: string;
  busy?: boolean;
  error?: Error | null;
  onSend: (text: string, mode: string, done: () => void, files: SentFile[]) => void;
  onStop?: () => void;
  /** Extra pickers, shown beside the mode. */
  children?: ReactNode;
  pickMode?: boolean;
  /** Starting points under an empty box: tapping one fills it in, for you to change and send. */
  suggestions?: string[];
  /** Where slash commands are looked up: a session, or a repository a new session would start in. */
  commandScope?: { sessionId?: string; repoId?: string };
  /** While busy, a message can still be sent: it waits for the agent instead of being held back. */
  queues?: boolean;
  /** Takes the keys on arrival, so you can type straight away: unless you were already typing elsewhere, or 'always' for a box you just opened. */
  autoFocus?: boolean | 'always';
  /** Takes files with the message: chosen, pasted or dropped. */
  attaches?: boolean;
  /** What the box starts with. */
  start?: { text: string; files: SentFile[] };
}

type Entry = MenuCommand & { run?: (rest: string) => void | Promise<void>; mode?: string; modeLabel?: string };

/** What happens when you send a message that starts with this command, in a few words. */
const effect = (c: Entry) =>
  c.run ? 'Runs here; nothing is sent to the agent' : c.mode ? `Starts a session in “${c.modeLabel}” mode with the rest` : c.asTyped
          ? 'Goes to the agent as you typed it'
          : /skill/i.test(c.from)
            ? 'The agent reads this skill and follows it, with the rest of your message'
            : /playbook/i.test(c.from)
              ? 'The playbook’s steps go to the agent with the rest of your message'
              : 'Filled in for the agent before it reads your message';

/** Files whose name holds what was typed, names that start with it first, then shorter paths. */
function rankFiles(paths: string[], typed: string) {
  const q = typed.toLowerCase();
  const scored: [number, string][] = [];
  for (const path of paths) {
    const p = path.toLowerCase();
    const name = p.slice(p.lastIndexOf('/') + 1);
    const score = !q ? 3 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : p.includes(q) ? 2 : -1;
    if (score >= 0) scored.push([score, path]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || a[1].length - b[1].length)
    .slice(0, 8)
    .map(s => s[1]);
}

const MAKE_CHANGES = 'Does the work: changes code on its own branch, and asks before merging.';

export function Composer({ placeholder, busy, error, onSend, onStop, children, pickMode, suggestions, commandScope, queues, autoFocus, attaches, start }: Props) {
  const { composerModes, composerActions, chatCommands } = useSlots();
  const [text, setText] = useState(start?.text ?? '');
  const [attached, setAttached] = useState<SentFile[]>(start?.files ?? []);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const attach = (list: FileList | null) => {
    const chosen = [...(list ?? [])];
    if (attached.length + chosen.length > 10) return setFailed(new Error('At most 10 files with one message'));
    setFailed(null);
    readFiles(chosen).then(more => setAttached(now => [...now, ...more]), setFailed);
    box.current?.focus();
  };
  const [mode, setMode] = useState('normal');
  const [failed, setFailed] = useState<Error | null>(null);
  const [picked, setPicked] = useState(0);
  // Escape closes the menu for what is typed now; typing on opens it again.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const navigate = useNavigate();
  const box = useRef<HTMLTextAreaElement>(null);
  const [mentionOff, setMentionOff] = useState<string | null>(null);

  const where = commandScope?.sessionId ? `sessionId=${encodeURIComponent(commandScope.sessionId)}` : commandScope?.repoId ? `repoId=${encodeURIComponent(commandScope.repoId)}` : '';
  const served = useApi<MenuCommand[]>(`/commands?${where}`, { interval: false, enabled: !!where });
  const entries: Entry[] = !commandScope
    ? []
    : [
        ...chatCommands.filter(c => !c.inSession || commandScope?.sessionId).map(c => ({ name: c.name, description: c.description, hint: c.hint, from: 'Actions', run: (rest: string) => c.run({ ...commandScope, rest, navigate }) })),
        ...(pickMode
          ? [{ id: 'normal', label: 'Make changes', hint: 'Does the work: changes code on its own branch, and asks before merging.' }, ...composerModes].map(m => ({
              name: m.id === 'normal' ? 'make' : m.id,
              description: `${m.label}: ${m.hint ?? ''}`.replace(/: $/, ''),
              hint: 'what to do',
              from: 'Modes',
              mode: m.id,
              modeLabel: m.label,
            }))
          : []),
        ...(served.data ?? []),
      ].filter((c, i, all) => all.findIndex(o => o.name === c.name) === i);

  // @ then part of a file's name, at the end of what is typed: pick one and its path goes in.
  const mention = mentionOff === text || !where ? undefined : /(?:^|\s)@([^\s@]*)$/.exec(text)?.[1];
  const files = useApi<string[]>(`/mentions?${where}`, { interval: false, enabled: mention !== undefined });
  const found = mention === undefined ? [] : rankFiles(files.data ?? [], mention);
  const shown = found[Math.min(picked, found.length - 1)];
  const mentioning = mention !== undefined && (found.length > 0 || !!files.data);
  const pickFile = (path: string) => {
    setText(t => `${t.slice(0, t.length - mention!.length - 1)}@${path} `);
    setPicked(0);
    box.current?.focus();
  };

  const query = dismissed === text ? undefined : slashQuery(text);
  const matches = query === undefined ? [] : filterCommands(entries, query, 40);
  const groups = grouped(matches);
  // The highlight walks the list in the order it is drawn.
  const ordered = groups.flatMap(g => g.items);
  const open = query !== undefined && !!commandScope;
  const active = ordered[Math.min(picked, ordered.length - 1)];
  // The command the message starts with, once its name is complete: said under the box.
  const asked = commandIn(text);
  const using = text.startsWith('/') && asked && /\s/.test(text) ? entries.find(c => c.name === asked.name) : undefined;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);
  useEffect(() => {
    const now = document.activeElement;
    if (autoFocus === 'always' || (autoFocus && (!now || now === document.body))) box.current?.focus();
    // On arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (open && served.isStale) void served.refetch();
    // Only when the menu opens: what the agent offers can change between turns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    document.getElementById(active ? `slash-${active.name}` : '')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (c: Entry) => {
    setText(`/${c.name} `);
    setPicked(0);
    box.current?.focus();
  };
  const send = () => {
    const typed = text.trim();
    if ((!typed && !attached.length) || (busy && !queues)) return;
    const sent = () => (setText(''), setAttached([]));
    setFailed(null);
    const command = typed.startsWith('/') ? commandIn(typed) : undefined;
    const entry = command && entries.find(c => c.name === command.name);
    if (entry?.run) {
      Promise.resolve()
        .then(() => entry.run!(command!.rest))
        .then(() => setText(''), (e: Error) => setFailed(e));
      return;
    }
    if (entry?.mode) {
      if (!command!.rest) return setFailed(new Error(`Say what to do after /${entry.name}`));
      onSend(command!.rest, entry.mode, sent, attached);
      return;
    }
    onSend(typed, mode, sent, attached);
  };

  return (
    <div className="relative w-full space-y-1">
      {mentioning && (
        <div className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-border bg-card text-sm shadow-lg">
          {found.length ? (
            <ul id="mention-menu" role="listbox" aria-label="Files" className="max-h-80 overflow-auto p-1">
              {found.map((path, i) => {
                const cut = path.lastIndexOf('/') + 1;
                return (
                  <li
                    key={path}
                    id={`mention-${i}`}
                    role="option"
                    aria-selected={path === shown}
                    className={`flex cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1.5 ${path === shown ? 'bg-muted' : ''}`}
                    onMouseEnter={() => setPicked(i)}
                    onMouseDown={e => (e.preventDefault(), pickFile(path))}
                  >
                    <span className="shrink-0 font-mono text-[13px]">{path.slice(cut)}</span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{path.slice(0, cut)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-3 py-2.5 text-xs text-muted-foreground">
              No file here has <span className="font-mono text-foreground">{mention}</span> in its name.
            </p>
          )}
          <p className="flex gap-3 border-t border-border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
            {found.length > 0 && <span>↑↓ to move</span>}
            {found.length > 0 && <span>Tab or Enter to put its path in</span>}
            <span>Esc to close</span>
          </p>
        </div>
      )}
      {open && !mentioning && (
        <div className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-border bg-card text-sm shadow-lg">
          {ordered.length ? (
            <ul id="slash-menu" role="listbox" aria-label="Commands" className="max-h-80 overflow-auto p-1">
              {groups.map(g => (
                <li key={g.heading} role="presentation">
                  <p className="px-2 pb-0.5 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{g.heading}</p>
                  <ul role="presentation">
                    {g.items.map(c => {
                      const on = c === active;
                      return (
                        <li
                          key={c.name}
                          id={`slash-${c.name}`}
                          role="option"
                          aria-selected={on}
                          className={`flex cursor-pointer items-baseline gap-3 rounded-lg px-2 py-1.5 ${on ? 'bg-muted' : ''}`}
                          onMouseEnter={() => setPicked(ordered.indexOf(c))}
                          onMouseDown={e => (e.preventDefault(), choose(c))}
                        >
                          <span className="shrink-0 font-mono text-[13px]">
                            /{c.name}
                            {c.hint && <span className="ml-1.5 font-sans text-xs italic text-muted-foreground">{c.hint}</span>}
                          </span>
                          <span className={`min-w-0 flex-1 text-xs text-muted-foreground ${on ? '' : 'truncate'}`}>{c.description}</span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-2.5 text-xs text-muted-foreground">
              {entries.length ? (
                <>
                  Nothing called <span className="font-mono text-foreground">/{query}</span> here. Sent as written, the agent may still know it.
                </>
              ) : (
                'No commands here yet. Skills in ~/.agents/skills or this repository’s .agents/skills show up as /name.'
              )}
            </p>
          )}
          <p className="flex gap-3 border-t border-border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
            {ordered.length > 0 && <span>↑↓ to move</span>}
            {ordered.length > 0 && <span>Tab or Enter to pick</span>}
            <span>Esc to close</span>
            {active && <span className="ml-auto truncate">{effect(active)}</span>}
          </p>
        </div>
      )}
      <div
        onDragOver={attaches ? e => e.dataTransfer.types.includes('Files') && (e.preventDefault(), setOver(true)) : undefined}
        onDragLeave={() => setOver(false)}
        onDrop={attaches ? e => e.dataTransfer.files.length && (e.preventDefault(), setOver(false), attach(e.dataTransfer.files)) : undefined}
        className={`${over ? 'border-foreground/60' : 'border-border'} rounded-2xl border bg-card p-3 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.12)] transition-[border-color,box-shadow] focus-within:border-foreground/30 focus-within:shadow-[0_1px_2px_rgb(0_0_0/0.05),0_12px_32px_-12px_rgb(0_0_0/0.18)]`}
      >
        <Chosen files={attached} drop={i => setAttached(now => now.filter((_, at) => at !== i))} />
        <textarea
          ref={box}
          className="w-full resize-none bg-transparent text-sm outline-none"
          rows={2}
          aria-label={placeholder}
          data-testid="composer"
          placeholder={commandScope ? `${placeholder}. Type / for commands, @ for a file` : placeholder}
          value={text}
          role={open || mentioning ? 'combobox' : undefined}
          aria-expanded={mentioning ? found.length > 0 : open ? ordered.length > 0 : undefined}
          aria-controls={mentioning && found.length ? 'mention-menu' : open && ordered.length ? 'slash-menu' : undefined}
          aria-activedescendant={mentioning && shown ? `mention-${found.indexOf(shown)}` : open && active ? `slash-${active.name}` : undefined}
          onChange={e => (setText(e.target.value), setPicked(0), setFailed(null))}
          onPaste={e => attaches && e.clipboardData.files.length && (e.preventDefault(), attach(e.clipboardData.files))}
          onKeyDown={e => {
            if (mentioning && e.key === 'Escape') {
              e.preventDefault();
              setMentionOff(text);
              return;
            }
            if (mentioning && found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              setPicked((found.indexOf(shown!) + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
              return;
            }
            if (mentioning && shown && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
              e.preventDefault();
              pickFile(shown);
              return;
            }
            if (open && e.key === 'Escape') {
              e.preventDefault();
              setDismissed(text);
              return;
            }
            if (open && ordered.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              const at = ordered.indexOf(active!);
              setPicked((at + (e.key === 'ArrowDown' ? 1 : ordered.length - 1)) % ordered.length);
              return;
            }
            // Picking fills the name in; with it complete, Enter sends as usual.
            if (open && active && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && active.name !== query))) {
              e.preventDefault();
              choose(active);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        {using && (
          <p className="mb-1.5 flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground" data-testid="using-command">
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-foreground">/{using.name}</span>
            <span className="truncate">{effect(using)}</span>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
          <div className="flex items-center gap-2">
            {attaches && (
              <>
                <input ref={picker} type="file" multiple hidden data-testid="attach" onChange={e => (attach(e.target.files), (e.target.value = ''))} />
                <button className="grid size-7 place-items-center rounded-full transition-colors hover:bg-muted hover:text-foreground" aria-label="Attach files" title="Attach files, or paste or drop them here" onClick={() => picker.current?.click()}>
                  <Paperclip size={13} />
                </button>
              </>
            )}
            {commandScope && (
              <button
                className="grid size-7 place-items-center rounded-full transition-colors hover:bg-muted hover:text-foreground"
                aria-label="Commands"
                title="Commands: skills, playbooks and actions"
                onClick={() => (setText(t => (t.startsWith('/') ? t : `/${t}`)), setDismissed(null), box.current?.focus())}
              >
                <Slash size={13} />
              </button>
            )}
            {composerActions.map(({ id, Component }) => (
              <Component key={id} sessionId={commandScope?.sessionId} insert={spoken => setText(current => `${current}${current && ' '}${spoken}`)} />
            ))}
            {pickMode && (
              <Menu
                aria-label="Mode"
                className="px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                title={composerModes.find(m => m.id === mode)?.hint ?? MAKE_CHANGES}
                label={composerModes.find(m => m.id === mode)?.label ?? 'Make changes'}
                items={[{ id: 'normal', label: 'Make changes', title: MAKE_CHANGES, active: mode === 'normal' }, ...composerModes.map(m => ({ id: m.id, label: m.label, title: m.hint, active: m.id === mode }))]}
                pick={setMode}
              />
            )}
            {busy && onStop && !(queues && (text.trim() || attached.length)) ? (
              <button className="grid size-7 place-items-center rounded-full bg-foreground text-background" onClick={onStop} aria-label="Stop">
                <Square size={12} />
              </button>
            ) : (
              <button
                className="grid size-7 place-items-center rounded-full bg-foreground text-background disabled:opacity-30"
                disabled={(!text.trim() && !attached.length) || (busy && !queues)}
                onClick={send}
                aria-label={busy ? 'Send when it is ready' : 'Send'}
                title={busy ? 'It reaches the agent at its next step' : undefined}
                data-testid="send"
              >
                <ArrowUp size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
      <Problem error={failed ?? error} />
      {suggestions && !text && (
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          {suggestions.map(idea => (
            <button
              key={idea}
              className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
              onClick={() => (setText(idea), box.current?.focus())}
            >
              {idea}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
