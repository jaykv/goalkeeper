import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { readInside } from '../repos/files.ts';
import { SessionsService } from '../sessions/api.ts';
import { writeInside } from './write.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  ctx.route('GET', '/sessions/:id/edit', ({ params, query }) => ({
    content: readInside(sessions.get(params.id!).workdir, requireString(query, 'path')),
  }));
  ctx.route('POST', '/sessions/:id/edit', ({ params, body }) => {
    const session = sessions.get(params.id!);
    if (session.status === 'working') throw new HttpError(409, 'Wait for the session to finish');
    const path = requireString(body, 'path');
    if (typeof body.content !== 'string') throw new HttpError(400, '"content" is required');
    writeInside(session.workdir, path, body.content);
    return sessions.recordEdit(session.id, `Edit ${path}`);
  });
};
export default setup;
