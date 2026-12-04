import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';

const setup: ServerSetup = ctx =>
  ctx.use(SessionsService).registerMode({
    id: 'ask',
    label: 'Ask',
    readOnly: true,
    pickable: true,
    instructions: 'Answer the question about this codebase. Cite files and lines. Do not change anything.',
  });
export default setup;
