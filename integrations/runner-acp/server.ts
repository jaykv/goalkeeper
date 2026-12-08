import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, type AgentRunner } from '../sessions/api.ts';
import { parseAgents, runAcp } from './api.ts';

export { parseAgents, runAcp, wrapped } from './api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  for (const [name, agent] of Object.entries(parseAgents(ctx.env('GOALKEEPER_ACP_AGENTS')!))) {
    const runner: AgentRunner = {
      id: `acp-${name}`,
      label: `${name} (ACP)`,
      unavailable: () => undefined,
      run: request => runAcp(agent, request, ctx.privatePaths),
    };
    sessions.registerRunner(runner);
  }
};
export default setup;
