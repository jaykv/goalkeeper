/** The browser half of the integration contract: slots the shell renders and integrations fill. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, createElement, lazy, Suspense, useContext, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import type { Session } from './primitives.ts';

export interface RailItem {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  to: string;
  order: number;
  placement?: 'top' | 'bottom';
  /** Drawn over the icon's corner, for a count that should be seen from anywhere. */
  badge?: ComponentType;
}

/** What a command may use when it runs: the same in the palette, from a key, or when Keeper runs it. */
export interface CommandContext {
  navigate(to: string): void;
}

/**
 * Something a person can do in one step, named `<area>.<verb>` (`workflow.new`, `theme.toggle`). The
 * palette lists every command and Keeper can run them in your window, so a command only moves you or
 * changes how the app looks: anything that changes your data stays a page with its own Save, or a
 * proposal you apply.
 */
export interface Command {
  id: string;
  label: string;
  /** A heading the palette puts it under. */
  group?: string;
  keywords?: string[];
  /** A page to go to; or `run` for anything else. */
  to?: string;
  run?(ctx: CommandContext): void | Promise<void>;
  /** `false` keeps it from Keeper, for a command that only makes sense by hand. */
  agent?: boolean;
}

export interface ChatCommand {
  /** Typed after a slash: lower-case letters, digits and dashes. */
  name: string;
  description: string;
  /** What to type after it, if anything. */
  hint?: string;
  /** Only offered inside a session, where it has one to act on. */
  inSession?: boolean;
  /** Where it was typed. Throw to say why it cannot run here; the message stays in the box. */
  run(ctx: { sessionId?: string; repoId?: string; rest: string; navigate(to: string): void }): void | Promise<void>;
}

export const COMMAND_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;

export interface WebIntegration {
  /** Icons in the narrow rail on the far left. */
  rail?: RailItem[];
  /** `list` keeps the list column beside the page; without it the page has the width to itself (the list stays one press away). */
  routes?: { path: string; element: ReactNode; list?: boolean }[];
  /** Blocks in the list column beside the rail. */
  panel?: { id: string; order: number; Component: ComponentType }[];
  /** Tool tabs beside a session's chat. */
  sessionTabs?: { id: string; label: string; order: number; Component: ComponentType<{ session: Session }> }[];
  /** Buttons in a session's header. */
  sessionActions?: { id: string; Component: ComponentType<{ session: Session }> }[];
  /** Buttons in the composer: ones that add to what you are typing, and, inside a session, how its agent runs. */
  composerActions?: { id: string; Component: ComponentType<{ insert: (text: string) => void; sessionId?: string }> }[];
  /** Drawn at the end of a session's conversation. */
  chatBlocks?: { id: string; Component: ComponentType<{ sessionId: string }> }[];
  /** Always present, over everything: for what belongs to no one page. */
  overlays?: { id: string; Component: ComponentType }[];
  /**
   * Slash commands that act in the app instead of going to the agent: "/review" asks for a review.
   * Commands that rewrite the message for the agent are added on the server (`sessions.addCommands`).
   */
  chatCommands?: ChatCommand[];
  /** Choices in the composer's mode picker. */
  /** `hint` says in a line what the mode does, shown when the person points at the picker. */
  composerModes?: { id: string; label: string; hint?: string }[];
  /** Sections of Settings; `group` puts it under a heading with others of the same group. */
  settings?: { id: string; label: string; order: number; group?: string; Component: ComponentType }[];
  /** Things to do in one step, for the palette, keys and Keeper alike. */
  commands?: Command[];
}

export const defineWebIntegration = (integration: WebIntegration) => integration;

/**
 * A component that loads the first time it shows: give its file's import and its export's name.
 * Keep pages and settings in a file of their own and name them here, so the first load carries only
 * what every page needs. Parts named from the same file share one download.
 */
export function lazyPart<M extends Record<string, unknown>, K extends keyof M & string>(
  load: () => Promise<M>,
  name: K,
): M[K] extends ComponentType<infer P> ? ComponentType<P> : never {
  const Part = lazy(() => load().then(m => ({ default: m[name] as ComponentType<any> })));
  const Loaded = (props: any) => createElement(Suspense, { fallback: null }, createElement(Part, props));
  Loaded.displayName = name;
  return Loaded as any;
}

/** Everything contributed by the integrations that are switched on. */
export const SlotsContext = createContext<Required<WebIntegration> | null>(null);
export const useSlots = () => {
  const slots = useContext(SlotsContext);
  if (!slots) throw new Error('Slots are only available inside the shell');
  return slots;
};

