import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { SecretsService } from './api.ts';

const setup: ServerSetup = ctx => {
  const secrets = ctx.use(StoreService).collection<{ id: string; value: string }>('secrets', { sealed: true });
  ctx.provide(SecretsService, { values: () => secrets.all().map(s => ({ name: s.id, value: s.value })) });
  ctx.use(SessionsService).addEnv(() => Object.fromEntries(secrets.all().map(s => [s.id, s.value])));
  ctx.route('GET', '/secrets', () => secrets.all().map(({ id }) => ({ id })));
  ctx.route('POST', '/secrets', ({ body }) => {
    const id = requireString(body, 'name');
    if (!/^[A-Z][A-Z0-9_]*$/.test(id) || /^(PATH|HOME|SHELL|NODE_OPTIONS|LD_|DYLD_|GIT_|GOALKEEPER_)/.test(id)) {
      throw new HttpError(400, 'Use an UPPER_CASE name that does not change how programs run');
    }
    secrets.put({ id, value: requireString(body, 'value') });
  });
  ctx.route('DELETE', '/secrets/:id', ({ params }) => secrets.delete(params.id!));
};
export default setup;
