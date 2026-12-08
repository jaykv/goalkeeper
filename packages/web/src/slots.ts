import { COMMAND_ID, type WebIntegration } from '@goalkeeper/sdk/web';
import { createElement, type ComponentType } from 'react';
import { Boundary } from './Boundary.tsx';

const guard = <P extends object>(Part: ComponentType<P>) =>
  function Guarded(props: P) {
    return createElement(Boundary, { children: createElement(Part, props) });
  };
const guarded = <T extends { Component: ComponentType<any> }>(items: T[]) =>
  items.map(item => ({ ...item, Component: guard(item.Component) }));

/** Merges what the switched-on integrations contribute to each slot. */
export function collect(active: string[], integrations: Record<string, WebIntegration>): Required<WebIntegration> {
  const list = active.flatMap(id => integrations[id] ?? []);
  const sorted = <T extends { order: number }>(items: T[]) => items.sort((a, b) => a.order - b.order);
  return {
    rail: sorted(list.flatMap(p => p.rail ?? [])),
    routes: list.flatMap(p => p.routes ?? []).map(r => ({ ...r, element: createElement(Boundary, { key: r.path, children: r.element }) })),
    panel: guarded(sorted(list.flatMap(p => p.panel ?? []))),
    sessionTabs: guarded(sorted(list.flatMap(p => p.sessionTabs ?? []))),
    sessionActions: guarded(list.flatMap(p => p.sessionActions ?? [])),
    chatBlocks: guarded(list.flatMap(p => p.chatBlocks ?? [])),
    overlays: guarded(list.flatMap(p => p.overlays ?? [])),
    composerModes: list.flatMap(p => p.composerModes ?? []),
    chatCommands: list.flatMap(p => p.chatCommands ?? []).filter((c, i, all) => /^[a-z0-9][a-z0-9-]*$/.test(c.name) && all.findIndex(o => o.name === c.name) === i),
    composerActions: guarded(list.flatMap(p => p.composerActions ?? [])),
    settings: guarded(sorted(list.flatMap(p => p.settings ?? []))),
    // One id, one command: the first integration to name it keeps it.
    commands: list.flatMap(p => p.commands ?? []).filter((c, i, all) => COMMAND_ID.test(c.id) && all.findIndex(o => o.id === c.id) === i),
  };
}
