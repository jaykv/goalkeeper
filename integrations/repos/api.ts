import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

export interface Repo {
  id: string;
  name: string;
  path: string;
  /** Set when goalkeeper cloned it: approved work is pushed there as a branch. */
  url?: string;
  previewUrl?: string;
  /** A command you wrote that makes a fresh copy ready, such as installing dependencies. */
  setupCommand?: string;
  /** The only hosts an agent's commands may reach, such as a package registry. Empty: none. */
  allowedHosts?: string[];
  /** Goalkeeper's own, not one of yours. */
  hidden?: boolean;
}

interface Copy {
  workdir: string;
  branch: string;
  baseSha: string;
}

export interface Repos {
  list(): Repo[];
  get(id: string): Repo;
  /** An empty repository of the app's own, for sessions that are about the app rather than code. */
  scratch(): Repo;
  /**
   * A session's own clone on its own branch. Not a worktree: a worktree shares your refs, so an
   * agent could move your branches without asking. `at`: start from this commit instead of the
   * repository's latest, as a replay of past work does.
   */
  createCopy(repoId: string, sessionId: string, at?: string): Copy;
  removeCopy(workdir: string): void;
  /** Runs the setup command in a copy no agent has touched yet. */
  prepare(repoId: string, workdir: string): Promise<{ command: string; output: string } | undefined>;
  /**
   * Commits whatever is left uncommitted and points the session's branch at the result, wherever
   * the agent had checked out. Returns whether anything differs from the starting point.
   */
  commitAll(workdir: string, message: string, branch: string, baseSha: string): boolean;
  diff(workdir: string, baseSha: string): string;
  files(workdir: string): string[];
  /** The files your repository tracks, as its checked-out branch has them. */
  tracked(repoId: string): string[];
  head(workdir: string): string;
  /** Paths that differ between the starting point and the branch. */
  changed(workdir: string, baseSha: string): string[];
  /** Puts the files back to a checkpoint, discarding everything after it. */
  restore(workdir: string, branch: string, sha: string): void;
  /** Puts a copy at a commit of another one, on its own branch. */
  startFrom(workdir: string, branch: string, from: string, sha: string): void;
  /**
   * Merges another copy's branch into this copy's, for work done side by side that should become
   * one change. Throws, leaving this copy as it was, if they conflict.
   */
  take(workdir: string, from: string, fromBranch: string): void;
  /** Throws away uncommitted changes in a copy. */
  discard(workdir: string): void;
  /** Brings the session's branch into your repository, without merging it. */
  publish(repoId: string, workdir: string, branch: string): void;
  /**
   * What approval does. A local repository: merge into your checked-out branch. A cloned one:
   * push the branch to its origin, for review there.
   */
  merge(repoId: string, workdir: string, branch: string): void;
}

/** A session's branch is about to leave goalkeeper: a local merge, or a push. Throw to refuse. */
export const MergeHook = defineHook<{ repoId: string; workdir: string; branch: string }>('repo.merge');

export const ReposService = defineService<Repos>('repos');

// Helpers other integrations share. Server-only: a web page that imports this file uses its types and hooks.
export { git } from './git.ts';
export { readInside } from './files.ts';
export { parseRemote } from './hosts.ts';
export { hiddenFrom, privateSandbox, type Hidden } from './sandbox.ts';
