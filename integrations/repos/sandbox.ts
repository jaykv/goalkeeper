/**
 * The sandbox for commands on an agent's behalf, with the server's own folders unreadable.
 * Bubblewrap only mounts what it is told to, so they are absent there. macOS's default profile
 * allows every read, so a denial is added to it; later rules win.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocalSandbox } from '@mastra/core/workspace';

export const isolation = () => (process.platform === 'darwin' ? 'seatbelt' : process.platform === 'linux' ? 'bwrap' : 'none') as
  'seatbelt' | 'bwrap' | 'none';

export interface Hidden {
  paths: string[];
  /** Where profiles are written: one of the hidden folders, so no agent can edit them. */
  profileDir: string;
}

export const hiddenFrom = (privatePaths: string[]): Hidden => ({ paths: privatePaths, profileDir: privatePaths.at(-1)! });

type Options = ConstructorParameters<typeof LocalSandbox>[0] & { workingDirectory: string };

export async function privateSandbox(options: Options, hidden?: Hidden): Promise<LocalSandbox> {
  const kind = isolation();
  if (kind !== 'seatbelt' || !hidden) return new LocalSandbox({ ...options, isolation: kind });
  const path = join(hidden.profileDir, `${randomUUID()}.sb`);
  // Mastra writes its own policy to a path that does not exist yet.
  const probe = new LocalSandbox({ ...options, isolation: kind, nativeSandbox: { ...options.nativeSandbox, seatbeltProfilePath: path } });
  await probe._start();
  const generated = readFileSync(path, 'utf8');
  await probe._destroy();
  const denials = hidden.paths.map(p => `(deny file-read* file-write* (subpath ${JSON.stringify(p)}))`).join('\n');
  // Without its marker the file counts as hand-written, and is used exactly as it is.
  writeFileSync(path, `${generated.split('\n').filter(line => !line.includes('mastra-generated-profile')).join('\n')}\n${denials}\n`);
  const sandbox = new LocalSandbox({ ...options, isolation: kind, nativeSandbox: { ...options.nativeSandbox, seatbeltProfilePath: path } });
  await sandbox._start();
  rmSync(path, { force: true });
  return sandbox;
}
