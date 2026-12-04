import type { WebIntegration } from '@goalkeeper/sdk/web';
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
    composerActions: guarded(list.flatMap(p => p.composerActions ?? [])),
    settings: guarded(sorted(list.flatMap(p => p.settings ?? []))),
  };
}
