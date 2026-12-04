import type { ServerSetup } from '@goalkeeper/sdk/server';
import { HttpError } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  sessions.registerMode({
    id: 'review',
    label: 'Review',
    readOnly: true,
    instructions:
      'Review the diff you are given. Report only real problems: bugs, security holes, lost behaviour, missing tests. For each give severity (bug, risk or nit), file and line, and what goes wrong. End with "Verdict: merge" or "Verdict: do not merge".',
  });
  ctx.route('POST', '/reviews', ({ body }) => {
    const target = sessions.get(String(body.sessionId ?? ''));
    const diff = repos.diff(target.workdir, target.baseSha);
    if (!diff.trim()) throw new HttpError(409, 'That session has no changes to review');
    return sessions.create({
      prompt: `Review the change on ${target.branch} against ${target.baseSha}.\n\n\`\`\`diff\n${diff.slice(0, 80_000)}\n\`\`\``,
      repoId: target.repoId,
      runner: target.runner,
      mode: 'review',
      title: `Review: ${target.title}`,
      parentId: target.id,
    });
  });
};
export default setup;
