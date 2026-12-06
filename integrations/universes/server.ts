import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError, requireString, type ServerSetup, type UniverseHost } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { git } from '../repos/git.ts';
import { parseRemote } from '../repos/hosts.ts';
import { StoreService } from '../store/api.ts';
import { applyBundle, exportBundle, readInRepo, review, saveInRepo, universesIn, type ImportDecisions } from './bundle.ts';
import { compact, isLocked, json, lock, parse } from './format.ts';
import { outline, without } from './selection.ts';
import { sharePage } from './share.ts';

const setup: ServerSetup = ctx => {
  const host = ctx.universes;
  ctx.route('GET', '/universes', () => host?.list() ?? []);
  // Where share links point; the codes themselves are made by each sharing integration.
  ctx.route('GET', '/share/page', () => ({ page: sharePage(ctx.env('GOALKEEPER_SHARE_PAGE')) }));
  if (!host) return;
  const current = () => host.list().find(u => u.current)!;
  const known = (id: string) => {
    const found = host.list().find(u => u.id === id);
    if (!found) throw new HttpError(404, 'No such universe');
    return found;
  };

  const profiles = ctx.use(StoreService).collection<{ id: string; exclude: string[] }>('export-choices');
  const chosen = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

  function packaged(body: any) {
    const from = known(String(body.id ?? current().id));
    const personal = body.personal === true;
    const full = exportBundle(host as UniverseHost, from.id, {
      name: String(body.name ?? '').trim() || from.name,
      description: String(body.description ?? from.description),
      personal,
      learned: body.learned ?? personal,
    });
    // What was left out last time stays out, until you say otherwise.
    const exclude = body.exclude ? chosen(body.exclude) : (profiles.get(from.id)?.exclude ?? []);
    if (body.exclude) profiles.put({ id: from.id, exclude });
    const { bundle, alsoLeft } = without(full.bundle, exclude);
    bundle.needs = full.needs.filter(n => !exclude.includes(n.item)).map(n => n.text);
    return { bundle, alsoLeft, exclude, text: personal ? lock(bundle, String(body.passphrase ?? '')) : undefined };
  }

  /** A repository you added, or one fetched for the moment from an https or ssh address. */
  function inRepository<T>(source: string, read: (path: string) => T): T {
    const local = ctx.optional(ReposService)?.list().find(r => r.id === source);
    if (local) return read(local.path);
    parseRemote(source);
    const temporary = mkdtempSync(join(tmpdir(), 'gk-universe-'));
    try {
      git(temporary, '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--depth', '1', '--', source, 'repo');
      return read(join(temporary, 'repo'));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, `Could not read it: ${(error as { stderr?: string }).stderr || (error as Error).message}`);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  const textFrom = (body: any): string =>
    body.source ? inRepository(requireString(body.source, 'repo'), path => readInRepo(path, requireString(body.source, 'file'))) : requireString(body, 'text');

  /** What there is to choose from, and what was left out last time. */
  ctx.route('POST', '/universes/outline', ({ body }) => {
    const from = known(String(body.id ?? current().id));
    const { bundle } = exportBundle(host as UniverseHost, from.id, { name: from.name, description: '', personal: body.personal === true, learned: body.personal === true });
    return { groups: outline(bundle, host.manifests()), exclude: profiles.get(from.id)?.exclude ?? [] };
  });
  ctx.route('POST', '/universes/export', ({ body }) => {
    const { bundle, text, alsoLeft } = packaged(body);
    return { alsoLeft, name: bundle.name, needs: bundle.needs, records: Object.fromEntries(Object.entries(bundle.records).map(([k, v]) => [k, v.length])), files: Object.keys(bundle.files), text: text ?? compact(bundle), json: text ? undefined : json(bundle) };
  });
  ctx.route('POST', '/universes', ({ body }) => ({ id: host.create({ name: requireString(body, 'name'), description: String(body.description ?? ''), trusted: true }) }));
  ctx.route('POST', '/universes/switch', ({ body }) => host.switch(requireString(body, 'id')));

  ctx.route('POST', '/universes/review', ({ body }) => {
    const text = textFrom(body);
    return { ...review(parse(text, body.passphrase), host.manifests()), locked: isLocked(text) };
  });
  ctx.route('POST', '/universes/import', async ({ body }) => {
    const text = textFrom(body);
    const whole = parse(text, body.passphrase);
    // Checked whole, so that leaving parts out cannot hide a bad one.
    review(whole, host.manifests());
    const { bundle, alsoLeft } = without(whole, chosen(body.exclude));
    const mine = body.approve === 'all';
    const decisions: ImportDecisions = { approve: mine ? 'all' : Array.isArray(body.approve) ? body.approve.map(String) : [], repos: body.repos ?? {} };
    // Into an existing one is how an update from its source is taken.
    const into = body.into ? known(String(body.into)).id : undefined;
    const id =
      into ??
      host.create({
        name: String(body.name ?? '').trim() || bundle.name,
        description: bundle.description,
        // Yours, with everything: only then may it use this server's credentials.
        trusted: mine && bundle.personal && isLocked(text),
        source: body.source,
      });
    let skipped: string[] = [];
    try {
      await host.rewrite(id, () => void (skipped = applyBundle(host, id, bundle, decisions)));
    } catch (error) {
      if (!into) host.remove(id);
      throw error;
    }
    return { id, skipped: [...alsoLeft, ...skipped], needs: bundle.needs };
  });

  ctx.route('POST', '/universes/repository', ({ body }) => inRepository(requireString(body, 'repo'), universesIn));
  ctx.route('POST', '/universes/save', ({ body }) => {
    const repo = ctx.optional(ReposService)?.get(requireString(body, 'repo'));
    if (!repo) throw new HttpError(409, 'Switch Repositories on to save into one');
    if (body.personal) throw new HttpError(400, 'Credentials do not go into a repository');
    const { bundle } = packaged({ ...body, personal: false });
    const file = saveInRepo(repo.path, bundle.name, json(bundle), body.commit !== false);
    return { file, needs: bundle.needs };
  });
  // Last: these would otherwise take the named addresses above for ids.
  ctx.route('POST', '/universes/:id', ({ params, body }) => host.update(params.id!, { name: requireString(body, 'name'), description: String(body.description ?? '') }));
  ctx.route('DELETE', '/universes/:id', ({ params }) => host.remove(params.id!));
};
export default setup;
