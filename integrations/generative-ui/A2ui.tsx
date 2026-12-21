/**
 * Draws an A2UI surface with the app's own parts. What a person types changes the surface's data here; it
 * goes to the agent when they press a button. Loaded only when an agent draws one.
 */
import { Button, field, Markdown, Problem, Segmented, Toggle } from '@goalkeeper/sdk/ui';
import { useSend } from '@goalkeeper/sdk/web';
import {
  ArrowLeft, ArrowRight, Bell, BellOff, Calendar, CalendarDays, Camera, Check, Circle, CircleHelp, CircleUser, CircleX, CreditCard, Download, Ellipsis, EllipsisVertical, Eye, EyeOff,
  FastForward, Folder, Heart, HeartOff, House, Image as ImageIcon, Info, Lock, LockOpen, Mail, MapPin, Menu, Paperclip, Pause, Pencil, Phone, Play, Plus, Printer, RefreshCw, Rewind, Search,
  Send, Settings, Share2, ShoppingCart, SkipBack, SkipForward, Square, Star, StarHalf, StarOff, Trash2, TriangleAlert, Upload, User, Volume, Volume1, Volume2, VolumeX, X,
  type LucideIcon,
} from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { absolute, at, boundTo, failing, isJson, OWN, pressed, valueOf, written, type Json, type Scope, type Surface } from './a2ui.ts';
import { Figure } from './Drawn.tsx';

interface Drawing {
  surface: Surface;
  data: unknown;
  set(path: string, value: unknown): void;
  press(id: string, event: string, context: Json): void;
  busy: boolean;
}
const Now = createContext<Drawing | undefined>(undefined);

/** The catalog's icon names (Material's) as the app's own icons. */
const ICONS: Record<string, LucideIcon> = {
  accountCircle: CircleUser, add: Plus, arrowBack: ArrowLeft, arrowForward: ArrowRight, attachFile: Paperclip, calendarToday: Calendar, call: Phone, camera: Camera, check: Check, close: X,
  delete: Trash2, download: Download, edit: Pencil, event: CalendarDays, error: CircleX, fastForward: FastForward, favorite: Heart, favoriteOff: HeartOff, folder: Folder, help: CircleHelp,
  home: House, info: Info, locationOn: MapPin, lock: Lock, lockOpen: LockOpen, mail: Mail, menu: Menu, moreVert: EllipsisVertical, moreHoriz: Ellipsis, notificationsOff: BellOff,
  notifications: Bell, pause: Pause, payment: CreditCard, person: User, phone: Phone, photo: ImageIcon, play: Play, print: Printer, refresh: RefreshCw, rewind: Rewind, search: Search,
  send: Send, settings: Settings, share: Share2, shoppingCart: ShoppingCart, skipNext: SkipForward, skipPrevious: SkipBack, star: Star, starHalf: StarHalf, starOff: StarOff, stop: Square,
  upload: Upload, visibility: Eye, visibilityOff: EyeOff, volumeDown: Volume1, volumeMute: Volume, volumeOff: VolumeX, volumeUp: Volume2, warning: TriangleAlert,
};

const JUSTIFY: Record<string, string> = { center: 'justify-center', end: 'justify-end', spaceBetween: 'justify-between', spaceAround: 'justify-around', spaceEvenly: 'justify-evenly' };
const ALIGN: Record<string, string> = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' };
const HEADINGS: Record<string, string> = { h1: 'text-xl font-medium', h2: 'text-lg font-medium', h3: 'text-base font-medium', h4: 'text-sm font-medium', h5: 'text-sm font-medium' };
const IMAGES: Record<string, string> = { icon: 'size-6', avatar: 'size-10 rounded-full', smallFeature: 'max-h-24', mediumFeature: 'max-h-56', largeFeature: 'max-h-96', header: 'max-h-48 w-full' };

