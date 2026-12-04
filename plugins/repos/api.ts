import { defineService } from '@goalkeeper/sdk/server';

export interface Repo {
  id: string;
  name: string;
  path: string;
  previewUrl?: string;
  /** A command you wrote that makes a fresh copy ready, such as installing dependencies. */
  setupCommand?: string;
}

export interface Copy {
  workdir: string;
  branch: string;
  baseSha: string;
}

export interface Repos {
  list(): Repo[];
  get(id: string): Repo;
  /**
   * A session's own clone on its own branch. Not a worktree: a worktree shares your refs, so an
   * agent could move your branches without asking.
   */
  createCopy(repoId: string, sessionId: string): Copy;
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
  /** Throws away uncommitted changes in a copy. */
  discard(workdir: string): void;
  /** Brings the session's branch into your repository, without merging it. */
  publish(repoId: string, workdir: string, branch: string): void;
  /** Merges a session's branch into your checked-out branch. */
  merge(repoId: string, workdir: string, branch: string): void;
}

export const ReposService = defineService<Repos>('repos');