/** Every command: those declared, plus going to each rail page (`go.<id>`) and Settings section (`settings.<id>`). */
export function useCommands(): Command[] {
  const { rail, settings, commands } = useSlots();
  return [
    ...rail.map(r => ({ id: `go.${r.id}`, label: r.label, group: 'Go to', to: r.to })),
    ...settings.map(s => ({ id: `settings.${s.id}`, label: `Settings: ${s.label}`, group: 'Go to', to: `/settings/${s.id}`, keywords: ['settings', s.group ?? ''] })),
    ...commands,
  ];
}

export async function runCommand(command: Command, ctx: CommandContext): Promise<void> {
  if (command.to) ctx.navigate(command.to);
  await command.run?.(ctx);
}

const PROJECT = 'goalkeeper.project';
const watchers = new Set<() => void>();

/** The project being looked at; empty for everything. */
export function setProject(id: string): void {
  localStorage.setItem(PROJECT, id);
  watchers.forEach(changed => changed());
}

export function useProject() {
  // With the integration off there is no switcher, so nothing may stay filtered.
  const on = useContext(SlotsContext)?.panel.some(block => block.id === 'projects');
  const chosen = useSyncExternalStore(
    changed => (watchers.add(changed), () => void watchers.delete(changed)),
    () => localStorage.getItem(PROJECT) ?? '',
  );
  return on ? chosen : '';
}

/** Keeps what belongs to the chosen project. `shared` also keeps what belongs to none. */
export function useInProject() {
  const project = useProject();
  return <T extends { projectId?: string }>(items: T[], { shared = false } = {}) =>
    project ? items.filter(i => i.projectId === project || (shared && !i.projectId)) : items;
}

const TOKEN = 'goalkeeper.token';

/** The server prints a link carrying the token; keep it in this browser and drop it from the URL. */
export function takeToken(fallback?: string): void {
  const match = /#token=([\w-]+)/.exec(location.hash);
  if (!match) {
    if (fallback) localStorage.setItem(TOKEN, fallback);
    return;
  }
  localStorage.setItem(TOKEN, match[1]!);
  history.replaceState(null, '', location.pathname + location.search);
}

/** A file behind the token, as a URL an <img> or <video> can show. */
export function signIn(token: string): void {
  localStorage.setItem(TOKEN, token.trim());
  location.reload();
}

export class Unauthorized extends Error {}

export async function fileUrl(path: string): Promise<string> {
  const response = await fetch(`/api${path}`, { headers: { 'x-goalkeeper-token': localStorage.getItem(TOKEN) ?? '' } });
  if (!response.ok) throw new Error(response.statusText);
  return URL.createObjectURL(await response.blob());
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { 'x-goalkeeper-token': localStorage.getItem(TOKEN) ?? '', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) throw new Unauthorized('Sign in with the access token.');
    throw new Error(data.error ?? response.statusText);
  }
  return data as T;
}

/**
 * Reads a route that answers with a stream of server-sent events, handing on each one's JSON as it comes.
 * Resolves when the server ends it; rejects when it is cut off or refused.
 */
export async function follow(path: string, onEvent: (event: unknown) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch(`/api${path}`, { headers: { 'x-goalkeeper-token': localStorage.getItem(TOKEN) ?? '' }, signal });
  if (!response.ok || !response.body) throw new Error(response.statusText || 'No stream');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (rest + value).split('\n\n');
    rest = parts.pop()!;
    for (const part of parts) {
      const data = part.split('\n').flatMap(line => (line.startsWith('data:') ? [line.slice(5).trimStart()] : [])).join('\n');
      if (data) onEvent(JSON.parse(data));
    }
  }
}

/** Live data: re-read every couple of seconds. */
export const useApi = <T,>(path: string, options: { enabled?: boolean; interval?: number | false } = {}) =>
  useQuery<T, Error>({
    queryKey: [path],
    queryFn: () => api<T>(path),
    refetchInterval: options.interval ?? 2000,
    enabled: options.enabled ?? true,
  });

/** A write that refreshes everything on success. */
export function useSend<V, R = unknown>(request: (input: V) => [path: string, method?: string, body?: unknown]) {
  const client = useQueryClient();
  return useMutation<R, Error, V>({
    mutationFn: input => {
      const [path, method = 'POST', body] = request(input);
      return api<R>(path, method, body);
    },
    onSuccess: () => client.invalidateQueries(),
  });
}
