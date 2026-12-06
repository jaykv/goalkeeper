import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the public page is plain JavaScript, served as is.
import { decodeShared, describe as describeShared, normalizeAddress, openLink } from '../site/viewer.js';
import { encode, PUBLIC_SHARE_PAGE, sharePage } from '../integrations/universes/share.ts';
import { gitRepo, product } from './helpers.ts';

describe('the public page for a shared Bot or workflow', () => {
  afterEach(() => void delete process.env.GOALKEEPER_SHARE_PAGE);

  it('reads a code goalkeeper made, from a link or a sentence, without a server', async () => {
    const here = await product(() => {});
    const repo = await here.call('POST', '/repos', { path: gitRepo() });
    await here.call('POST', '/secrets', { name: 'DEPLOY_TOKEN', value: 'tok-abcdefgh12345', hosts: ['api.example.com'] });
    const bot = await here.call('POST', '/bots', {
      name: 'Release Bot',
      repoId: repo.id,
      runner: 'scripted',
      goal: 'Ship weekly; never paste tok-abcdefgh12345',
      measure: 'A release every Friday',
      metricCommand: 'npm run releases',
      intervalMinutes: 1440,
      may: 'investigate',
      askFirst: 'merging',
    });
    const { code } = await here.call('POST', '/share/bots/make', { id: bot.id });
    const shared = await decodeShared(`look: ${PUBLIC_SHARE_PAGE}#${code} :)`);
    expect(shared.kind).toBe('bots');
    expect(shared.code).toBe(code);
    expect(JSON.stringify(shared.item)).not.toContain('tok-abcdefgh12345');

    const view = describeShared(shared);
    expect(view.name).toBe('Release Bot');
    expect(view.lines.map((l: any) => l.title)).toEqual(['Goal', 'How it knows it is working', 'It may', 'It asks first before']);
    expect(view.facts).toContain('Wakes every day');
    // What it would run is shown up front, and said to arrive off.
    expect(view.runs).toEqual(['npm run releases']);
    expect(view.notes.join(' ')).toMatch(/switched off/);
  });

  it('lays out a workflow: its trigger, nested steps and every command it runs', async () => {
    const code = encode('workflows', {
      name: 'Nightly check',
      description: 'Keeps main green',
      trigger: { kind: 'schedule', everyMinutes: 1440 },
      steps: [
        { id: 'tests', kind: 'check', title: 'Tests pass', command: 'npm test' },
        { id: 'loop', kind: 'repeat', title: 'Climb', steps: [{ id: 'try', kind: 'agent', title: 'Try one thing', prompt: 'Improve it' }], measure: { command: 'npm run score' } },
        { id: 'ok', kind: 'approval', title: 'Merge it' },
      ],
    });
    const view = describeShared(await decodeShared(code));
    expect(view.facts).toEqual(['Runs every day', '3 steps']);
    expect(view.steps[1].steps[0]).toMatchObject({ title: 'Try one thing', kind: 'an agent works', prompt: 'Improve it' });
    expect(view.runs).toEqual(['npm test', 'npm run score']);
  });

  it('says plainly when a code is damaged or is not one', async () => {
    await expect(decodeShared('hello')).rejects.toThrow(/no share code/);
    await expect(decodeShared('gk1.bots.AAAAbroken')).rejects.toThrow(/damaged/);
    const other = encode('workflows', { name: 'x' }).replace('gk1.workflows.', 'gk1.bots.');
    await expect(decodeShared(other)).rejects.toThrow(/newer goalkeeper/);
  });

  it('opens it in your own goalkeeper, with the code after the # and only for web addresses', () => {
    expect(openLink('localhost:4300', 'gk1.bots.x')).toBe('http://localhost:4300/share#gk1.bots.x');
    expect(openLink('https://gk.example.com/share/', 'gk1.bots.x')).toBe('https://gk.example.com/share#gk1.bots.x');
    expect(openLink('gk.example.com/team', 'gk1.bots.x')).toBe('https://gk.example.com/team/share#gk1.bots.x');
    expect(normalizeAddress('javascript:alert(1)')).toBeUndefined();
    expect(normalizeAddress('')).toBeUndefined();
  });

  it('never writes shared text as markup, and allows no script but its own', () => {
    const js = readFileSync(new URL('../site/viewer.js', import.meta.url), 'utf8');
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
    expect(html).toContain("script-src 'self'");
    expect(html).toContain("connect-src 'none'");
  });

  it('points share links at the public page unless set otherwise', async () => {
    expect(sharePage(undefined)).toBe(PUBLIC_SHARE_PAGE);
    expect(sharePage('here')).toBe('here');
    expect(sharePage('https://bots.example.com/gk/?x=1')).toBe('https://bots.example.com/gk/');
    expect(sharePage('ftp://nope')).toBe(PUBLIC_SHARE_PAGE);
    expect((await (await product(() => {})).call('GET', '/share/page')).page).toBe(PUBLIC_SHARE_PAGE);
    process.env.GOALKEEPER_SHARE_PAGE = 'here';
    expect((await (await product(() => {})).call('GET', '/share/page')).page).toBe('here');
  });
});
