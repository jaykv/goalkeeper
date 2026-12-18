/** Small pieces integrations share, on top of Mastra's components. */
import { Button } from '@mastra/playground-ui/components/Button';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Eye, EyeOff, LayoutList } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent as KeyEvent, type ReactNode } from 'react';
import { arrange, changeLayout, layoutsKept, useLayout } from './layout.ts';

const WIDTH = { xl: 'max-w-xl', '2xl': 'max-w-2xl', '3xl': 'max-w-3xl', '4xl': 'max-w-4xl', '5xl': 'max-w-5xl', '6xl': 'max-w-6xl' } as const;

/**
 * A page: its title and actions, then its body, both in one centered column `width` wide, so the title
 * sits over the content. `bleed` gives the body the whole area, edge to edge, for pages split into panes.
 */
export const Page = ({
  title,
  actions,
  children,
  bleed,
  width = '6xl',
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  bleed?: boolean;
  width?: keyof typeof WIDTH;
}) => (
  <>
    <header className={`shrink-0 px-6 pt-3 ${bleed ? 'border-b border-border pb-2' : 'pb-1'}`}>
      <div className={`mx-auto flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 ${bleed ? 'lg:flex-nowrap' : WIDTH[width]}`}>
        <h1 className="flex min-w-[10rem] items-center gap-2 text-[17px] font-semibold tracking-tight" data-testid="page-title">
          <span className="flex min-w-0 items-center gap-2 truncate">{title}</span>
        </h1>
        <div className="flex min-w-0 max-w-full shrink-0 items-center gap-2">{actions}</div>
      </div>
    </header>
    {bleed ? (
      <div className="gk-page-body relative min-h-0 flex-1 overflow-hidden">{children}</div>
    ) : (
      <div className="gk-page-body min-h-0 flex-1 overflow-auto px-6 pb-6 pt-2">
        <div className={`mx-auto w-full ${WIDTH[width]}`}>{children}</div>
      </div>
    )}
  </>
);

/**
 * A button that opens a short list to pick from: in place of a native select, so it looks like the rest
 * of the app, closes on Escape or a press outside, and moves with the arrow keys.
 */
