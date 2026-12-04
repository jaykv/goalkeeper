import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { HttpError } from '@goalkeeper/sdk/server';

/** Reads a file only if it really lives inside the worktree, symlinks resolved. */
export function readInside(workdir: string, path: string): string {
  let real: string;
  try {
    real = realpathSync(resolve(workdir, path));
  } catch {
    throw new HttpError(404, 'No such file');
  }
  if (!real.startsWith(realpathSync(workdir) + sep)) throw new HttpError(403, 'That file is outside the session');
  const stat = statSync(real);
  if (!stat.isFile() || stat.size > 512 * 1024) throw new HttpError(415, 'Not a readable text file');
  return readFileSync(real, 'utf8');
}
