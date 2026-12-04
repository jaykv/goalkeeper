import type { Session } from '@goalkeeper/sdk';
import { field, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { SessionDetail } from '../sessions/Chat.tsx';

interface Result {
  command: string;
  output: string;
  exitCode: number;
}

function Shell({ session }: { session: Session }) {
  const detail = useApi<SessionDetail>(`/sessions/${session.id}`);
  const [command, setCommand] = useState('');
  const [mine, setMine] = useState<Result[]>([]);
  const run = useSend<string, Result>(c => [`/sessions/${session.id}/shell`, 'POST', { command: c }]);
  const agent = (detail.data?.events ?? []).flatMap(e => (e.type === 'step' && /^(Ran|execute_command)$/.test(e.verb) ? [e] : []));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <pre className="min-h-0 flex-1 overflow-auto rounded-lg bg-card p-3 text-xs">
        {agent.map((s, i) => (
          <div key={`a${i}`}>
            <b>$ {s.target}</b>
            {'\n'}
            {s.output}
          </div>
        ))}
        {mine.map((r, i) => (
          <div key={`m${i}`}>
            <b>
              you$ {r.command}
              {r.exitCode ? ` (exit ${r.exitCode})` : ''}
            </b>
            {'\n'}
            {r.output}
          </div>
        ))}
      </pre>
      <input
        className={`${field} font-mono`}
        aria-label="Run your own command in this working copy"
        placeholder="Run your own command in this working copy (not sandboxed)"
        value={command}
        onChange={e => setCommand(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && command.trim()) {
            run.mutate(command, { onSuccess: result => setMine(m => [...m, result]) });
            setCommand('');
          }
        }}
      />
      <Problem error={run.error} />
    </div>
  );
}

export default defineWebIntegration({ sessionTabs: [{ id: 'shell', label: 'Shell', order: 2, Component: Shell }] });
