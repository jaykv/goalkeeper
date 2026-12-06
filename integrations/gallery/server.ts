/**
 * GET /gallery: the starter entries, each with its share code ready for the /share preview. The
 * person's test command goes in where an entry needs one, guessed from the repository they name (or
 * their first), so a check does not start out failing on `npm test` in a Go project.
 */
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { fill } from '../presets/presets.ts';
import { guessTestCommand } from '../presets/test-command.ts';
import { ReposService } from '../repos/api.ts';
import { encode } from '../universes/share.ts';
import { WorkflowsService } from '../workflows/api.ts';
import { entries, ROLES } from './gallery.ts';

const setup: ServerSetup = ctx => {
  ctx.route('GET', '/gallery', ({ query }) => {
    const repos = ctx.optional(ReposService);
    const listed = repos?.list().filter(r => !r.hidden) ?? [];
    const repo = listed.find(r => r.id === query.repoId) ?? listed[0];
    const guessed = repo ? guessTestCommand(repo.path) : undefined;
    const test = guessed?.command ?? 'npm test';
    // Only what can be added here now: an entry whose integration is off would fail at the last step.
    const on = { bots: !!ctx.optional(BotsService), workflows: !!ctx.optional(WorkflowsService) };
    return {
      roles: ROLES,
      test: { command: test, from: guessed?.from ?? null, repo: repo?.name ?? null },
      entries: entries()
        .filter(e => on[e.kind])
        .map(({ item, ...e }) => {
          const filled = fill(item, test);
          return { ...e, item: filled, code: encode(e.kind, filled as Record<string, any>) };
        }),
    };
  });
};

export default setup;
