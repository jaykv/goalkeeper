import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { HttpError } from '@goalkeeper/sdk/server';

/** Writes only inside the copy: no symlinks, nothing under .git. */
export function writeInside(workdir: string, path: string, content: string): void {
  const root = realpathSync(workdir);
  const wanted = resolve(root, path);
  let target: string;
  try {
    target = join(realpathSync(dirname(wanted)), wanted.slice(dirname(wanted).length + 1));
  } catch {
    throw new HttpError(404, 'No such folder');
  }
  const inside = target.startsWith(root + sep) && !target.slice(root.length + 1).split(sep).includes('.git');
  if (!inside) throw new HttpError(403, 'That file cannot be edited');
  try {
    if (!lstatSync(target).isFile()) throw new HttpError(403, 'That file cannot be edited');
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }
  writeFileSync(target, content);
}