export function Menu({
  label,
  items,
  pick,
  align = 'end',
  place = 'below',
  className = '',
  ...rest
}: {
  label: ReactNode;
  items: { id: string; label: ReactNode; hint?: ReactNode; title?: string; active?: boolean }[];
  pick: (id: string) => void;
  align?: 'start' | 'end';
  place?: 'below' | 'above';
  className?: string;
  'aria-label'?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const all = () => [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    (all().find(e => e.dataset.active === 'true') ?? all()[0])?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setOpen(false), box.current?.querySelector<HTMLElement>('button')?.focus();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const list = all();
      const at = list.indexOf(document.activeElement as HTMLElement);
      list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative min-w-0">
      <button
        type="button"
        aria-label={rest['aria-label']}
        title={rest.title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex min-w-0 items-center gap-1 rounded-md transition-colors ${open ? 'bg-muted text-foreground' : ''} ${className || 'px-2 py-1 text-xs text-muted-foreground hover:text-foreground'}`}
      >
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDown size={12} className="shrink-0 opacity-70" />
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute z-30 max-h-80 min-w-44 overflow-y-auto rounded-xl border border-border bg-background p-1 shadow-lg ${align === 'end' ? 'right-0' : 'left-0'} ${place === 'below' ? 'top-full mt-1' : 'bottom-full mb-1'}`}
        >
          {items.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              title={item.title}
              data-active={item.active ? 'true' : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-muted focus-visible:bg-muted ${item.active ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              onClick={() => (pick(item.id), setOpen(false))}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.hint && <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span>}
              {item.active && <Check size={13} className="shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-xl border border-border bg-card p-4 ${className}`}>{children}</div>
);

/** An on/off that takes effect at once, unlike a checkbox in a form that waits for Save. */
export function Toggle({ checked, onChange, children, disabled, title }: { checked: boolean; onChange: (on: boolean) => void; children?: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <label className={`inline-flex items-center gap-2 text-sm ${disabled ? 'opacity-50' : 'cursor-pointer'}`} title={title}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        // Off is an outlined track with a dark knob, so it reads as a switch at a glance, not a faded one.
        className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-foreground' : 'bg-transparent ring-1 ring-inset ring-muted-foreground/80'}`}
      >
        <span className={`inline-block rounded-full shadow-sm transition-transform ${checked ? 'size-3.5 translate-x-[16px] bg-background' : 'size-3 translate-x-[3px] bg-muted-foreground'}`} />
      </button>
      {children}
    </label>
  );
}

/** One of a few choices, all in view: for short fixed lists where a dropdown would hide the options. Arrow keys move. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: ReactNode; style?: CSSProperties }[]; onChange: (v: T) => void }) {
  const move = (e: KeyEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex(o => o.value === value);
    const next = options[(i + step + options.length) % options.length]!;
    onChange(next.value);
    (e.currentTarget.querySelectorAll('button')[options.indexOf(next)] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <div className="space-y-1">
      <span className="block text-xs text-muted-foreground">{label}</span>
      <div role="radiogroup" aria-label={label} onKeyDown={move} className="flex w-full gap-0.5 rounded-lg bg-muted p-0.5">
        {options.map(o => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={o.value === value ? 0 : -1}
            onClick={() => onChange(o.value)}
            style={o.style}
            className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-sm transition-colors ${o.value === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type Note = { id: number; text: string; error?: boolean; undo?: () => void };
let notes: Note[] = [];
let noteId = 0;
const noteWatchers = new Set<() => void>();
const setNotes = (next: Note[]) => ((notes = next), noteWatchers.forEach(w => w()));
const dropNote = (id: number) => setNotes(notes.filter(n => n.id !== id));

/**
 * A short line at the foot of the screen saying what just happened, for an action whose result is
 * not in view, or that can be taken back (`undo`). It goes by itself after a few seconds; an error
 * stays until closed, since it may be the only place you learn why something did not happen.
 */
export function say(text: string, options: { undo?: () => void; error?: boolean } = {}) {
  const note = { id: ++noteId, text, ...options };
  setNotes([...notes.slice(-2), note]);
  if (!note.error) setTimeout(() => dropNote(note.id), note.undo ? 8000 : 4000);
}

/** Where `say` lines appear. The shell draws it once. */
export function Notes() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watch = () => redraw(n => n + 1);
    noteWatchers.add(watch);
    return () => void noteWatchers.delete(watch);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2">
      {notes.map(n => (
        <div
          key={n.id}
          role={n.error ? 'alert' : 'status'}
          className={`gk-pop pointer-events-auto flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm shadow-lg ${n.error ? 'border-red-300 bg-card text-red-800 dark:border-red-900 dark:text-red-300' : 'border-border bg-foreground text-background'}`}
        >
          <span>{n.text}</span>
          {n.undo && (
            <button className="font-medium underline underline-offset-2" onClick={() => (n.undo!(), dropNote(n.id))}>
              Undo
            </button>
          )}
          {(n.error || n.undo) && (
            <button aria-label="Close" className="-mr-1 opacity-60 hover:opacity-100" onClick={() => dropNote(n.id)}>
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** What a place looks like with nothing in it yet: what will appear, and how to get there. */
export const Empty = ({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) =>
  children === 'Loading…' ? (
    // The shape of what is coming, quietly pulsing, rather than a word.
    <div role="status" aria-label="Loading" className="space-y-3 py-6">
      {[92, 76, 84].map(w => (
        <div key={w} className="h-3.5 animate-pulse rounded-full bg-muted" style={{ width: `${w}%` }} />
      ))}
    </div>
  ) : (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-10 text-center">
      {icon && <span className="text-muted-foreground">{icon}</span>}
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );

export const Problem = ({ error }: { error: Error | null | undefined }) =>
  error ? (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {error.message}
    </p>
  ) : null;

export const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground/40';

export const Labeled = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="text-xs text-muted-foreground">{label}</span>
    {children}
  </label>
);

export const ago = (at: number) => {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

export { Button };

/**
 * A button that asks in place before it acts, instead of the browser's confirm box:
 * the first click shows the question with Cancel and the act; Enter gives it, Escape backs off.
 * `detail` shows words the person should read first, such as an agent's text sent as theirs.
 */
export function AskFirst({
  ask,
  yes,
  detail,
  onYes,
  children,
  ...button
}: { ask: string; yes: string; detail?: string; onYes: () => void; children: ReactNode } & Omit<ComponentProps<typeof Button>, 'onClick' | 'children'>) {
  const [asking, setAsking] = useState(false);
  // Which way the question opens: under the button, toward whichever side has room.
  const [side, setSide] = useState<'left' | 'right'>('right');
  const box = useRef<HTMLSpanElement>(null);
  const back = (refocus = true) => {
    setAsking(false);
    // After backing off, focus returns to the button the person pressed.
    if (refocus) setTimeout(() => box.current?.querySelector('button')?.focus());
  };
  useEffect(() => {
    if (!asking) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && back(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [asking]);
  return (
    // The question opens beside the button instead of replacing it, so nothing around it moves.
    <span ref={box} className="relative inline-flex">
      <Button
        {...button}
        aria-expanded={asking}
        onClick={() => {
          if (asking) return back();
          const at = box.current?.getBoundingClientRect();
          // A button in the left half opens rightward, one in the right half leftward: toward the room.
          setSide(at && at.left + at.width / 2 < window.innerWidth / 2 ? 'left' : 'right');
          setAsking(true);
        }}
      >
        {children}
      </Button>
      {asking && (
        <span
          role="dialog"
          aria-label={ask}
          className={`gk-pop absolute top-full z-30 mt-1.5 block w-72 space-y-2 rounded-xl border border-border bg-card p-3 text-left shadow-lg ${side === 'right' ? 'right-0' : 'left-0'}`}
          onKeyDown={e => e.key === 'Escape' && (e.stopPropagation(), back())}
        >
          <span className="block text-sm">{ask}</span>
          {detail && <span className="block max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border px-2 py-1 text-xs">{detail}</span>}
          <span className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => back()}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              autoFocus
              onClick={() => {
                setAsking(false);
                onYes();
              }}
            >
              {yes}
            </Button>
          </span>
        </span>
      )}
    </span>
  );
}

// Markdown brings a parser and most of the UI kit's menus with it: loaded the first time any shows.
const MarkdownRenderer = lazy(() => import('@mastra/playground-ui/components/MarkdownRenderer').then(m => ({ default: m.MarkdownRenderer })));

/** Mastra's markdown renderer, loaded on first use; until then the text shows as written. */
export const Markdown = (props: ComponentProps<typeof MarkdownRenderer>) => (
  <Suspense fallback={<div className={`whitespace-pre-wrap ${props.className ?? ''}`}>{props.children}</div>}>
    <MarkdownRenderer {...props} />
  </Suspense>
);

export interface Section {
  id: string;
  /** What it is called while arranging. */
  label: string;
  node: ReactNode;
  /** Kept below a "Show more" fold so the page opens calm. The person's choice to open it is remembered. */
  later?: boolean;
}

/**
 * A page's sections, in the order the person chose and without the ones they hid. "Arrange" lets
 * them move and hide sections in place; the choice is kept with their theme.
 */
export function Sections({ page, sections, className = 'space-y-4' }: { page: string; sections: Section[]; className?: string }) {
  const layout = useLayout();
  const [arranging, setArranging] = useState(false);
  const area = `page:${page}`;
  const hidden = layout.hidden[area] ?? [];
  const shown = arrange(sections, area, layout);
  const all = arranging ? arrange(sections, area, { ...layout, hidden: { ...layout.hidden, [area]: [] } }) : shown;
  const save = (order: string[], hide: string[]) =>
    void changeLayout({ ...layout, order: { ...layout.order, [area]: order }, hidden: { ...layout.hidden, [area]: hide } });
  const move = (id: string, by: number) => {
    const ids = all.map(s => s.id);
    const at = ids.indexOf(id);
    const to = Math.max(0, Math.min(ids.length - 1, at + by));
    ids.splice(to, 0, ...ids.splice(at, 1));
    save(ids, hidden);
  };
  const foldKey = `goalkeeper.more.${page}`;
  const [more, setMore] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(foldKey) === '1');
  const openMore = (open: boolean) => {
    setMore(open);
    try {
      localStorage.setItem(foldKey, open ? '1' : '0');
    } catch {}
  };
  const first = all.filter(s => !s.later);
  const rest = all.filter(s => s.later);
  const list = arranging ? all : [...first, ...(more ? rest : [])];
  const toggle = (id: string) => save(all.map(s => s.id), hidden.includes(id) ? hidden.filter(h => h !== id) : [...hidden, id]);
  const bar = (
    <div className="flex justify-end gap-2 text-xs">
      {arranging && (
        <span className="mr-auto self-center text-muted-foreground">
          Move sections or hide them.{' '}
          {layoutsKept() ? 'Kept with your theme.' : 'Turn on Themes to keep this after a reload.'}
        </span>
      )}
      {!arranging && hidden.length > 0 && <span className="self-center text-muted-foreground">{hidden.length} hidden</span>}
      <button
        className={`flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${arranging ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-card hover:text-foreground'}`}
        onClick={() => setArranging(!arranging)}
        aria-pressed={arranging}
        data-testid={`arrange-${page}`}
      >
        {arranging ? <Check size={13} /> : <LayoutList size={13} />} {arranging ? 'Done' : 'Arrange'}
      </button>
    </div>
  );
  return (
    <div className={className}>
      {/* Arranging is rare: its button waits at the end, and moves to the top while you arrange. */}
      {arranging && bar}
      {list.map((s, i) =>
        arranging ? (
          <div key={s.id} className={`rounded-xl border border-dashed border-border p-2 ${hidden.includes(s.id) ? 'opacity-50' : ''}`}>
            <div className="mb-2 flex items-center gap-1 text-xs">
              <span className="flex-1 font-medium">{s.label}</span>
              <button className="rounded p-1 hover:bg-muted disabled:opacity-30" disabled={i === 0} onClick={() => move(s.id, -1)} aria-label={`Move ${s.label} up`}>
                <ArrowUp size={14} />
              </button>
              <button className="rounded p-1 hover:bg-muted disabled:opacity-30" disabled={i === all.length - 1} onClick={() => move(s.id, 1)} aria-label={`Move ${s.label} down`}>
                <ArrowDown size={14} />
              </button>
              <button className="rounded p-1 hover:bg-muted" onClick={() => toggle(s.id)} aria-label={`${hidden.includes(s.id) ? 'Show' : 'Hide'} ${s.label}`}>
                {hidden.includes(s.id) ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            {!hidden.includes(s.id) && <div className="pointer-events-none select-none">{s.node}</div>}
          </div>
        ) : (
          <div key={s.id}>{s.node}</div>
        ),
      )}
      {!arranging && rest.length > 0 && (
        <button
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
          onClick={() => openMore(!more)}
          aria-expanded={more}
          data-testid={`more-${page}`}
        >
          {more ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {more ? 'Show less' : `Show ${rest.length} more: ${rest.map(s => s.label).join(', ')}`}
        </button>
      )}
      {!arranging && bar}
    </div>
  );
}
