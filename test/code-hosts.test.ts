import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { remoteHost } from '../integrations/code-hosts/api.ts';
import { gitRepo, product, sh, tmp, until } from './helpers.ts';

type Product = Awaited<ReturnType<typeof product>>;

/** Stand-ins for gh and glab that log how they were called and answer as the real ones do. */
let bin = '';
let calls = '';
let path: string | undefined;
beforeEach(() => {
  bin = tmp();
  calls = join(bin, 'calls');
  const fake = (name: string, cases: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${calls}\ncase "$1 $2" in\n${cases}\nesac\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake(
    'gh',
    `"auth status") echo "github.com\n  ✓ Logged in to github.com account octo (keyring)" >&2 ;;
"pr create") echo "https://github.com/a/app/pull/12" ;;
"issue list") echo '[{"number":7,"title":"Broken","body":"It breaks","url":"https://github.com/a/app/issues/7"}]' ;;`,
  );
  fake(
    'glab',
    `"auth status") echo "x Not logged in to gitlab.com" >&2; exit 1 ;;
"mr create") echo "Creating merge request for goalkeeper/x into main\n!4 Fix it\n https://gitlab.com/a/app/-/merge_requests/4" ;;
"issue list") echo '[{"iid":3,"title":"Slow","description":"Pages take ages","web_url":"https://gitlab.com/a/app/-/issues/3"}]' ;;`,
  );
  path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
});
afterEach(() => {
  process.env.PATH = path;
});

const settled = (p: Product, id: string) =>
  until(async () => {
    const s = await p.call<Session>('GET', `/sessions/${id}`);
    return s.status !== 'working' && s;
  });

/** A repository whose origin is a bare one here, so pushing works without a network. */
function withOrigin(remoteUrl?: string) {
  const repo = gitRepo();
  const bare = tmp();
  sh(bare, 'init', '-q', '--bare');
  sh(repo, 'remote', 'add', 'origin', remoteUrl ?? bare);
  return { repo, bare };
}

describe('code hosts', () => {
  it('reads the host name from any kind of git address', () => {
    expect(remoteHost('https://github.com/a/app.git')).toBe('github.com');
    expect(remoteHost('https://user@GitLab.example.com:8443/a/app')).toBe('gitlab.example.com');
    expect(remoteHost('git@gitlab.com:a/app.git')).toBe('gitlab.com');
    expect(remoteHost('ssh://git@github.com/a/app.git')).toBe('github.com');
    expect(remoteHost('/srv/repos/app.git')).toBeUndefined();
  });

  it('works out each repository’s host from its remote, and lets you choose another', async () => {
    const p = await product(() => {});
    const { id: hub } = await p.call('POST', '/repos', { path: withOrigin('git@github.com:a/app.git').repo });
    const { id: lab } = await p.call('POST', '/repos', { path: withOrigin('https://gitlab.com/a/app.git').repo });
    const { id: local } = await p.call('POST', '/repos', { path: gitRepo() });
    const hostOf = async (id: string) => (await p.call<{ repoId: string; hostId?: string }[]>('GET', '/code-hosts/repos')).find(r => r.repoId === id)?.hostId;
    expect([await hostOf(hub), await hostOf(lab), await hostOf(local)]).toEqual(['github', 'gitlab', undefined]);
    await p.call('POST', `/code-hosts/repos/${local}`, { host: 'gitlab' });
    await p.call('POST', `/code-hosts/repos/${hub}`, { host: 'none' });
    expect([await hostOf(hub), await hostOf(local)]).toEqual([undefined, 'gitlab']);
    await expect(p.call('POST', `/code-hosts/repos/${hub}`, { host: 'azure-devops' })).rejects.toThrow('No code host "azure-devops"');
    await p.call('POST', `/code-hosts/repos/${hub}`, { host: '' });
    expect(await hostOf(hub)).toBe('github');
    await p.kernel.stop();
  });

  it('says whether each host’s tool is signed in', async () => {
    const p = await product(() => {});
    const hosts = await p.call<{ id: string; change: { short: string }; status: { signedIn: boolean; account?: string; signIn: string } }[]>('GET', '/code-hosts');
    const by = Object.fromEntries(hosts.map(h => [h.id, h]));
    expect(by.github!.status).toMatchObject({ signedIn: true, account: 'octo' });
    expect(by.github!.change.short).toBe('PR');
    expect(by.gitlab!.status).toMatchObject({ signedIn: false, signIn: 'glab auth login' });
    expect(by.gitlab!.change.short).toBe('MR');
    await p.kernel.stop();
  });

  it('pushes the branch and opens a merge request on GitLab, once, after the hooks have their say', async () => {
    const p = await product(({ session }) => writeFileSync(join(session.workdir, 'fix'), 'done\n'));
    const { repo, bare } = withOrigin();
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    expect(await p.call('GET', `/sessions/x/change-request`).catch(e => e.message)).toMatch(/No such session|not found/i);
    await p.call('POST', `/code-hosts/repos/${repoId}`, { host: 'gitlab' });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Fix it', repoId, runner: 'scripted' });
    const s = await settled(p, id);
    expect((await p.call('GET', `/sessions/${id}/change-request`)).host.change.noun).toBe('merge request');

    const opened = await p.call('POST', `/sessions/${id}/change-request`, {});
    expect(opened).toMatchObject({ url: 'https://gitlab.com/a/app/-/merge_requests/4', number: 4, host: 'gitlab' });
    expect(sh(bare, 'branch', '--list', s.branch)).toContain(s.branch);
    expect(readFileSync(calls, 'utf8')).toContain(`glab mr create --source-branch ${s.branch} --title`);
    // Asking again gives the same one rather than a second.
    expect(await p.call('POST', `/sessions/${id}/change-request`, {})).toEqual(opened);
    expect((await p.call('GET', `/sessions/${id}/change-request`)).opened.url).toBe(opened.url);
    await p.kernel.stop();
  });

  it('opens a pull request on GitHub, and refuses where the repository has no host', async () => {
    const p = await product(({ session }) => writeFileSync(join(session.workdir, 'fix'), 'done\n'));
    const { repo } = withOrigin();
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Fix it', repoId, runner: 'scripted' });
    await settled(p, id);
    await expect(p.call('POST', `/sessions/${id}/change-request`, {})).rejects.toThrow('no code host');
    await p.call('POST', `/code-hosts/repos/${repoId}`, { host: 'github' });
    expect(await p.call('POST', `/sessions/${id}/change-request`, { title: 'Fix the build' })).toMatchObject({ number: 12 });
    expect(readFileSync(calls, 'utf8')).toMatch(/gh pr create --head \S+ --title Fix the build --body/);
    await p.kernel.stop();
  });

  it('lets a mod refuse or rewrite a request before anything leaves', async () => {
    const mods = tmp();
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(mods, 'checklist'));
    writeFileSync(join(mods, 'checklist', 'integration.json'), JSON.stringify({ id: 'checklist', name: 'Checklist', description: 'test' }));
    writeFileSync(
      join(mods, 'checklist', 'server.ts'),
      `export default ctx => ctx.before({ name: 'change.open' }, r => { if (r.title.includes('WIP')) throw new Error('Not while WIP'); return { ...r, body: r.body + ' [checked]' }; });`,
    );
    const p = await product(({ session }) => writeFileSync(join(session.workdir, 'fix'), 'done\n'), { roots: [mods] });
    const { repo, bare } = withOrigin();
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    await p.call('POST', `/code-hosts/repos/${repoId}`, { host: 'github' });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Fix it', repoId, runner: 'scripted' });
    const s = await settled(p, id);
    await expect(p.call('POST', `/sessions/${id}/change-request`, { title: 'WIP thing' })).rejects.toThrow('Not while WIP');
    expect(sh(bare, 'branch', '--list', s.branch)).toBe('');
    await p.call('POST', `/sessions/${id}/change-request`, {});
    expect(readFileSync(calls, 'utf8')).toContain('[checked]');
    await p.kernel.stop();
  });
});

