import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';
import { readInside } from '../repos/files.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  ctx.route('GET', '/sessions/:id/diff', ({ params }) => {
    const s = sessions.get(params.id!);
    return { diff: repos.diff(s.workdir, s.baseSha), branch: s.branch };
  });
  ctx.route('GET', '/sessions/:id/files', ({ params }) =>
    repos.files(sessions.get(params.id!).workdir).slice(0, 5000),
  );
  ctx.route('GET', '/sessions/:id/file', ({ params, query }) => ({
    content: readInside(sessions.get(params.id!).workdir, requireString(query, 'path')),
  }));
  ctx.route('POST', '/sessions/:id/merge', ({ params }) => {
    const s = sessions.get(params.id!);
    if (s.status === 'working') throw new HttpError(409, 'Wait for the session to finish');
    repos.merge(s.repoId, s.workdir, s.branch);
  });
};
export default setup;
