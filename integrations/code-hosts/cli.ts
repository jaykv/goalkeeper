import { execFile } from 'node:child_process';
import { HttpError } from '@goalkeeper/sdk/server';

export interface CliResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * Runs a host's command line tool with no prompts and no colour. `env` adds to the server's own
 * environment, for tokens saved in Settings that the server's environment no longer holds.
 */
export function runCli(command: string, args: string[], options: { cwd?: string; env?: Record<string, string | undefined>; timeout?: number } = {}): Promise<CliResult> {
  const env = { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GLAB_NO_PROMPT: '1' } as Record<string, string | undefined>;
  for (const [name, value] of Object.entries(options.env ?? {})) if (value) env[name] = value;
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd: options.cwd, env, timeout: options.timeout ?? 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') return reject(new HttpError(502, `${command} is not installed on the server`));
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ stdout: String(stdout), stderr: String(stderr), code });
    });
  });
}

/** The output of a call that must succeed, or an error that says what the tool said. */
export async function mustRun(command: string, args: string[], options: Parameters<typeof runCli>[2] = {}): Promise<string> {
  const result = await runCli(command, args, options);
  if (result.code !== 0) throw new HttpError(502, (result.stderr || result.stdout).trim() || `${command} ${args[0]} failed`);
  return result.stdout;
}

/** Whether the tool is on the PATH, and what its sign-in check says. */
export async function authStatus(command: string, args: string[], env?: Record<string, string | undefined>) {
  try {
    const result = await runCli(command, args, { env, timeout: 10_000 });
    const text = `${result.stdout}\n${result.stderr}`;
    const account = /(?:account|as) ([\w.-]+)/.exec(text)?.[1];
    return { installed: true, signedIn: result.code === 0 && /Logged in/i.test(text), account, detail: result.code === 0 ? undefined : text.trim().slice(0, 300) };
  } catch {
    return { installed: false, signedIn: false };
  }
}

/** The last address a create command printed. */
export const lastUrl = (output: string) => output.match(/https?:\/\/\S+/g)?.at(-1);
