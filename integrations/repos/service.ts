import { exec } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Store } from '../store/api.ts';
import { MergeHook, type Repo, type Repos } from './api.ts';
import { git } from './git.ts';
import { parseRemote } from './hosts.ts';

export function createRepos(store: Store, dataDir: string, hooks?: Hooks) {
  const repos = store.collection<Repo>('repos');
  /** Each copy's git config as we made it, kept where no agent can write. */
  const configs = store.collection<{ id: string; config: string }>('copy-configs');

  const get = (id: string) => {
    const repo = repos.get(id);
    if (!repo) throw new HttpError(404, 'No such repository');
    return repo;
  };

  /** Puts the config back before running git there, so a planted filter or alias never runs. */
  const safe = (workdir: string) => {
    const saved = configs.get(workdir);
    if (!saved) throw new HttpError(404, 'That session has no working copy');
    if (!lstatSync(join(workdir, '.git')).isDirectory()) throw new HttpError(409, 'The working copy has been tampered with');
    rmSync(join(workdir, '.git', 'config'), { force: true });
    writeFileSync(join(workdir, '.git', 'config'), saved.config);
    return workdir;
  };

  /** A mod may refuse to let a branch out. */
  const gate = (repoId: string, workdir: string, branch: string) => void hooks?.filterSync(MergeHook, { repoId, workdir, branch });

  const fetchBranch = (repoId: string, workdir: string, branch: string) => {
    git(get(repoId).path, 'fetch', '--quiet', '--no-tags', safe(workdir), `+refs/heads/${branch}:refs/heads/${branch}`);
  };

  const publish: Repos['publish'] = (repoId, workdir, branch) => {
    gate(repoId, workdir, branch);
    fetchBranch(repoId, workdir, branch);
    void hooks?.emit(MergeHook, { repoId, workdir, branch });
  };

  /** Brings a cloned repository's default branch up to date before work starts from it. */
  const refresh = (repo: Repo) => {
    if (!repo.url) return;
    try {
      git(repo.path, 'fetch', '--quiet', 'origin');
      git(repo.path, 'merge', '--ff-only', '--quiet', '@{upstream}');
    } catch (error) {
      throw new HttpError(502, `Could not update ${repo.name}: ${(error as { stderr?: string }).stderr || error}`);
    }
  };

  return {
    list: () => repos.all().filter(r => !r.hidden),
    get,
    scratch() {
      const path = join(dataDir, 'scratch');
      if (!existsSync(join(path, '.git'))) {
        mkdirSync(path, { recursive: true });
        git(path, 'init', '--quiet', '-b', 'main');
        git(path, '-c', 'user.name=goalkeeper', '-c', 'user.email=goalkeeper@localhost', 'commit', '--quiet', '--allow-empty', '-m', 'start');
      }
      return repos.put({ id: 'scratch', name: 'goalkeeper', path, hidden: true });
    },
    add(path: string, previewUrl?: string, setupCommand?: string, allowedHosts: string[] = []): Repo {
      let top: string;
      try {
        top = git(realpathSync(path), 'rev-parse', '--show-toplevel').trim();
        git(top, 'rev-parse', 'HEAD');
      } catch {
        throw new HttpError(400, `${path} is not a git repository with at least one commit`);
      }
      const known = repos.all().find(r => r.path === top);
      return repos.put({ id: known?.id ?? randomUUID(), name: basename(top), path: top, previewUrl, setupCommand, allowedHosts });
    },
    clone(url: string, setupCommand?: string, allowedHosts: string[] = []): Repo {
      const known = repos.all().find(r => r.url === url && !r.hidden);
      if (known) return repos.put({ ...known, setupCommand, allowedHosts });
      const name = parseRemote(url);
      const root = join(dataDir, 'repos');
      mkdirSync(root, { recursive: true });
      const id = randomUUID();
      try {
        git(root, '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--', url, id);
      } catch (error) {
        throw new HttpError(400, `Could not clone: ${(error as { stderr?: string }).stderr || error}`);
      }
      return repos.put({ id, name, url, path: join(root, id), setupCommand, allowedHosts });
    },
    remove: (id: string) => repos.delete(id),
    createCopy(repoId, sessionId, at) {
      const repo = get(repoId);
      refresh(repo);
      if (at && !/^[0-9a-f]{7,64}$/i.test(at)) throw new HttpError(400, 'A commit is a hex id');
      let baseSha: string;
      try {
        baseSha = git(repo.path, 'rev-parse', '--verify', '--quiet', `${at ?? 'HEAD'}^{commit}`).trim();
      } catch {
        throw new HttpError(409, `${repo.name} no longer has commit ${at!.slice(0, 8)}`);
      }
      const branch = `goalkeeper/${sessionId.slice(0, 8)}`;
      const root = join(dataDir, 'copies');
      mkdirSync(root, { recursive: true });
      git(root, 'clone', '--quiet', '--no-hardlinks', repo.path, sessionId);
      const workdir = realpathSync(join(root, sessionId));
      git(workdir, 'checkout', '--quiet', '-b', branch, baseSha);
      git(workdir, 'remote', 'remove', 'origin');
      // Tool scratch files must never end up in a session's commit.
      appendFileSync(join(workdir, '.git', 'info', 'exclude'), '\n.claude/.cc-writes\n');
      // The repository's own identity, so commits in the copy are authored as yours would be.
      for (const key of ['user.name', 'user.email']) {
        try {
          git(workdir, 'config', key, git(repo.path, 'config', key).trim());
        } catch {
          // Not set anywhere; git will say so on the first commit.
        }
      }
      configs.put({ id: workdir, config: readFileSync(join(workdir, '.git', 'config'), 'utf8') });
      return { workdir, branch, baseSha };
    },
    prepare(repoId, workdir) {
      const command = get(repoId).setupCommand;
      if (!command) return Promise.resolve(undefined);
      return new Promise((resolve, reject) => {
        exec(command, { cwd: workdir, timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
          const output = `${stdout}${stderr}`.slice(-4000);
          if (error) reject(new Error(`Setup failed: ${command}\n${output}`));
          else resolve({ command, output });
        });
      });
    },
    removeCopy(workdir) {
      if (!configs.get(workdir)) return;
      rmSync(workdir, { recursive: true, force: true });
      configs.delete(workdir);
    },
    commitAll(workdir, message, branch, baseSha) {
      git(safe(workdir), 'checkout', '--quiet', '-B', branch);
      git(workdir, 'add', '-A');
      if (git(workdir, 'status', '--porcelain').trim()) git(workdir, 'commit', '--quiet', '-m', message);
      return !!git(workdir, 'diff', '--no-ext-diff', '--name-only', baseSha, 'HEAD').trim();
    },
    diff: (workdir, baseSha) => git(safe(workdir), 'diff', '--no-ext-diff', '--no-textconv', baseSha),
    files: workdir => git(safe(workdir), 'ls-files').split('\n').filter(Boolean),
    tracked: id => git(get(id).path, 'ls-files').split('\n').filter(Boolean),
    head: workdir => git(safe(workdir), 'rev-parse', 'HEAD').trim(),
    changed: (workdir, baseSha) =>
      git(safe(workdir), 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', baseSha, 'HEAD').split('\0').filter(Boolean),
    restore(workdir, branch, sha) {
      git(safe(workdir), 'checkout', '--quiet', '-f', '-B', branch, sha);
      git(workdir, 'clean', '-fdq');
    },
    startFrom(workdir, branch, from, sha) {
      try {
        // By its id: a commit the other copy has since gone back from is on no branch of it.
        git(safe(workdir), 'fetch', '--quiet', '--no-tags', safe(from), sha);
      } catch {
        throw new HttpError(409, 'The files from then are gone');
      }
      this.restore(workdir, branch, sha);
    },
    take(workdir, from, fromBranch) {
      git(safe(workdir), 'fetch', '--quiet', '--no-tags', safe(from), `+refs/heads/${fromBranch}:refs/goalkeeper/taken`);
      try {
        // A fast-forward when this copy has nothing of its own yet; a merge commit otherwise.
        git(workdir, 'merge', '--no-edit', '-m', `Take ${fromBranch}`, 'refs/goalkeeper/taken');
      } catch (error) {
        try {
          git(workdir, 'merge', '--abort');
        } catch {
          // Nothing was started, so there is nothing to abort.
        }
        throw new HttpError(409, `${fromBranch} does not fit with the work so far: ${(error as { stderr?: string }).stderr || error}`);
      }
    },
    discard(workdir) {
      git(safe(workdir), 'reset', '--hard', '--quiet');
      git(workdir, 'clean', '-fdq');
    },
    publish,
    merge(repoId, workdir, branch) {
      const repo = get(repoId);
      gate(repoId, workdir, branch);
      const done = () => void hooks?.emit(MergeHook, { repoId, workdir, branch });
      if (repo.url) {
        fetchBranch(repoId, workdir, branch);
        try {
          git(repo.path, 'push', '--quiet', 'origin', `refs/heads/${branch}:refs/heads/${branch}`);
        } catch (error) {
          throw new HttpError(502, `Could not push ${branch}: ${(error as { stderr?: string }).stderr || error}`);
        }
        done();
        return;
      }
      if (git(repo.path, 'status', '--porcelain', '--untracked-files=no').trim()) {
        throw new HttpError(409, `${repo.name} has uncommitted changes. Commit or stash them, then try again.`);
      }
      fetchBranch(repoId, workdir, branch);
      try {
        git(repo.path, 'merge', '--no-ff', '--no-edit', branch);
      } catch (error) {
        try {
          git(repo.path, 'merge', '--abort');
        } catch {
          // Nothing was started, so there is nothing to abort.
        }
        throw new HttpError(409, `Could not merge ${branch}: ${(error as { stderr?: string }).stderr || error}`);
      }
      done();
    },
  } satisfies Repos & Record<string, unknown>;
}
