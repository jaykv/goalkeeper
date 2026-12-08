import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, type AgentRunner } from '../sessions/api.ts';
import { discoverModels, parseAgents, runAcp, type AcpModel } from './api.ts';

export { parseAgents, runAcp, wrapped } from './api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  for (const [name, agent] of Object.entries(parseAgents(ctx.env('GOALKEEPER_ACP_AGENTS')!))) {
    let offered: AcpModel[] = [];
    const runner: AgentRunner = {
      id: `acp-${name}`,
      label: `${name} (ACP)`,
      unavailable: () => undefined,
      models: () => [{ id: 'default', label: `${name} default` }, ...offered],
      run: async request => {
        const { resumeId, models } = await runAcp(agent, request, ctx.privatePaths);
        if (models) offered = models;
        return { resumeId };
      },
    };
    void discoverModels(agent, ctx.privatePaths).then(models => models && (offered = models));
    sessions.registerRunner(runner);
  }
};
export default setup;
