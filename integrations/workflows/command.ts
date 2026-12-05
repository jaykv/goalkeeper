import { privateSandbox, type Hidden } from '../repos/sandbox.ts';

export interface CommandResult {
  ok: boolean;
  output: string;
}

/** A check's command, run in the same OS sandbox as a measure: the folder holds code an agent wrote. */
export async function runCommand(command: string, workdir: string, hidden?: Hidden, env: Record<string, string> = {}): Promise<CommandResult> {
  const sandbox = await privateSandbox({ workingDirectory: workdir, env: { ...env, PATH: process.env.PATH ?? '' } }, hidden);
  await sandbox._start();
  try {
    const run = await sandbox.executeCommand!('sh', ['-c', command], { timeout: 20 * 60_000 });
    return { ok: run.success, output: `${run.stdout ?? ''}${run.stderr ? `\n${run.stderr}` : ''}`.trim() };
  } finally {
    await sandbox.destroy?.();
  }
}
