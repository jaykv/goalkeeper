import { join } from 'node:path';
import type { Spec } from '@json-render/core';
import type { Session } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { fileToolServer } from '../sessions/file-tools.ts';
import { StoreService } from '../store/api.ts';
import { checked, guide, patched } from './catalog.ts';

export interface Panel {
  id: string;
  sessionId: string;
  name: string;
  spec: Spec;
  at: number;
}

const MAX_PANELS = 6;

const TOOLS = [
  {
    name: 'ui_show',
    description: `Draw a panel in the chat, or replace one. The spec is {"root": "<key>", "elements": {"<key>": {"type", "props", "children": ["<key>"]}}}. Components:\n${guide()}`,
    inputSchema: { type: 'object', properties: { panel: { type: 'string', description: 'A short name; reuse it to update' }, spec: { type: 'object' } }, required: ['panel', 'spec'] },
  },
  {
    name: 'ui_patch',
    description: 'Change part of a panel while you work, with JSON Patch operations on the spec, for example {"op":"replace","path":"/elements/bar/props/percent","value":60}. Call it as often as there is news.',
    inputSchema: { type: 'object', properties: { panel: { type: 'string' }, patches: { type: 'array', items: { type: 'object' } } }, required: ['panel', 'patches'] },
  },
];

const setup: ServerSetup = ctx => {
  const panels = ctx.use(StoreService).collection<Panel>('ui-panels');
  const sessions = ctx.use(SessionsService);

  function call(session: Session, tool: string, args: any): string {
    const name = String(args.panel ?? '').trim().slice(0, 40);
    if (!name) throw new Error('Name the panel');
    const id = `${session.id}:${name}`;
    const existing = panels.get(id);
    if (tool === 'ui_patch') {
      if (!existing) throw new Error(`There is no panel "${name}"; show it first`);
      if (!Array.isArray(args.patches) || args.patches.length > 100) throw new Error('patches is a list of up to 100 operations');
      panels.put({ ...existing, spec: patched(existing.spec, args.patches), at: Date.now() });
      return 'Updated.';
    }
    if (!existing && panels.all().filter(p => p.sessionId === session.id).length >= MAX_PANELS) throw new Error(`A session has at most ${MAX_PANELS} panels`);
    panels.put({ id, sessionId: session.id, name, spec: checked(args.spec), at: Date.now() });
    return 'Shown to the person.';
  }

  sessions.addTools(session => ({
    ui: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'ui', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args), maxCalls: 300 }) },
  }));
  ctx.route('GET', '/sessions/:id/panels', ({ params }) => panels.all().filter(p => p.sessionId === params.id));
};
export default setup;
