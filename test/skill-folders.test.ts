import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { skillsIn } from '../integrations/skill-folders/server.ts';

const skill = (dir: string, name: string, description: string) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nSteps.\n`);
};

describe('skill folders', () => {
  it('finds yours and the repository’s, the repository winning, and follows your links but not a repository’s', () => {
    const home = mkdtempSync(join(tmpdir(), 'gk-home-'));
    const repo = mkdtempSync(join(tmpdir(), 'gk-repo-'));
    skill(join(home, '.agents/skills'), 'deploy', 'How I deploy');
    skill(join(home, '.agents/skills'), 'review', 'My review checklist');
    mkdirSync(join(home, '.claude'), { recursive: true });
    symlinkSync(join(home, '.agents/skills'), join(home, '.claude/skills'));
    skill(join(repo, '.agents/skills'), 'review', 'This repository’s review checklist');
    mkdirSync(join(repo, '.claude/skills'), { recursive: true });
    symlinkSync(join(home, '.agents/skills/deploy'), join(repo, '.claude/skills/leak'));

    const problems: string[] = [];
    const found = skillsIn(home, repo, problems);
    expect(found.map(s => [s.name, s.from, s.description])).toEqual([
      ['deploy', 'yours', 'How I deploy'],
      ['review', 'repository', 'This repository’s review checklist'],
    ]);
    expect(problems.some(p => p.includes('leak'))).toBe(true);
    expect(skillsIn(home, undefined).length).toBe(2);
  });
});