const words = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Media an agent points at is fetched only once you ask: the address itself could carry something out. */
function Media({ url, what, children }: { url: string; what: string; children: (url: string) => ReactNode }) {
  const [ok, setOk] = useState(/^data:image\/(png|jpeg|gif|webp);/.test(url));
  if (ok) return children(url);
  let host = '';
  try {
    host = new URL(url).protocol === 'https:' ? new URL(url).host : '';
  } catch {}
  return host ? (
    <Button size="sm" title={url} onClick={() => setOk(true)}>
      Show {what} from {host}
    </Button>
  ) : (
    <span className="text-xs text-muted-foreground">There was {what} here, at an address that cannot be opened.</span>
  );
}

function Children({ of, scope }: { of: unknown; scope: Scope }) {
  if (Array.isArray(of)) return of.map(id => <Part key={String(id)} id={String(id)} scope={scope} />);
  if (!isJson(of) || typeof of.componentId !== 'string' || typeof of.path !== 'string') return null;
  const path = absolute(of.path, scope);
  const items = at(scope.data, path);
  const keys = Array.isArray(items) ? items.map((_, i) => String(i)) : isJson(items) ? Object.keys(items) : [];
  return keys.map(key => <Part key={key} id={of.componentId as string} scope={{ ...scope, base: `${path}/${key}` }} />);
}

function Tabs({ tabs, scope }: { tabs: Json[]; scope: Scope }) {
  const [chosen, setChosen] = useState(0);
  const now = tabs[Math.min(chosen, tabs.length - 1)];
  return (
    <div className="space-y-3">
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((t, i) => (
          <button key={i} type="button" role="tab" aria-selected={t === now} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${t === now ? 'border-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`} onClick={() => setChosen(i)}>
            {words(valueOf(t.title, scope))}
          </button>
        ))}
      </div>
      {now && (
        <div role="tabpanel">
          <Part id={String(now.child)} scope={scope} />
        </div>
      )}
    </div>
  );
}

function Modal({ trigger, content, scope }: { trigger: string; content: string; scope: Scope }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      {/* The trigger is a component of the agent's: its press opens this instead of being sent. */}
      <div className="w-fit" onClickCapture={e => (e.stopPropagation(), dialog.current?.showModal())}>
        <Part id={trigger} scope={scope} />
      </div>
      <dialog ref={dialog} className="m-auto w-full max-w-lg rounded-xl border border-border bg-background p-4 text-foreground backdrop:bg-black/40" aria-label="More">
        <div className="space-y-3">
          <Part id={content} scope={scope} />
          <Button size="sm" onClick={() => dialog.current?.close()}>
            Close
          </Button>
        </div>
      </dialog>
    </>
  );
}

/** A field's name, itself, and what is not right once you have touched it. */
function Labelled({ label, wrong, children }: { label: string; wrong: string[]; children: (id: string) => ReactNode }) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  return (
    <div className="space-y-1" onBlur={() => setTouched(true)}>
      {label && (
        <label htmlFor={id} className="block text-xs text-muted-foreground">
          {label}
        </label>
      )}
      {children(id)}
      {touched && wrong.length > 0 && <p className="text-xs text-red-700 dark:text-red-400">{wrong[0]}</p>}
    </div>
  );
}

function Part({ id, scope }: { id: string; scope: Scope }) {
  const now = useContext(Now)!;
  const c = now.surface.components[id];
  // Still being written.
  if (!c) return <div className="h-5 w-full max-w-48 animate-pulse rounded bg-muted" aria-hidden />;
  const drawn = <Shape c={c} scope={scope} />;
  return typeof c.weight === 'number' ? (
    <div className="min-w-0" style={{ flexGrow: c.weight, flexBasis: 0 }}>
      {drawn}
    </div>
  ) : (
    drawn
  );
}

