/**
 * AGENTS.md: "Nothing may let an agent merge, push or answer a decision without a person." Agents reach
 * the server only through what it hands them (tools, hooks on their turns, the MCP server, alerts), and
 * none of that is a person's request. So every merge, push and answer in the server code must sit in a
 * route a person calls or in the action a Needs you card runs once a person approves it. The few that
 * do not are listed below with the reason each is safe; a new one fails until someone decides.
 */
import { execFileSync } from 'node:child_process';
import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { allowed } from '../integrations/helper/catalog.ts';
import { createInbox } from '../integrations/needs-you/service.ts';
import { fileStore } from '../integrations/store/server.ts';
import { HookRegistry } from '../packages/server/src/hooks.ts';
import { gitRepo, product, tmp, until } from './helpers.ts';
import { powers } from './powers.ts';

/** Answers code may give a card on its own: neither runs the card's action, and `ack` only closes a report. */
const QUIET = ['ack', 'dismiss'];

/** Calls the server makes to its own routes without a person in that call, and why each is safe. */
const REQUESTS: Record<string, string> = {
  // Runs only what a person pressed Apply on, and Keeper may propose only the paths in catalog.ts,
  // which the test below checks hold no power.
  'integrations/helper/server.ts › apply': 'person applied it',
  // The front of the server: hands on a person's own request to the setup they are in.
  'packages/server/src/universes.ts › request': 'person made it',
};

const all = powers();
const show = (list: typeof all) => list.map(p => `${p.where}: ${p.call}`);

describe('only a person merges, pushes or answers a decision', () => {
  it('merges and pushes only from a route a person calls or a card a person approves', () => {
    // repos/service.ts › merge is the merge itself: what calls it is what is checked.
    const loose = all.filter(p => (p.does === 'merge' || p.does === 'push') && p.guard === 'none' && p.where !== 'integrations/repos/service.ts › merge');
    expect(show(loose)).toEqual([]);
    // And something does merge and push, so the scan is still looking at the right calls.
    expect(all.filter(p => p.does === 'merge' && p.guard === 'approval').length).toBeGreaterThan(0);
  });

  it('answers a card without a person only by closing it', () => {
    const loose = all.filter(p => p.does === 'resolve' && p.guard === 'none' && !p.answers?.every(a => QUIET.includes(a)));
    expect(show(loose)).toEqual([]);
  });

  it('calls its own routes without a person only to read, apart from the reviewed few', () => {
    const loose = all.filter(p => p.does === 'request' && p.guard === 'none' && p.method !== 'GET').map(p => p.where);
    expect([...new Set(loose)].sort()).toEqual(Object.keys(REQUESTS).sort());
  });

  it('lets Keeper propose no route that merges, pushes or answers', () => {
    const routes = [...new Set(all.filter(p => p.guard === 'route').map(p => p.route!))];
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string];
      expect(allowed(method, path.replace(/:[a-z]+/gi, 'x1')), route).toBeFalsy();
    }
  });

  it('refuses an approval given by an answer meant only to close', async () => {
    let ran = false;
    const inbox = createInbox(fileStore(tmp()), new HookRegistry());
    inbox.registerAction('merge', () => void (ran = true));
    const card = inbox.add({ kind: 'approve', title: 'Merge it', detail: '', action: { type: 'merge', payload: {} } });
    await expect(inbox.resolve(card.id, 'ack')).rejects.toThrow(/does not answer/);
    await inbox.resolve(card.id, 'dismiss');
    expect(ran).toBe(false);
  });

  it("gives an agent a copy with nowhere to push", async () => {
    const p = await product(() => {});
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'hi', repoId, runner: 'scripted' });
    const done = await until(async () => {
      const now = await p.call<Session>('GET', `/sessions/${s.id}`);
      return now.status !== 'working' && now;
    });
    expect(execFileSync('git', ['remote'], { cwd: done.workdir, encoding: 'utf8' }).trim()).toBe('');
    await p.kernel.stop();
  });
});
