import { AskFirst, Button, Card, field, Problem, Toggle } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { RemoteAgent } from './api.ts';

type Shown = Omit<RemoteAgent, 'token'> & { hasToken: boolean };

function Agent({ agent }: { agent: Shown }) {
  const save = useSend<Partial<RemoteAgent>>(b => [`/ag-ui-agents/${agent.id}`, 'POST', b]);
  const remove = useSend<void>(() => [`/ag-ui-agents/${agent.id}`, 'DELETE']);
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{agent.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {agent.url}
            {agent.hasToken && ' · token set'}
          </p>
        </div>
        <AskFirst size="sm" variant="ghost" ask={`Remove ${agent.name}? Its sessions stay, but need another agent to go on.`} yes="Remove" onYes={() => remove.mutate()}>
          Remove
        </AskFirst>
      </div>
      <Toggle checked={agent.files} onChange={files => save.mutate({ files })}>
        May use the session’s files and commands
      </Toggle>
      <Problem error={save.error} />
    </Card>
  );
}

export function RemoteAgents() {
  const agents = useApi<Shown[]>('/ag-ui-agents').data;
  const add = useSend<Partial<RemoteAgent>>(b => ['/ag-ui-agents', 'POST', b]);
  const [form, setForm] = useState({ name: '', url: '', token: '', files: true });
  const set = (change: Partial<typeof form>) => setForm(f => ({ ...f, ...change }));
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Any agent that speaks AG-UI can run a session: one built with LangGraph, CrewAI, Mastra or Pydantic AI, or your own. Pick it where you pick the model. What you write, and the files it reads, go to its address.
      </p>
      {agents?.map(a => <Agent key={a.id} agent={a} />)}
      <form
        className="space-y-3 rounded-xl border border-border p-3"
        onSubmit={async e => {
          e.preventDefault();
          await add.mutateAsync(form);
          setForm({ name: '', url: '', token: '', files: true });
        }}
      >
        <p className="text-sm font-medium">Add an agent</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input className={field} aria-label="Name" placeholder="Name" value={form.name} onChange={e => set({ name: e.target.value })} />
          <input className={field} aria-label="Address" type="url" placeholder="https://agents.example.com/run" value={form.url} onChange={e => set({ url: e.target.value })} />
        </div>
        <input className={field} aria-label="Token" type="password" autoComplete="off" placeholder="Token, if it needs one" value={form.token} onChange={e => set({ token: e.target.value })} />
        <div>
          <Toggle checked={form.files} onChange={files => set({ files })}>
            May use the session’s files and commands, in the session’s own copy and sandbox
          </Toggle>
        </div>
        <Problem error={add.error} />
        <Button size="sm" type="submit" disabled={!form.name.trim() || !form.url.trim() || add.isPending}>
          Add agent
        </Button>
      </form>
    </div>
  );
}