function Shape({ c, scope }: { c: Json; scope: Scope }) {
  const now = useContext(Now)!;
  const read = (name: string) => valueOf(c[name], scope);
  const say = (name: string) => words(read(name));
  const variant = String(c.variant ?? '');
  const wrong = failing(c, scope);
  // 0.9 as some agents still write it had its own names for a field's value.
  const bound = c.value ?? c.text ?? c.checked ?? c.selections;
  const value = valueOf(bound, scope);
  const path = boundTo(bound, scope);
  const [own, setOwn] = useState<unknown>();
  const held = path === undefined ? (own ?? value) : value;
  const write = (v: unknown) => (path === undefined ? setOwn(v) : now.set(path, v));

  if ((OWN as readonly string[]).includes(String(c.component))) {
    const { id: _, component, ...props } = c;
    return <Figure name={String(component)} props={valueOf(props, scope) as Json} />;
  }
  switch (c.component) {
    case 'Text': {
      const said = say('text');
      if (HEADINGS[variant]) return <h4 className={HEADINGS[variant]}>{said}</h4>;
      return variant === 'caption' ? <p className="text-xs text-muted-foreground">{said}</p> : <div className="text-sm"><Markdown>{said}</Markdown></div>;
    }
    case 'Icon': {
      const Icon = ICONS[say('name')] ?? Circle;
      return <Icon size={18} className="shrink-0 text-muted-foreground" aria-hidden />;
    }
    case 'Image':
      return <Media url={say('url')} what="a picture">{url => <img src={url} alt={say('description')} referrerPolicy="no-referrer" className={`${IMAGES[variant] ?? IMAGES.mediumFeature} rounded-lg ${c.fit === 'cover' ? 'object-cover' : 'object-contain'}`} />}</Media>;
    case 'Video':
      return <Media url={say('url')} what="a video">{url => <video src={url} controls className="max-h-96 w-full rounded-lg" />}</Media>;
    case 'AudioPlayer':
      return <Media url={say('url')} what="a recording">{url => <audio src={url} controls aria-label={say('description')} className="w-full" />}</Media>;
    case 'Row':
    case 'Column':
    case 'List': {
      const across = c.component === 'Row' || c.direction === 'horizontal';
      return (
        <div className={`flex gap-3 ${across ? `flex-row ${c.component === 'List' ? 'overflow-x-auto' : 'flex-wrap'} ${ALIGN[String(c.align)] ?? 'items-center'}` : `flex-col ${ALIGN[String(c.align)] ?? 'items-stretch'}`} ${JUSTIFY[String(c.justify)] ?? ''}`}>
          <Children of={c.children} scope={scope} />
        </div>
      );
    }
    case 'Card':
      return (
        <div className="min-w-0 rounded-lg border border-border bg-background p-3">
          <Part id={String(c.child)} scope={scope} />
        </div>
      );
    case 'Tabs':
      return <Tabs tabs={((c.tabs ?? c.tabItems) as Json[]).filter(isJson)} scope={scope} />;
    case 'Modal':
      return <Modal trigger={String(c.trigger ?? c.entryPointChild)} content={String(c.content ?? c.contentChild)} scope={scope} />;
    case 'Divider':
      return c.axis === 'vertical' ? <div className="w-px self-stretch bg-border" /> : <hr className="border-border" />;
    case 'Button': {
      const label = now.surface.components[String(c.child)];
      return (
        <Button
          size="sm"
          className="w-fit"
          variant={variant === 'primary' ? 'primary' : variant === 'borderless' || variant === 'text' ? 'ghost' : undefined}
          disabled={now.busy || wrong.length > 0}
          title={wrong[0]}
          onClick={() => {
            const does = pressed(c, scope);
            if (does && 'open' in does) window.open(does.open, '_blank', 'noopener,noreferrer');
            else if (does) now.press(String(c.id), does.event, does.context);
          }}
        >
          {label?.component === 'Text' ? words(valueOf(label.text, scope)) : <Part id={String(c.child)} scope={scope} />}
        </Button>
      );
    }
    case 'TextField': {
      const kind = String(c.variant ?? c.textFieldType ?? '');
      const type = kind === 'number' ? 'number' : kind === 'obscured' ? 'password' : kind === 'date' ? 'date' : 'text';
      return (
        <Labelled label={say('label')} wrong={wrong}>
          {id =>
            kind === 'longText' ? (
              <textarea id={id} className={field} rows={3} placeholder={say('placeholder')} value={words(held)} onChange={e => write(e.target.value)} />
            ) : (
              <input id={id} className={field} type={type} step="any" autoComplete="off" placeholder={say('placeholder')} value={words(held)} onChange={e => write(kind === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)} />
            )
          }
        </Labelled>
      );
    }
    case 'CheckBox':
      return (
        <Toggle checked={!!held} onChange={write}>
          {say('label')}
        </Toggle>
      );
    case 'ChoicePicker': {
      const options = (Array.isArray(c.options) ? c.options.filter(isJson) : []).map(o => ({ value: String(o.value), label: words(valueOf(o.label, scope)) }));
      const chosen = (Array.isArray(held) ? held : held === undefined || held === '' ? [] : [held]).map(String);
      const many = variant === 'multipleSelection' || Number(c.maxAllowedSelections) > 1;
      const label = say('label');
      if (!many && options.length <= 4) return <Segmented label={label || 'Choose one'} value={chosen[0] ?? ''} options={options} onChange={v => write([v])} />;
      return (
        <div className="space-y-1" role="group" aria-label={label || 'Choose'}>
          {label && <span className="block text-xs text-muted-foreground">{label}</span>}
          <div className="flex flex-wrap gap-2">
            {options.map(o => {
              const on = chosen.includes(o.value);
              return (
                <button key={o.value} type="button" aria-pressed={on} className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-foreground bg-foreground text-background' : 'border-border hover:border-foreground/40'}`} onClick={() => write(many ? (on ? chosen.filter(v => v !== o.value) : [...chosen, o.value]) : [o.value])}>
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    case 'Slider': {
      const min = Number(c.min ?? c.minValue ?? 0);
      const max = Number(c.max ?? c.maxValue ?? 100);
      return (
        <Labelled label={`${say('label') || 'Value'}: ${words(held)}`} wrong={wrong}>
          {id => <input id={id} type="range" className="w-full accent-foreground" min={min} max={max} step={typeof c.steps === 'number' ? (max - min) / c.steps : (max - min) % 1 === 0 && max - min >= 5 ? 1 : 'any'} value={Number(held ?? min)} onChange={e => write(Number(e.target.value))} />}
        </Labelled>
      );
    }
    case 'DateTimeInput': {
      const type = c.enableTime && c.enableDate !== false ? 'datetime-local' : c.enableTime ? 'time' : 'date';
      return (
        <Labelled label={say('label') || 'When'} wrong={wrong}>
          {id => <input id={id} className={field} type={type} min={say('min') || undefined} max={say('max') || undefined} value={words(held).slice(0, type === 'date' ? 10 : type === 'time' ? 5 : 16)} onChange={e => write(e.target.value)} />}
        </Labelled>
      );
    }
    default:
      return null;
  }
}

export default function A2ui({ sessionId, surface, building }: { sessionId: string; surface: Surface; building: boolean }) {
  const [data, setData] = useState(surface.data);
  const send = useSend<{ component: string; name: string; context: Json; data: unknown }>(body => [`/sessions/${sessionId}/surfaces/${encodeURIComponent(surface.id)}`, 'POST', body]);
  // The agent changed it. What you have typed since stands until then.
  const from = JSON.stringify(surface.data);
  useEffect(() => setData(JSON.parse(from)), [from]);
  const press = (component: string, name: string, context: Json) => send.mutate({ component, name, context, data });
  return (
    <Now.Provider value={{ surface, data, set: (path, value) => setData((d: unknown) => written(d, path, value)), press, busy: send.isPending || building }}>
      <div role="group" aria-label={surface.id.replace(/[-_]/g, ' ')} aria-busy={building} data-testid="surface">
        {surface.components.root || building ? <Part id="root" scope={{ data, base: '' }} /> : null}
      </div>
      <Problem error={send.error} />
    </Now.Provider>
  );
}
