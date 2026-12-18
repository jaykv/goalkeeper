/**
 * Sharing one Bot or workflow as text: a Share button that hands you a link and a code, and a page that
 * shows whatever is pasted in full before you add it. Nothing is hosted: the link carries the thing
 * itself, after the #, which browsers never send to a server.
 */
import { every, type Project } from '@goalkeeper/sdk';
import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { api, useApi, useCommands, useProject } from '@goalkeeper/sdk/web';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy, Link2, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { Repo } from '../repos/api.ts';
import type { About, Ask, Disclosure } from './share.ts';

const CODE = /gk1\.([a-z][a-z0-9-]*)\.([A-Za-z0-9_-]+)/;
/** This goalkeeper's own paste page for a code. */
export const shareLink = (code: string) => `${location.origin}/share#${code}`;

/** A link anyone can open for a code: the public page unless GOALKEEPER_SHARE_PAGE says otherwise. */
export function linkFor(page: string | undefined, code: string): string {
  return !page || page === 'here' ? shareLink(code) : `${page}#${code}`;
}

/** `(code) => link` for sharing, pointing where this goalkeeper is set to (the public page by default). */
export function useShareLink(): (code: string) => string {
  const page = useApi<{ page: string }>('/share/page', { interval: false }).data?.page;
  return code => linkFor(page, code);
}

function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant={primary ? 'primary' : undefined}
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={14} /> : label.includes('link') ? <Link2 size={14} /> : <Copy size={14} />} {done ? 'Copied' : label}
    </Button>
  );
}

const AUTHOR_KEY = 'goalkeeper.shareAuthor';

