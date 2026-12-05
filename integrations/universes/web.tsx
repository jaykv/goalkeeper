import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import type { UniverseInfo } from '@goalkeeper/sdk/server';
import { useQuery } from '@tanstack/react-query';
import { Orbit } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Review } from './bundle.ts';
import type { OutlineGroup } from './selection.ts';
import { SharePage } from './Share.tsx';

/** Everything on screen belongs to the universe being left, so start the page over. */
async function enter(id: string) {
  await api('/universes/switch', 'POST', { id });
  location.assign('/');
}

interface Repo {
  id: string;
  name: string;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

/** Everything is taken until you untick it, group by group or one at a time. */
function Picker({ groups, exclude, onChange }: { groups: OutlineGroup[]; exclude: string[]; onChange: (exclude: string[]) => void }) {
  const set = (ids: string[], on: boolean) => onChange(on ? exclude.filter(e => !ids.includes(e)) : [...new Set([...exclude, ...ids])]);
  return (
    <div className="space-y-1">
      {groups.map(group => {
        const ids = group.items.map(i => i.id);
        const taken = ids.filter(id => !exclude.includes(id)).length;
        return (
          <div key={group.label} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              aria-label={`All of ${group.label}`}
              checked={taken === ids.length}
              ref={box => {
                if (box) box.indeterminate = taken > 0 && taken < ids.length;
              }}
              onChange={e => set(ids, e.target.checked)}
            />
            <details className="min-w-0 flex-1">
              <summary className="cursor-pointer">
                {group.label} ({taken} of {ids.length})
              </summary>
              {group.items.map(item => (
                <label key={item.id} className="flex items-center gap-2 break-all text-xs">
                  <input type="checkbox" checked={!exclude.includes(item.id)} onChange={e => set([item.id], e.target.checked)} />
                  {item.label}
                </label>
              ))}
            </details>
          </div>
        );
      })}
    </div>
  );
}

function Share({ universe }: { universe: UniverseInfo }) {
  const [personal, setPersonal] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [repo, setRepo] = useState('');
  const repos = useApi<Repo[]>('/repos');
  const [picked, setPicked] = useState<string[]>();
  const contents = useQuery({ queryKey: ['universe-outline', universe.id, personal], queryFn: () => api<{ groups: OutlineGroup[]; exclude: string[] }>('/universes/outline', 'POST', { id: universe.id, personal }) });
  const exclude = picked ?? contents.data?.exclude ?? [];
  const pack = useSend<void, { text: string; json?: string; needs: string[]; alsoLeft: string[]; records: Record<string, number> }>(() => ['/universes/export', 'POST', { id: universe.id, personal, passphrase, exclude }]);
  const save = useSend<void, { file: string }>(() => ['/universes/save', 'POST', { id: universe.id, repo, exclude }]);
  return (
    <div className="space-y-2 border-t border-border pt-2">
      <Labeled label="Who is it for?">
        <select className={field} value={String(personal)} onChange={e => (setPersonal(e.target.value === 'true'), pack.reset())}>
          <option value="false">Others: no credentials, no folder paths, nothing agents learned</option>
          <option value="true">Me, on another machine: everything but sessions, locked with a passphrase</option>
        </select>
      </Labeled>
      {personal && (
        <Labeled label="Passphrase, 12 characters or more. There is no way to recover it.">
          <input className={field} type="password" autoComplete="new-password" value={passphrase} onChange={e => setPassphrase(e.target.value)} />
        </Labeled>
      )}
      <p className="text-xs text-muted-foreground">What to include. Your choice is remembered for next time.</p>
      <Picker groups={contents.data?.groups ?? []} exclude={exclude} onChange={next => (setPicked(next), pack.reset())} />
      <Button size="sm" onClick={() => pack.mutate()}>
        Package it
      </Button>
      <Problem error={pack.error ?? save.error} />
      {pack.data && (
        <>
          <textarea className={`${field} font-mono text-xs`} rows={4} readOnly value={pack.data.text} aria-label="The packaged universe" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(pack.data!.text)}>
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={() => download(`${universe.name}.universe`, pack.data!.json ?? pack.data!.text)}>
              Download {pack.data.json ? 'readable file' : 'file'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Holds {Object.entries(pack.data.records).map(([k, n]) => `${n} ${k}`).join(', ') || 'settings only'}.
            {pack.data.needs.length > 0 && ` To be given again where it lands: ${pack.data.needs.join('; ')}.`}
            {pack.data.alsoLeft.length > 0 && ` Also left out: ${pack.data.alsoLeft.join('; ')}.`}
          </p>
        </>
      )}
      {!personal && (repos.data?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <Labeled label="Or keep it in a repository">
            <select className={field} value={repo} onChange={e => setRepo(e.target.value)}>
              <option value="">Choose…</option>
              {repos.data!.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Labeled>
          <Button size="sm" disabled={!repo || !universe.current} onClick={() => save.mutate()}>
            Save and commit
          </Button>
          {save.data && <p className="text-xs text-muted-foreground">Committed {save.data.file}. Pushing is yours to do.</p>}
        </div>
      )}
    </div>
  );
}

interface Source {
  text?: string;
  source?: { repo: string; file: string };
  into?: string;
}

function Reviewing({ from, passphrase, review, done }: { from: Source; passphrase: string; review: Review & { locked: boolean }; done: () => void }) {
  const here = useApi<UniverseInfo[]>('/universes').data?.find(u => u.current);
  const [exclude, setExclude] = useState<string[]>([]);
  const [merge, setMerge] = useState(false);
  const [approved, setApproved] = useState<string[]>([]);
  const [mine, setMine] = useState(false);
  const [name, setName] = useState(review.name);
  const [folders, setFolders] = useState<Record<string, string>>({});
  const bring = useSend<void, { id: string; skipped: string[]; needs: string[] }>(() => [
    '/universes/import',
    'POST',
    {
      ...from,
      ...(merge ? { into: here?.id } : {}),
      exclude,
      passphrase,
      name,
      approve: mine ? 'all' : approved,
      repos: Object.fromEntries(review.repos.flatMap(r => (folders[r.id] ? [[r.id, { path: folders[r.id] }]] : []))),
    },
  ]);
  if (bring.data) {
    return (
      <Card className="space-y-2">
        <p className="text-sm font-medium">It is here.</p>
        {[...bring.data.skipped, ...bring.data.needs.map(n => `Still needed: ${n}`)].map(line => (
          <p key={line} className="break-words text-xs">
            {line}
          </p>
        ))}
        <div className="flex gap-2">
          <Button size="sm" variant="primary" onClick={() => void (bring.data!.id === here?.id ? location.assign('/') : enter(bring.data!.id))}>
            {bring.data.id === here?.id ? 'Show it' : 'Switch to it'}
          </Button>
          <Button size="sm" variant="ghost" onClick={done}>
            Later
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-medium">{review.name}</p>
        <p className="text-xs text-muted-foreground">{review.description}</p>
      </div>
      {!from.into && (
        <Labeled label="Where it goes">
          <select className={field} value={String(merge)} onChange={e => setMerge(e.target.value === 'true')}>
            <option value="false">A universe of its own</option>
            <option value="true">Into “{here?.name}”, adding to what is there</option>
          </select>
        </Labeled>
      )}
      {!from.into && !merge && (
        <Labeled label="Call it">
          <input className={field} value={name} onChange={e => setName(e.target.value)} />
        </Labeled>
      )}
      <p className="text-xs text-muted-foreground">Take all of it, or only parts.</p>
      <Picker groups={review.outline} exclude={exclude} onChange={setExclude} />
      <p className="text-xs text-muted-foreground">What it would tell your agents:</p>
      {review.contents.map(part => (
        <details key={part.label} className="text-xs">
          <summary className="cursor-pointer">
            {part.label} ({part.entries.length})
          </summary>
          {part.entries.map((entry, i) => (
            <p key={i} className="break-words border-l border-border pl-2 text-muted-foreground">
              {entry}
            </p>
          ))}
        </details>
      ))}
      {review.repos.map(r => (
        <Labeled key={r.id} label={`Repository ${r.name}: ${r.url ? `will be cloned from ${r.url}, or use a folder` : r.path ? `found at ${r.path}, or another folder` : 'give its folder, or leave empty to skip it'}`}>
          <input className={field} value={folders[r.id] ?? ''} onChange={e => setFolders({ ...folders, [r.id]: e.target.value })} />
        </Labeled>
      ))}
      {review.ask.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">Off unless you say yes. Each runs something, sends something or removes a safeguard.</p>
          {review.locked && review.personal && (
            <label className="flex items-start gap-2 text-sm font-medium">
              <input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} />
              This is my own universe: restore all of it as it was
            </label>
          )}
          {review.ask.map(item => (
            <label key={item.id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                disabled={mine}
                checked={mine || approved.includes(item.id)}
                onChange={e => setApproved(e.target.checked ? [...approved, item.id] : approved.filter(a => a !== item.id))}
              />
              <span className="min-w-0">
                {item.title}
                <span className="block break-words text-xs text-muted-foreground">{item.detail}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <Problem error={bring.error} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={bring.isPending} onClick={() => bring.mutate()}>
          {from.into ? 'Update' : 'Import'}
        </Button>
        <Button size="sm" variant="ghost" onClick={done}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

function Import({ updating, done }: { updating?: UniverseInfo; done: () => void }) {
  const [text, setText] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [address, setAddress] = useState('');
  const [from, setFrom] = useState<Source>(updating?.source ? { source: updating.source, into: updating.id } : {});
  const repos = useApi<Repo[]>('/repos');
  const found = useSend<void, { file: string; name: string; description: string }[]>(() => ['/universes/repository', 'POST', { repo: address }]);
  const look = useSend<Source, Review & { locked: boolean }>(source => ['/universes/review', 'POST', { ...source, passphrase }]);
  const open = (source: Source) => (setFrom(source), look.mutate(source));
  const close = () => (look.reset(), setFrom({}), setText(''), done());

  if (look.data) return <Reviewing from={from} passphrase={passphrase} review={look.data} done={close} />;
  if (updating?.source) {
    return (
      <Card className="space-y-2">
        <p className="text-sm">
          Take the latest “{updating.name}” from {updating.source.file}. What is only here stays.
        </p>
        <Problem error={look.error} />
        <Button size="sm" onClick={() => look.mutate(from)}>
          Review the update
        </Button>
      </Card>
    );
  }
  return (
    <Card className="space-y-2">
      <p className="text-sm font-medium">Bring in a universe</p>
      <Labeled label="Paste one">
        <textarea className={`${field} font-mono text-xs`} rows={4} value={text} onChange={e => setText(e.target.value)} data-testid="universe-text" />
      </Labeled>
      {text.trim().startsWith('gkp1:') && (
        <Labeled label="Its passphrase">
          <input className={field} type="password" value={passphrase} onChange={e => setPassphrase(e.target.value)} />
        </Labeled>
      )}
      <Button size="sm" data-testid="universe-look" disabled={!text.trim()} onClick={() => open({ text })}>
        Look inside
      </Button>
      <Labeled label="Or from a repository: pick one of yours, or type an https or ssh address">
        <input className={field} value={address} list="universe-repos" onChange={e => setAddress(e.target.value)} />
      </Labeled>
      <datalist id="universe-repos">
        {repos.data?.map(r => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </datalist>
      <Button size="sm" disabled={!address.trim()} onClick={() => found.mutate()}>
        Find universes
      </Button>
      {found.data?.length === 0 && <p className="text-xs text-muted-foreground">None kept there.</p>}
      {found.data?.map(u => (
        <Button key={u.file} size="sm" variant="ghost" onClick={() => open({ source: { repo: address, file: u.file } })}>
          {u.name} ({u.file})
        </Button>
      ))}
      <Problem error={look.error ?? found.error} />
    </Card>
  );
}

function Universes() {
  const universes = useApi<UniverseInfo[]>('/universes');
  const [sharing, setSharing] = useState('');
  const [updating, setUpdating] = useState<UniverseInfo>();
  const [name, setName] = useState('');
  const create = useSend<void, { id: string }>(() => ['/universes', 'POST', { name }]);
  const remove = useSend<string>(id => [`/universes/${id}`, 'DELETE']);
  const change = useSend<string>(id => ['/universes/switch', 'POST', { id }]);
  return (
    <Page title="Universes">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">
          A universe is a whole setup: projects, Bots, rules, integrations and their settings. Each is kept apart, with its own history and credentials.
        </p>
        {universes.data?.map(u => (
          <Card key={u.id} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {u.name} {u.current && <span className="text-xs text-muted-foreground">· you are here</span>}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {u.description}
                  {u.source && ` From ${u.source.file}.`}
                  {!u.trusted && ' Imported: it does not get this server’s environment credentials.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {!u.current && (
                  <Button size="sm" variant="primary" onClick={() => change.mutate(u.id, { onSuccess: () => location.assign('/') })}>
                    Switch
                  </Button>
                )}
                <Button size="sm" onClick={() => setSharing(sharing === u.id ? '' : u.id)}>
                  Share or move
                </Button>
                {u.source && (
                  <Button size="sm" variant="ghost" onClick={() => setUpdating(u)}>
                    Update
                  </Button>
                )}
                {!u.current && u.id !== 'home' && (
                  <Button size="sm" variant="ghost" onClick={() => confirm(`Delete ${u.name} and everything in it?`) && remove.mutate(u.id)}>
                    Delete
                  </Button>
                )}
              </div>
            </div>
            {sharing === u.id && <Share universe={u} />}
          </Card>
        ))}
        <Problem error={change.error ?? remove.error} />
        <Card className="flex flex-wrap items-end gap-2">
          <Labeled label="Start an empty one">
            <input className={field} value={name} onChange={e => setName(e.target.value)} data-testid="universe-name" />
          </Labeled>
          <Button variant="primary" size="sm" data-testid="universe-create" onClick={() => create.mutate(undefined, { onSuccess: () => setName('') })}>
            Create
          </Button>
          <Problem error={create.error} />
        </Card>
        {updating ? <Import key={updating.id} updating={updating} done={() => setUpdating(undefined)} /> : <Import done={() => {}} />}
      </div>
    </Page>
  );
}

function Current() {
  const universes = useApi<UniverseInfo[]>('/universes', { interval: 10_000 });
  const current = universes.data?.find(u => u.current);
  // Only worth the space once there is more than one to tell apart.
  if (!current || universes.data!.length < 2) return null;
  return (
    <Link to="/universes" className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-card" data-testid="universe-current">
      <Orbit size={14} /> {current.name}
    </Link>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'universes', label: 'Universes', icon: Orbit, to: '/universes', order: 9, placement: 'bottom' }],
  routes: [
    { path: '/universes', element: <Universes /> },
    { path: '/share', element: <SharePage /> },
  ],
  commands: [{ id: 'share.paste', label: 'Add a shared Bot or workflow', group: 'Share', keywords: ['import', 'paste', 'share', 'code', 'link'], to: '/share' }],
  panel: [{ id: 'universes', order: -1, Component: Current }],
});
