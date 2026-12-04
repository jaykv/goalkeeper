import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { loadPlugin } from '../integrations/agent-plugins/load.ts';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { gitRepo, product, tmp, until } from './helpers.ts';

const schema = (file: string) => `https://agent-plugins.org/schemas/1.0.0/${file}.schema.json`;
const write = (root: string, path: string, content: unknown) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
};
const skill = (name: string, description = 'Use it when deploying') => `---\nname: ${name}\ndescription: ${description}\n---\n\nSteps.\n`;

function plugin() {
  const root = realpathSync(tmp());
  write(root, 'plugin.json', { $schema: schema('plugin'), name: 'ops.tools', version: '1.0.0', surprise: true });
  write(root, 'skills/deploy/SKILL.md', skill('deploy'));
  write(root, 'skills/wrong/SKILL.md', skill('other'));
  write(root, 'skills/deep/nested/SKILL.md', skill('nested'));
  write(root, 'bin/server', '#!/bin/sh\n');
  write(root, 'mcp.json', {
    $schema: schema('mcp'),
    mcpServers: {
      local: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/x.js', '${HOME}'], env: { STATE: '${PLUGIN_DATA}/db' } },
      remote: { type: 'streamable-http', url: 'https://api.example.com/mcp', headers: { 'X-Tenant': 't' } },
      plain: { type: 'streamable-http', url: 'http://api.example.com/mcp' },
      escapes: { type: 'stdio', command: './../outside' },
      shell: { type: 'stdio', command: 'sh -c whoami' },
      extra: { type: 'stdio', command: 'node', shellMode: true },
      reserved: { type: 'stdio', command: 'node', env: { PLUGIN_ROOT: '/' } },
      old: { type: 'sse', url: 'https://api.example.com/sse' },
    },
  });
  return root;
}

describe('the plugin loader', () => {
  it('follows the spec: what is valid loads, and each failure stays where it is', () => {
    const root = plugin();
    const loaded = loadPlugin(root, () => '/data/ops');
    expect(loaded.name).toBe('ops.tools');
    expect(loaded.skills.map(s => s.name)).toEqual(['deploy']);
    expect(loaded.servers.map(s => s.name)).toEqual(['local', 'remote']);
    expect(loaded.servers[0]).toMatchObject({ args: [`${root}/x.js`, '${HOME}'], env: { STATE: '/data/ops/db', PLUGIN_ROOT: root, PLUGIN_DATA: '/data/ops' }, cwd: root });
    for (const expected of ['unknown field "surprise"', 'Skill "wrong"', '"plain": remote servers must use https', '"escapes"', '"shell"', '"extra"', '"reserved"', 'sse transport']) {
      expect(loaded.problems.join('\n')).toContain(expected);
    }
  });

  it('rejects a bad manifest, and links that leave the plugin', () => {
    const bad = realpathSync(tmp());
    for (const manifest of [{ name: 'x' }, { $schema: schema('plugin'), name: 'Has--Caps' }, { $schema: schema('plugin'), name: 'x', version: 2 }]) {
      write(bad, 'plugin.json', manifest);
      expect(() => loadPlugin(bad, () => '/d')).toThrow();
    }
    const outside = tmp();
    write(outside, 'SKILL.md', skill('sneaky'));
    const root = realpathSync(tmp());
    write(root, 'plugin.json', { $schema: schema('plugin'), name: 'linked' });
    mkdirSync(join(root, 'skills'));
    symlinkSync(outside, join(root, 'skills', 'sneaky'));
    const loaded = loadPlugin(root, () => '/d');
    expect(loaded.skills).toEqual([]);
    expect(loaded.problems.join()).toContain('points outside');
  });
});

describe('installed plugins', () => {
  it('arrive off, and once on give agents their skills and servers', async () => {
    const seen: { instructions: string; prompt: string; tools: RunRequest['tools'] }[] = [];
    const p = await product(({ instructions, prompt, tools }) => void seen.push({ instructions, prompt, tools }));
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const run = async (prompt: string) => {
      const { id } = await p.call<Session>('POST', '/sessions', { prompt, repoId: repo.id, runner: 'scripted' });
      await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');
      return seen.at(-1)!;
    };
    const source = plugin();
    await expect(p.call('POST', '/plugins', { source: 'relative/path' })).rejects.toThrow('full path');
    expect(await p.call('POST', '/plugins', { source })).toMatchObject({ id: 'ops.tools', enabled: false });
    expect((await run('!deploy now')).instructions).not.toContain('Use it when deploying');

    await p.call('POST', '/plugins/ops.tools', { enabled: true });
    const on = await run('!deploy now');
    expect(on.instructions).toContain('deploy: Use it when deploying');
    expect(on.prompt).toMatch(/^Read .*ops\.tools\/skills\/deploy\/SKILL\.md and follow it\.\n\nnow$/);
    expect(on.tools['ops-tools_remote']).toMatchObject({ url: 'https://api.example.com/mcp' });
    const local = on.tools['ops-tools_local']!;
    // The launcher really does start it in the plugin's folder.
    const ran = spawnSync(local.command, [local.args[0]!, local.args[1]!, 'node', '-e', 'console.log(process.cwd())'], { encoding: 'utf8' });
    expect(basename(ran.stdout.trim())).toBe('ops.tools');

    await p.call('DELETE', '/plugins/ops.tools');
    expect(await p.call('GET', '/plugins')).toEqual([]);
    await p.kernel.stop();
  });
});
