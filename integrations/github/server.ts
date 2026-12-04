import { execFileSync } from 'node:child_process';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { git } from '../repos/git.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  ctx.route('POST', '/sessions/:id/pull-request', ({ params }) => {
    const s = sessions.get(params.id!);
    if (s.status === 'working') throw new HttpError(409, 'Wait for the session to finish');
    if (!repos.diff(s.workdir, s.baseSha).trim()) throw new HttpError(409, 'There is nothing to open a pull request for');
    const { path } = repos.get(s.repoId);
    try {
      repos.publish(s.repoId, s.workdir, s.branch);
      git(path, 'push', '--set-upstream', 'origin', s.branch);
      const url = execFileSync('gh', ['pr', 'create', '--head', s.branch, '--title', s.title, '--body', `Opened from goalkeeper session ${s.id}.`], {
        cwd: path,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { url: url.trim().split('\n').at(-1) };
    } catch (error) {
      throw new HttpError(502, (error as { stderr?: string }).stderr?.toString() || String(error));
    }
  });
};
export default setup;
