/** Where things sit. An integration sets it; the shell draws by it. */
import { useSyncExternalStore } from 'react';

export interface Layout {
  rail: 'left' | 'right' | 'top' | 'bottom';
  panel: 'left' | 'right' | 'hidden';
  /** Pixels. */
  panelWidth: number;
  /** The corner the helper waits in. */
  helper: 'right' | 'left' | 'hidden';
  /** The address opened first. */
  start: string;
  /**
   * Per area ("rail", "panel", "tabs", "settings", or "page:<id>" for the sections of one page):
   * which ids to leave out, and which come first.
   */
  hidden: Record<string, string[]>;
  order: Record<string, string[]>;
}

export const DEFAULT_LAYOUT: Layout = { rail: 'left', panel: 'left', panelWidth: 256, helper: 'right', start: '/', hidden: {}, order: {} };

let current = DEFAULT_LAYOUT;
const watchers = new Set<() => void>();

export function setLayout(next: Layout): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  watchers.forEach(changed => changed());
}

export const useLayout = () =>
  useSyncExternalStore(
    changed => (watchers.add(changed), () => void watchers.delete(changed)),
    () => current,
  );

/** Applies an area's choices. What is never listed keeps its own place, after what is. */
export function arrange<T extends { id: string }>(items: T[], area: string, layout: Layout, keep: string[] = []): T[] {
  const first = layout.order[area] ?? [];
  const rank = (id: string) => (first.includes(id) ? first.indexOf(id) : first.length);
  return items.filter(i => keep.includes(i.id) || !layout.hidden[area]?.includes(i.id)).sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * Who keeps a layout someone changed on a page. The integration that stores looks registers itself;
 * with none, a change lasts until the page is reloaded.
 */
let keeper: ((next: Layout) => Promise<void>) | undefined;
export function keepLayoutsWith(save: ((next: Layout) => Promise<void>) | undefined): void {
  keeper = save;
}

/** Applies a change at once, and asks whoever keeps layouts to save it. */
export async function changeLayout(next: Layout): Promise<void> {
  setLayout(next);
  await keeper?.(next);
}

/** Whether a change made on a page will outlast a reload. */
export const layoutsKept = () => keeper !== undefined;
