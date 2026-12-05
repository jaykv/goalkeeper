/**
 * Keeper's hands in the window: it says what the person sees, and does what Keeper asks there
 * (go to a page, point at something, type into a form). It never presses a button for the person.
 */
import { api, runCommand, useApi, useCommands, useSlots } from '@goalkeeper/sdk/web';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { Action } from './server.ts';

/** Keeper's own panel is not part of the page it is talking about. */
const outside = (el: Element) => !el.closest('[data-keeper]');
const visible = (el: Element) => (el as HTMLElement).offsetParent !== null || el.getClientRects().length > 0;
const words = (el: Element) =>
  (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('title') || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim();

const SHOWN = 'h1, h2, h3, button, a[href], [role="button"], [role="tab"], label, input, textarea, select';

/** What is on screen, in order, for Keeper to read: headings, controls and fields. */
export function outline(): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const el of document.querySelectorAll(SHOWN)) {
    if (!outside(el) || !visible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const kind = /^h\d$/.test(tag) ? 'heading' : tag === 'a' ? 'link' : tag === 'label' ? 'field' : ['input', 'textarea', 'select'].includes(tag) ? 'input' : 'button';
    if (kind === 'input' && (el as HTMLInputElement).labels?.length) continue;
    const text = words(el).slice(0, 80);
    if (!text) continue;
    const line = `${kind}: ${text}`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length >= 120) break;
  }
  return lines;
}

/** The control best named by `target`: exact words first, then words that start or contain it. */
export function find(target: string, selector = `${SHOWN}, [data-testid]`): HTMLElement | undefined {
  const want = target.toLowerCase().trim();
  const all = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => outside(el) && visible(el));
  const named = (el: HTMLElement) => [words(el), el.dataset.testid ?? ''].map(w => w.toLowerCase());
  return (
    all.find(el => named(el).some(w => w === want)) ??
    all.find(el => named(el).some(w => w.startsWith(want))) ??
    all.find(el => named(el).some(w => w.includes(want)))
  );
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function field(label: string): Field | undefined {
  const want = label.toLowerCase().trim();
  const fields = [...document.querySelectorAll<Field>('input, textarea, select')].filter(el => outside(el) && visible(el));
  const names = (el: Field) =>
    [...(el.labels ?? [])].map(l => words(l)).concat(el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? '', el.name).map(n => n.toLowerCase().trim()).filter(Boolean);
  return fields.find(el => names(el).includes(want)) ?? fields.find(el => names(el).some(n => n.startsWith(want) || n.includes(want)));
}

/** Types as a person would, so React's own handlers see the change. */
function type(el: Field, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    if (el.checked !== /^(true|yes|on|1)$/i.test(value)) el.click();
    return;
  }
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

interface Spot {
  el: HTMLElement;
  note?: string;
  key: number;
}

/** A soft ring around what Keeper means, with its note beside it, until clicked or a few seconds pass. */
function Spotlight({ spot, onDone }: { spot: Spot; onDone: () => void }) {
  const [rect, setRect] = useState<DOMRect>(() => spot.el.getBoundingClientRect());
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      setRect(spot.el.getBoundingClientRect());
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    const timer = setTimeout(onDone, 8000);
    const clicked = () => onDone();
    spot.el.addEventListener('click', clicked);
    return () => (cancelAnimationFrame(frame), clearTimeout(timer), spot.el.removeEventListener('click', clicked));
  }, [spot, onDone]);
  const below = rect.bottom + 80 < window.innerHeight;
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-0 z-50" data-testid="keeper-spotlight">
      <div
        className="keeper-ring absolute rounded-lg"
        style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}
      />
      {spot.note && (
        <p
          className="absolute max-w-64 rounded-lg border border-border bg-background px-3 py-2 text-sm shadow-lg"
          style={{ left: Math.max(8, Math.min(rect.left, window.innerWidth - 272)), top: below ? rect.bottom + 12 : Math.max(8, rect.top - 64) }}
        >
          {spot.note}
        </p>
      )}
      <style>{`
        .keeper-ring{box-shadow:0 0 0 3px #34c29a,0 0 0 9999px rgb(0 0 0 / .18);transition:all .25s ease;animation:keeper-pulse 1.6s ease-in-out infinite}
        @keyframes keeper-pulse{50%{box-shadow:0 0 0 6px #34c29a88,0 0 0 9999px rgb(0 0 0 / .18)}}
        @media (prefers-reduced-motion:reduce){.keeper-ring{animation:none;transition:none}}
      `}</style>
    </div>
  );
}

