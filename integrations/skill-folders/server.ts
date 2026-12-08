import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { parse as yaml } from 'yaml';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { readSkills, type Skill } from '../agent-plugins/api.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';

/** The folders that hold skills, most specific last: a repository's skill wins over yours of the same name. */
export const FOLDERS = ['.agents', '.claude'];

export interface Found extends Skill {
  /** "yours" from the home folder, "repository" from the repository. */
  from: 'yours' | 'repository';
  folder: string;
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/** Skills in a folder of your own, following links. */
function linked(dir: string, problems: string[]): Skill[] {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names.flatMap(name => {
    const path = real(join(dir, name, 'SKILL.md'));
    if (!path) return [];
    try {
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8'))?.[1];
      const { description } = (front && yaml(front)) || {};
      if (typeof description !== 'string' || !description.trim()) throw new Error('needs a description in its frontmatter');
      return [{ name, description: description.trim().replace(/\s+/g, ' ').slice(0, 1024), path }];
    } catch (error) {
      problems.push(`Skill "${name}": ${(error as Error).message}`);
      return [];
    }
  });
}

/** Every skill in the home folder and in one checkout, by name, the repository's winning. */
export function skillsIn(home: string, checkout: string | undefined, problems: string[] = []): Found[] {
  const byName = new Map<string, Found>();
  const look = (base: string, from: Found['from']) => {
    for (const folder of FOLDERS) {
      const root = real(join(base, folder));
      if (!root) continue;
      // Yours may be links between folders (~/.claude/skills to ~/.agents/skills, as installers make).
      // A repository's may not leave the repository.
      const found = from === 'yours' ? linked(join(root, 'skills'), problems) : readSkills(root, problems);
      for (const s of found) byName.set(s.name, { ...s, from, folder: `${from === 'yours' ? '~' : '.'}/${folder}/skills` });
    }
  };
  look(home, 'yours');
  if (checkout) look(checkout, 'repository');
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const home = homedir();
  // A session reads its own copy, so a skill changed on its branch is the one it sees.
  const of = (session: Session) => skillsIn(home, session.workdir || undefined);

  sessions.addContext(session => {
    const found = of(session);
    if (!found.length) return '';
    return `# Skills\nWhen one fits the task, read its file first and follow it. Paths inside it are relative to its folder.\n${found
      .map(s => `- ${s.name}: ${s.description} (${s.path})`)
      .join('\n')}`;
  }, 'Skills from your folders');
  // "/name do this" points the agent at that skill.
  sessions.addCommands(({ repoId, session }) =>
    skillsIn(home, session?.workdir || repos.get(repoId).path).map(s => ({
      name: s.name,
      description: s.description,
      from: s.from === 'yours' ? 'Your skills' : 'This repository’s skills',
      expand: (rest, at) => {
        const here = of(at).find(x => x.name === s.name) ?? s;
        return `Read ${here.path} and follow it.\n\n${rest}`.trim();
      },
    })),
  );

  ctx.route('GET', '/skill-folders', () => {
    const problems: string[] = [];
    const yours = skillsIn(home, undefined, problems);
    return {
      yours: yours.map(({ name, description, folder }) => ({ name, description, folder })),
      repositories: repos
        .list()
        .filter(r => !r.hidden)
        .map(r => ({
          id: r.id,
          name: r.name,
          skills: skillsIn('/nonexistent-home', r.path, problems).map(({ name, description, folder }) => ({ name, description, folder })),
        })),
      problems,
    };
  });
};
export default setup;
