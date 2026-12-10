import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import type { Principle } from '../principles/api.ts';
import { ProjectsService } from '../projects/api.ts';
import { readInside, ReposService } from '../repos/api.ts';
import { StoreService } from '../store/api.ts';
import { detect, ORG_SUGGESTIONS, parse, place, tidy, type Standard, type Standards } from './standards.ts';

const FILE = 'AGENTS.md';

/** A file's text in a folder, or nothing when it is not there or not readable. */
const reader = (dir: string) => (path: string) => {
  try {
    return readInside(dir, path);
  } catch {
    return undefined;
  }
};

const list = (value: unknown): Standard[] =>
  Array.isArray(value) ? tidy(value.filter(s => s && typeof s.text === 'string').map(s => ({ text: s.text, locked: s.locked === true }))) : [];

const setup: ServerSetup = ctx => {
  const principles = ctx.use(StoreService).collection<Principle>('principles');
  const projects = ctx.use(ProjectsService);
  const repos = ctx.use(ReposService);

  /** The standards the interview wrote: the organization's, or one project's codebase. */
  const managed = (projectId?: string) =>
    principles
      .all()
      .filter(p => p.from === 'standards' && p.kind === 'principle' && p.projectId === projectId)
      .sort((a, b) => a.createdAt - b.createdAt);

  /**
   * Makes the principles match the list. One already there keeps its id, so what taste leans away from
   * and what outcomes counted stay attached; only its lock changes.
   */
  function sync(wanted: Standard[], projectId?: string) {
    const had = managed(projectId);
    const now = Date.now();
    wanted.forEach((s, i) => {
      const found = had.find(p => p.text.toLowerCase() === s.text.toLowerCase());
      principles.put(found ? { ...found, text: s.text, locked: s.locked || undefined } : { id: randomUUID(), kind: 'principle', text: s.text, projectId, locked: s.locked || undefined, from: 'standards', createdAt: now + i });
    });
    for (const p of had) if (!wanted.some(s => s.text.toLowerCase() === p.text.toLowerCase())) principles.delete(p.id);
  }

  const asStandards = (list: Principle[]): Standard[] => list.map(p => ({ text: p.text, locked: !!p.locked }));

  ctx.route('GET', '/standards', ({ query }) => {
    const projectId = query.projectId || undefined;
    const project = projectId ? projects.get(projectId) : undefined;
    const inRepos = project ? projects.repos(project.id) : [];
    const files = inRepos.map(r => ({ repo: r, read: reader(r.path) }));
    // What the repositories already say, for a first run on a codebase that has a section already.
    const written = files.map(f => parse(f.read(FILE) ?? '')).find(s => s.org.length || s.codebase.length);
    const org = managed();
    const codebase = projectId ? managed(projectId) : [];
    return {
      org: org.length ? asStandards(org) : (written?.org ?? []),
      codebase: codebase.length ? asStandards(codebase) : (written?.codebase ?? []),
      from: org.length || codebase.length ? 'goalkeeper' : written ? 'repository' : 'new',
      suggestions: { org: ORG_SUGGESTIONS, codebase: [...new Set(files.flatMap(f => detect(f.read)))] },
      repos: files.map(f => ({ id: f.repo.id, name: f.repo.name, has: !!f.read(FILE), written: !!f.read(FILE)?.includes('<!-- goalkeeper:standards -->') })),
    };
  });

  /**
   * A person pressed Write: the standards become principles, and each of the project's repositories
   * gets them in AGENTS.md, merged as approval merges (a cloned one gets a branch pushed for review).
   */
  ctx.route('POST', '/standards', ({ body }) => {
    const projectId = typeof body?.projectId === 'string' ? body.projectId : '';
    if (!projectId) throw new HttpError(400, 'Pick the project whose codebase these are for');
    const project = projects.get(projectId);
    const wanted: Standards = { org: list(body.org), codebase: list(body.codebase) };
    if (!wanted.org.length && !wanted.codebase.length) throw new HttpError(400, 'Add at least one standard');
    sync(wanted.org);
    sync(wanted.codebase, projectId);
    const results = projects.repos(project.id).map(repo => {
      const copy = repos.createCopy(repo.id, randomUUID());
      try {
        const before = reader(copy.workdir)(FILE) ?? '';
        writeFileSync(join(copy.workdir, FILE), place(before, wanted));
        if (!repos.commitAll(copy.workdir, 'Team standards from the goalkeeper interview', copy.branch, copy.baseSha)) return { id: repo.id, name: repo.name, result: 'unchanged' };
        repos.merge(repo.id, copy.workdir, copy.branch);
        return { id: repo.id, name: repo.name, result: repo.url ? 'pushed' : 'merged', branch: copy.branch };
      } catch (error) {
        return { id: repo.id, name: repo.name, result: 'failed', detail: (error as Error).message };
      } finally {
        // After the merge's listeners, which still read the copy (provenance records its head).
        setTimeout(() => repos.removeCopy(copy.workdir), 1000).unref();
      }
    });
    return { org: wanted.org.length, codebase: wanted.codebase.length, repos: results };
  });
};
export default setup;