describe('issue triggers', () => {
  for (const [host, remote, number, name] of [
    ['github', 'git@github.com:a/app.git', 7, 'GitHub'],
    ['gitlab', 'git@gitlab.com:a/app.git', 3, 'GitLab'],
  ] as const) {
    it(`start one session per labelled ${name} issue, once, and say the text is not an instruction`, async () => {
      const prompts: string[] = [];
      const p = await product(({ prompt }) => void prompts.push(prompt));
      await p.kernel.setEnabled('issue-triggers', true);
      const { id: repoId } = await p.call('POST', '/repos', { path: withOrigin(remote).repo });
      const watch = await p.call('POST', '/issue-triggers', { repoId, label: 'goalkeeper', runner: 'scripted' });
      expect(await p.call('POST', `/issue-triggers/${watch.id}/check`, {})).toEqual({ started: 1 });
      expect(await p.call('POST', `/issue-triggers/${watch.id}/check`, {})).toEqual({ started: 0 });
      await until(async () => prompts.length === 1);
      expect(prompts[0]).toContain(`Resolve this ${name} issue`);
      expect(prompts[0]).toContain('written by someone else');
      expect(prompts[0]).toContain(`<issue number="${number}">`);
      expect((await p.call('GET', '/issue-triggers'))[0]).toMatchObject({ host: name, seen: [number] });
      expect(readFileSync(calls, 'utf8')).toContain(`${host === 'github' ? 'gh' : 'glab'} issue list`);
      await p.kernel.stop();
    });
  }

  it('say so when the repository has no host', async () => {
    const p = await product(() => {});
    await p.kernel.setEnabled('issue-triggers', true);
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const watch = await p.call('POST', '/issue-triggers', { repoId, label: 'goalkeeper', runner: 'scripted' });
    await expect(p.call('POST', `/issue-triggers/${watch.id}/check`, {})).rejects.toThrow('no code host');
    expect((await p.call('GET', '/issue-triggers'))[0].lastError).toContain('no code host');
    await p.kernel.stop();
  });
});
