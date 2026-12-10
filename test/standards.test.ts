import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Principle } from '../integrations/principles/api.ts';
import { detect, parse, place, readBack } from '../integrations/standards/standards.ts';
import { gitRepo, product, root, sh } from './helpers.ts';

const fixtures = join(root, 'test', 'fixtures', 'standards');
const reader = (dir: string) => (path: string) => {
  try {
    return readFileSync(join(fixtures, dir, path), 'utf8');
  } catch {
    return undefined;
  }
};

/** A git repository holding one fixture's files, committed. */
function repoFrom(fixture: string) {
  const dir = gitRepo();
  cpSync(join(fixtures, fixture), dir, { recursive: true });
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', 'fixture');
  return dir;
}

describe('team standards', () => {
  it('suggest the commands each repository already has', () => {
    expect(detect(reader('node'))).toEqual(
      expect.arrayContaining([
        'Run `pnpm test` before saying a change works.',
        'Run `pnpm typecheck`; a change that does not type-check is not done.',
        'Run `pnpm lint` and fix what it finds instead of silencing it.',
      ]),
    );
    expect(detect(reader('python'))).toEqual(expect.arrayContaining(['Run `pytest` before saying a change works.', 'Run `ruff check` and fix what it finds instead of silencing it.']));
    const go = detect(reader('go'));
    expect(go).toContain('Run `go test ./...` before saying a change works.');
    // One way to say "the tests pass", not two.
    expect(go).not.toContain('Run `make test` before saying a change works.');
  });

  it('read a hand-edited section, and replace only that section', () => {
    const written = readFileSync(join(fixtures, 'written.md'), 'utf8');
    const found = parse(written);
    expect(found).toEqual({
      org: [
        { text: 'Ask before adding a new dependency.', locked: true },
        { text: 'Commit messages say why, not only what.', locked: false },
        { text: 'Keep each change to one concern.', locked: false },
      ],
      codebase: [{ text: 'Run `pnpm test` before saying a change works.', locked: true }],
    });
    const again = place(written, { ...found, codebase: [] });
    expect(again.startsWith('# Working on shop\n\n<!-- goalkeeper:standards -->')).toBe(true);
    expect(again).toContain('Hand-written notes after the section.');
    expect(again).not.toContain('### This codebase');
    expect(parse(again)).toEqual({ ...found, codebase: [] });
    // A file with no section gets one at the end; an empty one is only the section.
    expect(place('# Mine\n', found).startsWith('# Mine\n\n<!-- goalkeeper:standards -->')).toBe(true);
    expect(parse(place('', found))).toEqual(found);
    expect(parse('# No section here\n- **Locked:** stray')).toEqual({ org: [], codebase: [] });
  });

  it('read back what every agent will hear, locked apart from defaults', () => {
    const heard = readBack({ org: [{ text: 'Ask first.', locked: true }], codebase: [{ text: 'Small PRs', locked: false }, { text: ' ', locked: true }] }, 'Shop');
    expect(heard).toEqual({ locked: ['Ask first (every project).'], defaults: ['Small PRs (Shop).'] });
  });

  it('become principles with their lock, and go into every repository of the project as AGENTS.md', async () => {
    const p = await product(() => {});
    const path = repoFrom('node');
    const repo = await p.call('POST', '/repos', { path });
    const plain = await p.call('POST', '/repos', { path: gitRepo() });
    const project = await p.call('POST', '/projects', { name: 'Shop', goal: 'Sell', repoIds: [repo.id, plain.id] });

    const first = await p.call('GET', `/standards?projectId=${project.id}`);
    expect(first.from).toBe('new');
    expect(first.suggestions.codebase).toContain('Run `pnpm test` before saying a change works.');
    expect(first.repos.map((r: { has: boolean }) => r.has).sort()).toEqual([false, true]);
    await expect(p.call('POST', '/standards', { org: [{ text: 'x', locked: true }] })).rejects.toThrow('project');

    const done = await p.call('POST', '/standards', {
      projectId: project.id,
      org: [
        { text: 'Ask before adding a new dependency.', locked: true },
        { text: 'Commit messages say why,\nnot only what.', locked: false },
        { text: '  ', locked: false },
      ],
      codebase: [{ text: 'Run `pnpm test` before saying a change works.', locked: true }],
    });
    expect(done.org).toBe(2);
    expect(done.repos.map((r: { result: string }) => r.result)).toEqual(['merged', 'merged']);

    // Merged into the person's own checkout, beside what the file already said.
    const file = readFileSync(join(path, 'AGENTS.md'), 'utf8');
    expect(file).toContain('- The checkout code lives in `src/checkout`.');
    expect(parse(file)).toEqual({
      org: [
        { text: 'Ask before adding a new dependency.', locked: true },
        { text: 'Commit messages say why, not only what.', locked: false },
      ],
      codebase: [{ text: 'Run `pnpm test` before saying a change works.', locked: true }],
    });
    expect(sh(path, 'status', '--porcelain').trim()).toBe('');

    // Agents are told them, and taste respects the lock.
    const principles = (await p.call<Principle[]>('GET', '/principles')).filter(x => x.from === 'standards');
    const locked = principles.find(x => x.text.startsWith('Ask before'))!;
    const open = principles.find(x => x.text.startsWith('Commit messages'))!;
    expect(principles.find(x => x.text.startsWith('Run'))!.projectId).toBe(project.id);
    expect(locked.projectId).toBeUndefined();
    await expect(p.call('POST', '/taste', { text: 'Add what I need', leansAway: locked.id })).rejects.toThrow('locked');
    await p.call('POST', '/taste', { text: 'Short commit messages', leansAway: open.id });

    // Again: one dropped, one unlocked. The rest keep their ids, so taste stays attached.
    const again = await p.call('POST', '/standards', {
      projectId: project.id,
      org: [{ text: 'Ask before adding a new dependency.', locked: false }, { text: 'Commit messages say why, not only what.', locked: false }],
      codebase: [],
    });
    expect(again.repos.map((r: { result: string }) => r.result)).toEqual(['merged', 'merged']);
    const after = (await p.call<Principle[]>('GET', '/principles')).filter(x => x.from === 'standards');
    expect(after.map(x => x.id).sort()).toEqual([locked.id, open.id].sort());
    expect(after.find(x => x.id === locked.id)!.locked).toBeFalsy();
    expect(parse(readFileSync(join(path, 'AGENTS.md'), 'utf8')).codebase).toEqual([]);

    // Nothing new to say: nothing is committed.
    const same = await p.call('POST', '/standards', { projectId: project.id, org: after.map(x => ({ text: x.text, locked: !!x.locked })), codebase: [] });
    expect(same.repos.map((r: { result: string }) => r.result)).toEqual(['unchanged', 'unchanged']);
    await p.kernel.stop();
  });

  it('start from a repository that already has standards written', async () => {
    const p = await product(() => {});
    const path = gitRepo();
    cpSync(join(fixtures, 'written.md'), join(path, 'AGENTS.md'));
    sh(path, 'add', '-A');
    sh(path, 'commit', '-qm', 'standards');
    const repo = await p.call('POST', '/repos', { path });
    const project = await p.call('POST', '/projects', { name: 'Shop', goal: 'Sell', repoIds: [repo.id] });
    const found = await p.call('GET', `/standards?projectId=${project.id}`);
    expect(found.from).toBe('repository');
    expect(found.org[0]).toEqual({ text: 'Ask before adding a new dependency.', locked: true });
    expect(found.repos[0].written).toBe(true);
    await p.kernel.stop();
  });
});
