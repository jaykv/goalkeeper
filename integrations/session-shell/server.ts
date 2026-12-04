import { execFile } from 'node:child_process';
import { requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';

/** Your own command, typed by you, run in the session's worktree. */
const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  ctx.route('POST', '/sessions/:id/shell', ({ params, body }) => {
    const { workdir } = sessions.get(params.id!);
    const command = requireString(body, 'command');
    return new Promise(resolve => {
      execFile('sh', ['-c', command], { cwd: workdir, timeout: 120_000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) =>
        resolve({ command, output: `${stdout}${stderr}`.slice(-20_000), exitCode: error ? ((error as any).code ?? 1) : 0 }),
      );
    });
  });
};
export default setup;