/** For a page's header: `collection` is the record's kind, as in `/share/<collection>/…`. */
export function ShareButton({ collection, id, name }: { collection: string; id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const link = useShareLink();
  const box = useRef<HTMLDivElement>(null);
  const [author, setAuthor] = useState(() => localStorage.getItem(AUTHOR_KEY) ?? '');
  const signed = author.trim();
  const made = useQuery({
    queryKey: ['share', collection, id, signed],
    queryFn: () => api<{ code: string; left: string[]; version?: number }>(`/share/${collection}/make`, 'POST', { id, author: signed || undefined }),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => (document.removeEventListener('mousedown', away), document.removeEventListener('keydown', esc));
  }, [open]);
  return (
    <div ref={box} className="relative">
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Share2 size={14} /> Share
      </Button>
      {open && (
        <div role="dialog" aria-label={`Share ${name}`} className="absolute right-0 top-full z-30 mt-1 w-[22rem] max-w-[calc(100vw-2rem)] max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:mt-0 max-sm:w-auto max-sm:max-w-none space-y-2 rounded-xl border border-border bg-background p-3 text-sm shadow-lg">
          <p className="font-medium">Share {name}</p>
          <p className="text-xs text-muted-foreground">
            Anyone you send the link to can read it in their browser, even without goalkeeper, and add their own copy. It carries the setup only:
            secrets are blanked, and its memory, history and repository stay here. Nothing is uploaded: it lives in the link.
          </p>
          <Labeled label="Your name on it (optional)">
            <input
              className={field}
              value={author}
              maxLength={60}
              placeholder="Shown to whoever opens it"
              onChange={e => (setAuthor(e.target.value), localStorage.setItem(AUTHOR_KEY, e.target.value))}
            />
          </Labeled>
          <Problem error={made.error} />
          {made.data?.version && <p className="text-xs text-muted-foreground">Version {made.data.version}: it goes up when you share it again after a change.</p>}
          {made.data && (
            <>
              <textarea readOnly aria-label="Share code" className={`${field} h-20 resize-none font-mono text-[11px] leading-tight`} value={made.data.code} onFocus={e => e.currentTarget.select()} />
              <div className="flex flex-wrap gap-2">
                <CopyButton text={link(made.data.code)} label="Copy link" primary />
                <CopyButton text={made.data.code} label="Copy code" />
              </div>
              {made.data.left.length > 0 && (
                <ul className="list-disc pl-4 text-xs text-muted-foreground">
                  {made.data.left.map(l => <li key={l}>Left out: {l}</li>)}
                </ul>
              )}
            </>
          )}
          {made.isLoading && <p className="text-xs text-muted-foreground">Packing it up…</p>}
        </div>
      )}
    </div>
  );
}

interface Reviewed {
  kind: string;
  label: string;
  item: Record<string, any>;
  asks: Ask[];
  risky?: string;
  about?: About;
  disclosures?: Disclosure[];
  requires?: string[];
}

const DOES: Record<Disclosure['what'], string> = { runs: 'Runs on your machine', calls: 'Calls', does: 'Does', uses: 'Asks for', asks: 'Waits for you', stops: 'Stops' };

/** Everything it will do outside goalkeeper, in one place, read before it can be added. */
function Discloses({ shown, runners, read, onRead }: { shown: Reviewed; runners: { id: string; unavailable: string | null }[]; read: boolean; onRead: (v: boolean) => void }) {
  const list = shown.disclosures ?? [];
  const missing = (shown.requires ?? []).filter(r => r.startsWith('runner:') && !runners.some(x => x.id === r.slice(7) && !x.unavailable)).map(r => r.slice(7));
  const wanted = (shown.requires ?? []).filter(r => r.startsWith('fallback:')).map(r => r.slice(9));
  const chains = useApi<{ chains: { id: string }[] }>('/fallbacks', { interval: false, enabled: wanted.length > 0 });
  const noChain = wanted.filter(id => !chains.data?.chains.some(c => c.id === id));
  if (!list.length) return null;
  return (
    <Card className="space-y-2 text-sm">
      <p className="font-medium">What it will do</p>
      <ul className="space-y-1" data-testid="share-discloses">
        {list.map(d => (
          <li key={`${d.what}:${d.detail}`} className="flex gap-2">
            <span className="shrink-0 text-xs text-muted-foreground">{DOES[d.what]}</span>
            {/* Commands, addresses and tools are shown as typed; plain words read as words. */}
            {d.what === 'asks' || d.what === 'stops' ? <span className="text-xs">{d.detail}</span> : <code className="break-all rounded bg-muted px-1 font-mono text-xs">{d.detail}</code>}
          </li>
        ))}
      </ul>
      {missing.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Not set up here: {missing.join(', ')}. It uses the agent you pick below instead.</p>}
      {noChain.length > 0 && !chains.isLoading && <p className="text-xs text-amber-700 dark:text-amber-400">No fallback chain here named {noChain.join(', ')}: its turns use whichever chain matches.</p>}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={read} onChange={e => onRead(e.target.checked)} data-testid="share-read" />
        I have read what it will do
      </label>
    </Card>
  );
}

const NAMES: Record<string, string> = { bots: 'Bot', workflows: 'workflow' };
const triggerText = (t: any) =>
  t?.kind === 'schedule' ? `Runs ${every(t.everyMinutes)}` : t?.kind === 'event' ? `Runs when: ${t.event}${t.match ? ` (${t.match})` : ''}` : 'Runs when you start it';

/** Every step by title, nested as it runs. */
function Steps({ steps, depth = 0 }: { steps: any[]; depth?: number }) {
  return (
    <ol className={`space-y-0.5 ${depth ? 'mt-0.5 border-l border-border pl-3' : 'list-decimal pl-5'}`}>
      {steps.map((s, i) => (
        <li key={s.id ?? i} className="text-sm">
          {s.title} <span className="text-xs text-muted-foreground">· {s.kind}{s.command ? `: ${s.command}` : ''}{s.url ? `: ${s.method ?? 'GET'} ${s.url}` : ''}{s.measure?.command ? ` · measured by ${s.measure.command}` : ''}</span>
          {s.kind === 'branch' && <Steps steps={[...(s.then ?? []), ...(s.else ?? [])]} depth={depth + 1} />}
          {s.kind === 'repeat' && <Steps steps={s.steps ?? []} depth={depth + 1} />}
          {s.kind === 'parallel' && (s.branches ?? []).map((b: any[], j: number) => <Steps key={j} steps={b} depth={depth + 1} />)}
        </li>
      ))}
    </ol>
  );
}

/** What agents will be told is shown in full: it steers them. */
function Preview({ shown, starter = false }: { shown: Reviewed; starter?: boolean }) {
  const { item, kind } = shown;
  const line = (label: string, value: unknown) =>
    value ? (
      <p>
        <b className="font-medium">{label}</b> <span className="whitespace-pre-wrap">{String(value).split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i} className="rounded bg-muted px-1 font-mono text-[0.85em]">{part}</code> : part))}</span>
      </p>
    ) : null;
  return (
    <Card className="space-y-2 text-sm" >
      <div data-testid="share-preview" className="space-y-2">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{starter ? 'Starter' : 'Shared'} {NAMES[kind] ?? shown.label}</p>
        <p className="text-lg font-medium">{item.name}</p>
        {shown.about && (shown.about.version || shown.about.author) && (
          <p className="text-xs text-muted-foreground">
            {[shown.about.version && `Version ${shown.about.version}`, shown.about.author && `shared by ${shown.about.author}`, shown.about.madeAt && new Date(shown.about.madeAt).toLocaleDateString()].filter(Boolean).join(' · ')}
          </p>
        )}
        {kind === 'bots' ? (
          <>
            {line('Goal', item.goal)}
            {line('How you know', item.measure)}
            {line('It may', item.may)}
            {line('Ask first', item.askFirst)}
            <p className="text-xs text-muted-foreground">
              {item.intervalMinutes ? `Wakes ${every(item.intervalMinutes)}` : 'Wakes when asked'}
              {item.investigators ? ` · ${item.investigators} investigators` : ''}
              {item.runner ? ` · made for ${item.runner}${item.model ? ` (${item.model})` : ''}` : ''}
            </p>
          </>
        ) : kind === 'workflows' ? (
          <>
            {line('', item.description)}
            <p className="text-xs text-muted-foreground">{triggerText(item.trigger)}</p>
            <Steps steps={item.steps ?? []} />
          </>
        ) : (
          <pre className="max-h-64 overflow-auto text-xs">{JSON.stringify(item, null, 2)}</pre>
        )}
      </div>
    </Card>
  );
}