const settle = () => new Promise(resolve => setTimeout(resolve, 350));

/**
 * Always running while the helper is on: reports the page as it changes, and carries out what Keeper
 * leaves for this window. `working` makes it listen closely while Keeper is busy.
 */
export function Driver({ working }: { working: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { rail, settings } = useSlots();
  const commands = useCommands();
  const mine = commands.filter(c => c.agent !== false);
  const [spot, setSpot] = useState<Spot>();
  // The last action this window has seen; until it has asked once, it starts from now.
  const [after, setAfter] = useState<number>();
  const last = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const path = `${location.pathname}${location.search}`;

  // Say where the person is, once the page has drawn.
  useEffect(() => {
    const report = () =>
      void api('/helper/view', 'POST', {
        path,
        title: document.querySelector('main h1, h1')?.textContent?.trim() || document.title,
        outline: outline(),
        pages: [...rail.map(r => ({ to: r.to, label: r.label })), ...settings.map(s => ({ to: `/settings/${s.id}`, label: `Settings: ${s.label}` }))],
        commands: mine.filter(c => !c.id.startsWith('go.') && !c.id.startsWith('settings.')).map(c => ({ id: c.id, label: c.label })),
      }).catch(() => {});
    const timer = setTimeout(report, 600);
    const again = setInterval(report, 15_000);
    return () => (clearTimeout(timer), clearInterval(again));
  }, [path, rail, settings, mine.length]);

  const polled = useApi<{ seq: number; actions: Action[] }>(`/helper/actions${after === undefined ? '' : `?after=${after}`}`, { interval: working ? 700 : 3000 });

  useEffect(() => {
    const data = polled.data;
    if (!data || busy.current) return;
    if (last.current === undefined) {
      last.current = data.seq;
      setAfter(data.seq);
      return;
    }
    const todo = data.actions.filter(a => a.seq > last.current!);
    if (!todo.length) return;
    busy.current = true;
    void (async () => {
      for (const action of todo) {
        last.current = action.seq;
        let result: string;
        try {
          result = await perform(action);
        } catch (error) {
          result = `Could not: ${(error as Error).message}`;
        }
        await api(`/helper/actions/${action.seq}`, 'POST', { result }).catch(() => {});
      }
      busy.current = false;
      setAfter(last.current);
    })();
  }, [polled.data]);

  async function perform(action: Action): Promise<string> {
    if (action.kind === 'go') {
      navigate(action.path!);
      await settle();
      return `The person is now on ${action.path}. On it: ${outline().slice(0, 40).join('; ') || 'nothing yet'}`;
    }
    if (action.kind === 'run') {
      const command = mine.find(c => c.id === action.command);
      if (!command) return `There is no command ${action.command} in this window.`;
      await runCommand(command, { navigate });
      await settle();
      return `Ran ${command.label}. The person is on ${window.location.pathname}.`;
    }
    await settle();
    if (action.kind === 'point') {
      const el = find(action.target!);
      if (!el) return `Nothing on ${path} reads "${action.target}". On it: ${outline().slice(0, 40).join('; ')}`;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setSpot({ el, note: action.note, key: action.seq });
      return `Showing "${words(el).slice(0, 80)}" to the person.`;
    }
    const done: string[] = [];
    const missed: string[] = [];
    let first: HTMLElement | undefined;
    for (const { label, value } of action.fields ?? []) {
      const el = field(label);
      if (!el || (el instanceof HTMLInputElement && el.type === 'password')) {
        missed.push(label);
        continue;
      }
      type(el, value);
      first ??= el;
      done.push(label);
    }
    if (first) {
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setSpot({ el: first, note: action.note ?? 'Filled in by Keeper. Check it, then save.', key: action.seq });
    }
    return [done.length && `Filled ${done.join(', ')}; the person checks and saves.`, missed.length && `No field called ${missed.join(', ')} here.`].filter(Boolean).join(' ');
  }

  return spot ? <Spotlight key={spot.key} spot={spot} onDone={() => setSpot(undefined)} /> : null;
}
