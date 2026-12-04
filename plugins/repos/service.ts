import { exec } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Store } from '../store/api.ts';
import type { Repo, Repos } from './api.ts';
import { git } from './git.ts';

export function createRepos(store: Store, dataDir: string) {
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

  const publish: Repos['publish'] = (repoId, workdir, branch) => {
    git(get(repoId).path, 'fetch', '--quiet', '--no-tags', safe(workdir), `+refs/heads/${branch}:refs/heads/${branch}`);
  };

  return {
    list: () => repos.all(),
    get,
    add(path: string, previewUrl?: string, setupCommand?: string): Repo {
      let top: string;
      try {
        top = git(realpathSync(path), 'rev-parse', '--show-toplevel').trim();
        git(top, 'rev-parse', 'HEAD');
      } catch {
        throw new HttpError(400, `${path} is not a git repository with at least one commit`);
      }
      const known = repos.all().find(r => r.path === top);
      return repos.put({ id: known?.id ?? randomUUID(), name: basename(top), path: top, previewUrl, setupCommand });
    },
    remove: (id: string) => repos.delete(id),
    createCopy(repoId, sessionId) {
      const repo = get(repoId);
      const baseSha = git(repo.path, 'rev-parse', 'HEAD').trim();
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
    discard(workdir) {
      git(safe(workdir), 'reset', '--hard', '--quiet');
      git(workdir, 'clean', '-fdq');
    },
    publish,
    merge(repoId, workdir, branch) {
      const repo = get(repoId);
      if (git(repo.path, 'status', '--porcelain', '--untracked-files=no').trim()) {
        throw new HttpError(409, `${repo.name} has uncommitted changes. Commit or stash them, then try again.`);
      }
      publish(repoId, workdir, branch);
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
    },
  } satisfies Repos & Record<string, unknown>;
}
