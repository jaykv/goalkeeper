/** Keeper's panels pinned onto a page: live, movable by their bar, folded or closed by the person. */
import type { Spec } from '@json-render/core';
import { api, useApi } from '@goalkeeper/sdk/web';
import { ChevronDown, ChevronUp, GripHorizontal, X } from 'lucide-react';
import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocation } from 'react-router';
import { Drawing } from '../generative-ui/web.tsx';
import type { Pin } from './server.ts';

type Drawn = Pin & { spec: Spec };
type Place = { x: number; y: number };

const KEY = 'goalkeeper.pins';
const read = (): Record<string, { place?: Place; folded?: boolean }> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
};

function PinCard({ pin, onClose }: { pin: Drawn; onClose: () => void }) {
  // On a phone a new pin arrives folded to its bar, so it does not cover the page it sits on.
  const [saved, setSaved] = useState(() => read()[pin.id] ?? (window.matchMedia('(max-width: 640px)').matches ? { folded: true } : {}));
  const keep = (next: typeof saved) => {
    setSaved(next);
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [pin.id]: next }));
  };
  // Dragging the bar moves the card; where it was left is remembered in this browser.
  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    // Otherwise the drag selects the page's text on its way.
    e.preventDefault();
    const card = e.currentTarget.parentElement!.getBoundingClientRect();
    const dx = e.clientX - card.left;
    const dy = e.clientY - card.top;
    let place: Place = { x: card.left, y: card.top };
    const move = (m: PointerEvent) => {
      place = { x: Math.max(0, Math.min(window.innerWidth - 80, m.clientX - dx)), y: Math.max(0, Math.min(window.innerHeight - 40, m.clientY - dy)) };
      setSaved(s => ({ ...s, place }));
    };
    const up = () => (window.removeEventListener('pointermove', move), window.removeEventListener('pointerup', up), keep({ ...read()[pin.id], place }));
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <section
      aria-label={pin.title}
      data-keeper
      data-testid="keeper-pin"
      className={`${saved.place ? 'fixed' : ''} pointer-events-auto z-30 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-background shadow-lg`}
      // A place kept from a wider window is pulled back on screen, so the card can always be reached.
      style={saved.place ? { left: Math.max(0, Math.min(saved.place.x, window.innerWidth - 80)), top: Math.max(0, Math.min(saved.place.y, window.innerHeight - 40)) } : undefined}
    >
      <header onPointerDown={drag} className="flex cursor-grab touch-none select-none items-center gap-1.5 border-b border-border bg-card px-2 py-1 active:cursor-grabbing">
        <GripHorizontal size={14} className="text-muted-foreground" />
        <h2 className="flex-1 truncate text-xs font-medium" title="Pinned by Keeper. Drag to move.">
          {pin.title}
        </h2>
        <button className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted" onClick={() => keep({ ...saved, folded: !saved.folded })} aria-label={saved.folded ? `Open ${pin.title}` : `Fold ${pin.title}`}>
          {saved.folded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
        <button className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted" onClick={onClose} aria-label={`Unpin ${pin.title}`}>
          <X size={14} />
        </button>
      </header>
      {!saved.folded && (
        <div className="max-h-[60vh] overflow-y-auto p-3">
          <Drawing spec={pin.spec} sessionId={pin.sessionId} />
        </div>
      )}
    </section>
  );
}

export function Pins() {
  const { pathname } = useLocation();
  const pins = useApi<Drawn[]>(`/helper/pins?page=${encodeURIComponent(pathname)}`, { interval: 2000 });
  if (!pins.data?.length) return null;
  const close = async (id: string) => (await api(`/helper/pins/${id}`, 'DELETE'), void pins.refetch());
  return (
    <div className="pointer-events-none fixed right-4 top-16 z-30 flex flex-col items-end gap-2">
      {pins.data.map(pin => (
        <PinCard key={pin.id} pin={pin} onClose={() => void close(pin.id)} />
      ))}
    </div>
  );
}
