import type { Verdict } from '@goalkeeper/sdk';
import { LocalSandbox } from '@mastra/core/workspace';

export const SAMPLES = 3;

/** The last number printed. */
export function parseNumber(output: string): number {
  const found = output.match(/-?\d+(\.\d+)?/g)?.at(-1);
  if (found === undefined) throw new Error(`The measure printed no number: ${output.slice(-200)}`);
  return Number(found);
}

/** Held only if every run after beats every run before; one lucky run proves nothing. */
export function verdict(baseline: number[], samples: number[], direction: 'up' | 'down'): Verdict {
  if (baseline.length === 0 || samples.length < SAMPLES) return 'pending';
  const sign = direction === 'up' ? 1 : -1;
  const before = baseline.map(v => v * sign);
  const after = samples.map(v => v * sign);
  if (Math.min(...after) > Math.max(...before)) return 'held';
  if (Math.max(...after) <= Math.max(...before)) return 'not-held';
  return 'noisy';
}

/**
 * Runs the person's measure command inside Mastra's OS sandbox, because the worktree it runs
 * in holds code an agent wrote.
 */
export async function measure(command: string, workdir: string): Promise<number[]> {
  const sandbox = new LocalSandbox({
    workingDirectory: workdir,
    isolation: process.platform === 'darwin' ? 'seatbelt' : process.platform === 'linux' ? 'bwrap' : 'none',
    env: { PATH: process.env.PATH ?? '' },
  });
  await sandbox.start();
  try {
    const results: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const run = await sandbox.executeCommand!('sh', ['-c', command], { timeout: 10 * 60_000 });
      if (!run.success) throw new Error(`The measure failed (exit ${run.exitCode}): ${(run.stderr || run.stdout).slice(-300)}`);
      results.push(parseNumber(run.stdout));
    }
    return results;
  } finally {
    await sandbox.destroy?.();
  }
}
