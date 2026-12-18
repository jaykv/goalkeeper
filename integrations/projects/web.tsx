import type { Project } from '@goalkeeper/sdk';
import { Button, Card, Empty, field, Labeled, Page, Problem, AskFirst } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, setProject, useApi, useProject, useSend } from '@goalkeeper/sdk/web';
import { Check, FolderKanban, Plus, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Repo } from '../repos/api.ts';

function Switcher() {
  const projects = useApi<Project[]>('/projects');
  const current = useProject();
  // A project that has gone must not leave every list empty.
  useEffect(() => {
    if (current && projects.data && !projects.data.some(p => p.id === current)) setProject('');
  }, [current, projects.data]);
  // With no projects there is nothing to switch between; the Projects page stays on the rail.
  if (projects.data?.length === 0 && !current) return null;
  return (
    <div className="mb-2 flex items-center gap-1">
      <select className={field} value={current} onChange={e => setProject(e.target.value)} aria-label="Project" data-testid="project-switcher">
        <option value="">All projects</option>
        {projects.data?.map(p => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <Link
        to="/projects"
        className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
        aria-label="Edit projects"
        title="Edit projects"
      >
        <Settings2 size={15} />
      </Link>
    </div>
  );
}

function ProjectForm({ project, repos, done }: { project?: Project; repos: Repo[]; done?: () => void }) {
  const [name, setName] = useState(project?.name ?? '');
  const [goal, setGoal] = useState(project?.goal ?? '');
  const [repoIds, setRepoIds] = useState(project?.repoIds ?? []);
  const save = useSend<void, Project>(() => [project ? `/projects/${project.id}` : '/projects', 'POST', { name, goal, repoIds }]);
  const remove = useSend<void>(() => [`/projects/${project!.id}`, 'DELETE']);
  const submit = () =>
    save.mutate(undefined, {
      onSuccess: saved => {
        if (!project) (setName(''), setGoal(''), setRepoIds([]), setProject(saved.id));
        done?.();
      },
    });
  return (
    <Card className="space-y-2">
      {!project && <p className="text-sm font-medium">New project</p>}
      <Labeled label="Name">
        <input className={field} placeholder="Checkout" value={name} onChange={e => setName(e.target.value)} data-testid={project ? undefined : 'project-name'} />
      </Labeled>
      <Labeled label="Goal">
        <textarea className={field} rows={2} placeholder="People can pay without errors, on web and mobile" value={goal} onChange={e => setGoal(e.target.value)} data-testid={project ? undefined : 'project-goal'} />
      </Labeled>
      <fieldset className="space-y-1.5 text-sm">
        <legend className="text-xs text-muted-foreground">Repositories</legend>
        {repos.length === 0 && (
          <p className="text-xs text-muted-foreground">
            None yet. <Link to="/settings/repos" className="underline underline-offset-2 hover:text-foreground">Add a repository</Link>, then pick it here.
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {repos.map((r, i) => {
            const on = repoIds.includes(r.id);
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={on}
                data-testid={project ? undefined : `project-repo-${i}`}
                onClick={() => setRepoIds(on ? repoIds.filter(id => id !== r.id) : [...repoIds, r.id])}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors ${on ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'}`}
              >
                {on ? <Check size={13} /> : <Plus size={13} />}
                {r.name}
              </button>
            );
          })}
        </div>
      </fieldset>
      <Problem error={save.error ?? remove.error} />
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={save.isPending || !name.trim()} onClick={submit} data-testid={project ? undefined : 'project-create'}>
          {project ? 'Save' : 'Create project'}
        </Button>
        {project && (
          <AskFirst size="sm" variant="ghost" ask={`Delete ${project.name}? Its repositories and sessions stay.`} yes="Delete" onYes={() => remove.mutate()}>
            Delete
          </AskFirst>
        )}
      </div>
    </Card>
  );
}

function Projects() {
  const projects = useApi<Project[]>('/projects');
  const repos = useApi<Repo[]>('/repos');
  return (
    <Page width="xl" title="Projects">
      <div className="mx-auto max-w-xl space-y-3">
        <p className="text-sm text-muted-foreground">A goal, the repositories it spans, and the Bots on it. Anything outside a project applies to all of them.</p>
        {projects.data?.length === 0 && <Empty>No projects yet, and you may not need one. Make one when some repositories share a goal and you want their Bots, knowledge and secrets kept to them.</Empty>}
        {repos.data && projects.data?.map(p => <ProjectForm key={p.id} project={p} repos={repos.data!} />)}
        {repos.data && <ProjectForm repos={repos.data} />}
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'projects', label: 'Projects', icon: FolderKanban, to: '/projects', order: 3 }],
  routes: [{ path: '/projects', element: <Projects /> }],
  panel: [{ id: 'projects', order: 0, Component: Switcher }],
});