export function SharePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [text, setText] = useState(() => params.get('code') ?? decodeURIComponent(location.hash.slice(1)));
  // Opened from the starter gallery: the code is ours, so the paste box stays out of the way.
  const fromGallery = params.get('from') === 'gallery' && !!params.get('code');
  const hasGallery = useCommands().some(c => c.id === 'gallery.open');
  const [keep, setKeep] = useState<string[]>([]);
  const [read, setRead] = useState(false);
  const [choice, setChoice] = useState({ repoId: '', projectId: '', runner: '' });
  const [added, setAdded] = useState<Error | null>(null);
  const [adding, setAdding] = useState(false);
  const current = useProject();
  const repos = useApi<Repo[]>('/repos');
  const projects = useApi<Project[]>('/projects');
  const runners = useApi<{ id: string; label: string; unavailable: string | null }[]>('/runners');
  const found = CODE.exec(text);
  const kind = found?.[1];
  const reviewed = useQuery({
    queryKey: ['share-review', found?.[0]],
    queryFn: () =>
      api<Reviewed>(`/share/${kind}/review`, 'POST', { text: found![0] }).catch(error => {
        throw /not found|no route|404/i.test(String(error?.message)) ? new Error(`Nothing here can take a shared ${NAMES[kind!] ?? kind}. Is its integration switched on?`) : error;
      }),
    enabled: !!found,
    retry: false,
  });
  // Another code: what was read was about the last one.
  useEffect(() => setRead(false), [found?.[0]]);
  // A shared link is read once; keep the address bar plain after that.
  useEffect(() => {
    if (location.hash.includes('gk1.')) history.replaceState(null, '', location.pathname + location.search);
  }, []);
  const shown = reviewed.data;
  const projectId = choice.projectId || (projects.data?.some(p => p.id === current) ? current : '');
  const project = projects.data?.find(p => p.id === projectId);
  const choosable = (repos.data ?? []).filter(r => !r.hidden && (!project || project.repoIds.includes(r.id)));
  const repoId = choosable.find(r => r.id === choice.repoId)?.id ?? choosable[0]?.id ?? '';
  const usable = (runners.data ?? []).filter(r => !r.unavailable);
  const runner = choice.runner || usable.find(r => r.id === shown?.item.runner)?.id || usable[0]?.id || '';
  const single = NAMES[shown?.kind ?? ''] ?? 'it';

  async function add() {
    setAdding(true);
    setAdded(null);
    try {
      const made = await api<{ id: string }>(`/share/${shown!.kind}/add`, 'POST', { text: found![0], keep, repoId, projectId: projectId || undefined, runner: runner || undefined });
      navigate(`/${shown!.kind}/${made.id}`);
    } catch (error) {
      setAdded(error as Error);
    } finally {
      setAdding(false);
    }
  }

  return (
    <Page width="xl" title="Add something shared">
      <div className="mx-auto max-w-xl space-y-3">
        {fromGallery ? (
          <Link to="/gallery" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft size={14} /> Starter gallery
          </Link>
        ) : (
        <Labeled label="Paste a shared Bot or workflow: its link or its code">
          <textarea
            autoFocus={!text}
            className={`${field} h-20 font-mono text-xs`}
            placeholder="https://…/share#gk1.bots.…  or  gk1.bots.…"
            value={text}
            onChange={e => setText(e.target.value)}
          />
        </Labeled>
        )}
        {text.trim() && !found && <p className="text-sm text-muted-foreground">That has no share code in it. A code starts with gk1.</p>}
        <Problem error={reviewed.error} />
        {shown && (
          <>
            <Preview shown={shown} starter={fromGallery} />
            {shown.risky && <p className="text-xs text-amber-700 dark:text-amber-400">Read it first: it {shown.risky}. It arrives switched off.</p>}
            <Discloses shown={shown} runners={runners.data ?? []} read={read} onRead={setRead} />
            {shown.asks.length > 0 && (
              <Card className="space-y-2 text-sm">
                <p className="font-medium">Off unless you say so</p>
                {shown.asks.map(a => (
                  <label key={a.id} className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={keep.includes(a.id)} onChange={e => setKeep(k => (e.target.checked ? [...k, a.id] : k.filter(x => x !== a.id)))} />
                    <span>
                      {a.title}
                      <span className={`block break-all text-xs text-muted-foreground ${/^[A-Z][^:{}]*$/.test(a.detail) ? '' : 'font-mono'}`}>{a.detail}</span>
                    </span>
                  </label>
                ))}
              </Card>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {(projects.data?.length ?? 0) > 0 && (
                <Labeled label="Project">
                  <select className={field} value={projectId} onChange={e => setChoice(c => ({ ...c, projectId: e.target.value, repoId: '' }))}>
                    <option value="">No project</option>
                    {projects.data!.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </Labeled>
              )}
              <Labeled label="Works in">
                <select className={field} value={repoId} onChange={e => setChoice(c => ({ ...c, repoId: e.target.value }))}>
                  {choosable.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Labeled>
              <Labeled label="Agent">
                <select className={field} value={runner} onChange={e => setChoice(c => ({ ...c, runner: e.target.value }))}>
                  {usable.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </Labeled>
            </div>
            {repos.data && !choosable.length && <p className="text-sm text-muted-foreground">A {single} works in a repository. <Link to="/settings/repos" className="underline underline-offset-2">Add a repository</Link>, then come back to this page.</p>}
            <Problem error={added} />
            <Button variant="primary" disabled={adding || !repoId || (!!shown.disclosures?.length && !read)} onClick={add}>
              Add this {single}
            </Button>
          </>
        )}
        {!text.trim() && (
          <p className="text-sm text-muted-foreground">
            Someone shared a Bot or workflow with you? Paste it above to see exactly what it is before anything is added. To share one of yours, open it and press Share.
            {hasGallery && <> Nothing to paste yet? <Link to="/gallery" className="underline underline-offset-2 hover:text-foreground">Browse the starter gallery</Link>.</>}
          </p>
        )}
      </div>
    </Page>
  );
}
