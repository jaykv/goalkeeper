/**
 * How it all connects: projects on the left, the repositories they span in the middle, and the Bots
 * and workflows that work in each on the right. Hover one to follow its lines; click to open it.
 */
import type { Bot, Project } from '@goalkeeper/sdk';
import { Card } from '@goalkeeper/sdk/ui';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Workflow } from '../workflows/api.ts';

type Kind = 'project' | 'repo' | 'bot' | 'workflow';
interface Node {
  id: string;
  kind: Kind;
  name: string;
  note: string;
  to: string;
  x: number;
  y: number;
}

const W = 900;
const ROW = 44;
const BOX = { w: 200, h: 32 };
const KIND: Record<Kind, string> = { project: 'Project', repo: 'Repository', bot: 'Bot', workflow: 'Workflow' };

export function ConnectionMap({ projects, repos, bots, workflows }: { projects: Project[]; repos: { id: string; name: string }[]; bots: (Bot & { status?: string })[]; workflows: Workflow[] }) {
  const navigate = useNavigate();
  const [focus, setFocus] = useState<string>();
  // A phone is too narrow for three columns of boxes, so it starts on the table.
  const [table, setTable] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);

  const used = repos.filter(r => projects.some(p => p.repoIds.includes(r.id)) || bots.some(b => b.repoId === r.id) || workflows.some(w => w.repoId === r.id));
  if (!used.length) return null;
  const at = (id: string) => used.findIndex(r => r.id === id);
  const workers = [
    ...bots.filter(b => at(b.repoId) >= 0).map(b => ({ id: `bot:${b.id}`, kind: 'bot' as const, name: b.name, note: b.status ?? 'Bot', to: `/bots/${b.id}`, repo: b.repoId })),
    ...workflows.filter(w => at(w.repoId) >= 0).map(w => ({ id: `workflow:${w.id}`, kind: 'workflow' as const, name: w.name, note: w.enabled ? 'Workflow' : 'Workflow, off', to: `/workflows/${w.id}`, repo: w.repoId })),
  ].sort((a, b) => at(a.repo) - at(b.repo));
  const groups = projects.filter(p => p.repoIds.some(id => at(id) >= 0)).sort((a, b) => Math.min(...a.repoIds.map(at).filter(i => i >= 0)) - Math.min(...b.repoIds.map(at).filter(i => i >= 0)));

  const columns = groups.length ? [20, 350, 680] : [0, 120, 580];
  const rows = Math.max(groups.length, used.length, workers.length);
  const H = rows * ROW + 8;
  // Each column is centred against the tallest, so short columns sit in the middle.
  const place = (count: number, i: number) => 4 + (H - 8 - count * ROW) / 2 + i * ROW;
  const nodes: Node[] = [
    ...groups.map((p, i) => ({ id: `project:${p.id}`, kind: 'project' as const, name: p.name, note: `${p.repoIds.length} ${p.repoIds.length === 1 ? 'repository' : 'repositories'}`, to: '/projects', x: columns[0]!, y: place(groups.length, i) })),
    ...used.map((r, i) => ({ id: `repo:${r.id}`, kind: 'repo' as const, name: r.name, note: 'Repository', to: '/settings/repos', x: columns[1]!, y: place(used.length, i) })),
    ...workers.map((w, i) => ({ ...w, x: columns[2]!, y: place(workers.length, i) })),
  ];
  const node = new Map(nodes.map(n => [n.id, n]));
  const edges = [
    ...groups.flatMap(p => p.repoIds.filter(id => at(id) >= 0).map(id => [`project:${p.id}`, `repo:${id}`] as const)),
    ...workers.map(w => [`repo:${w.repo}`, w.id] as const),
  ];
  const lit = (id: string) => !focus || focus === id || edges.some(([a, b]) => (a === focus && b === id) || (b === focus && a === id));
  const edgeLit = (a: string, b: string) => !focus || a === focus || b === focus;
  const path = (a: Node, b: Node) => {
    const x1 = a.x + BOX.w, y1 = a.y + BOX.h / 2, x2 = b.x, y2 = b.y + BOX.h / 2, mid = (x1 + x2) / 2;
    return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
  };
  const fill: Record<Kind, string> = { project: 'var(--s2)', repo: 'var(--axis)', bot: 'var(--s1)', workflow: 'var(--s1)' };

  return (
    <div data-testid="map">
      <Card className="gk-viz space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium">How it connects</h2>
          <button className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setTable(!table)}>
            {table ? 'Show map' : 'Show table'}
          </button>
        </div>
        {table ? (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-normal">From</th>
                <th className="py-1 text-left font-normal">Works in</th>
              </tr>
            </thead>
            <tbody>
              {edges.map(([a, b]) => {
                const [from, to] = node.get(a)!.kind === 'repo' ? [node.get(b)!, node.get(a)!] : [node.get(a)!, node.get(b)!];
                return (
                  <tr key={a + b} className="border-t border-border">
                    <td className="py-1"><Link to={from.to} className="hover:underline">{from.name}</Link> <span className="text-xs text-muted-foreground">{KIND[from.kind]}</span></td>
                    <td className="py-1">{to.name}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[36rem]" width="100%" role="group" aria-label={`${groups.length} projects, ${used.length} repositories, ${workers.length} Bots and workflows, connected`} onMouseLeave={() => setFocus(undefined)}>
              {edges.map(([a, b]) => (
                <path key={a + b} d={path(node.get(a)!, node.get(b)!)} fill="none" stroke={edgeLit(a, b) && focus ? 'var(--s1)' : 'var(--axis)'} strokeWidth={edgeLit(a, b) && focus ? 2 : 1.25} opacity={edgeLit(a, b) ? 1 : 0.25} />
              ))}
              {nodes.map(n => (
                <g
                  key={n.id}
                  transform={`translate(${n.x},${n.y})`}
                  opacity={lit(n.id) ? 1 : 0.35}
                  className="cursor-pointer"
                  tabIndex={0}
                  role="link"
                  aria-label={`${KIND[n.kind]} ${n.name}`}
                  onMouseEnter={() => setFocus(n.id)}
                  onFocus={() => setFocus(n.id)}
                  onClick={() => navigate(n.to)}
                  onKeyDown={e => e.key === 'Enter' && navigate(n.to)}
                >
                  <rect width={BOX.w} height={BOX.h} rx={8} fill="var(--surface)" stroke={focus === n.id ? 'var(--s1)' : 'var(--grid)'} strokeWidth={focus === n.id ? 2 : 1} />
                  <rect x={0} y={0} width={4} height={BOX.h} rx={2} fill={fill[n.kind]} />
                  <text x={12} y={14} fontSize={12} fill="currentColor">{n.name.length > 26 ? `${n.name.slice(0, 25)}…` : n.name}</text>
                  <text x={12} y={26} fontSize={10} fill={n.note === 'Needs you' ? 'var(--crit)' : 'currentColor'} opacity={n.note === 'Needs you' ? 1 : 0.6}>{n.note}</text>
                </g>
              ))}
            </svg>
          </div>
        )}
        <ul className="flex flex-wrap gap-x-4 text-xs text-muted-foreground" aria-label="Legend">
          {groups.length > 0 && <li className="flex items-center gap-1.5"><i className="block h-3 w-1 rounded-sm" style={{ background: fill.project }} /> Projects</li>}
          <li className="flex items-center gap-1.5"><i className="block h-3 w-1 rounded-sm" style={{ background: fill.repo }} /> Repositories</li>
          <li className="flex items-center gap-1.5"><i className="block h-3 w-1 rounded-sm" style={{ background: fill.bot }} /> Bots and workflows</li>
        </ul>
      </Card>
    </div>
  );
}
