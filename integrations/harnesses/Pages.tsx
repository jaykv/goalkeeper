import { AskFirst, Button, Card, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import { Link } from 'react-router';
import type { HarnessState } from './api.ts';

function Dot({ tone }: { tone: 'good' | 'warn' | 'off' }) {
  const color = tone === 'good' ? 'bg-emerald-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-muted-foreground/40';
  return <i className={`size-2 shrink-0 self-center rounded-full ${color}`} aria-hidden />;
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const command = text.split(/\s{2,}/)[0]!;
  return (
    <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(command).then(() => setDone(true))}>
      {done ? 'Copied' : 'Copy'}
    </Button>
  );
}

function signInWords(h: HarnessState): { tone: 'good' | 'warn' | 'off'; text: string } {
  if (!h.installed) return { tone: 'off', text: 'Not installed on this machine' };
  if (h.signIn.signedIn === true) return { tone: 'good', text: h.signIn.as ? `Signed in: ${h.signIn.as}` : 'Signed in' };
  if (h.signIn.signedIn === false) return { tone: 'warn', text: 'Not signed in' };
  return { tone: 'good', text: 'Installed. It says whether it is signed in the first time it runs' };
}

function AgentCard({ h }: { h: HarnessState }) {
  const toggle = useSend<boolean, HarnessState>(on => [`/harnesses/${h.id}`, 'POST', { on }]);
  const sign = signInWords(h);
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{h.label}</p>
        <span className="text-xs text-muted-foreground">
          {h.maker}
          {h.version && ` · ${h.version}`}
        </span>
        <span className="flex-1" />
        {h.native ? (
          <span className="text-xs text-muted-foreground">{h.on ? 'On' : 'Off in Integrations'}</span>
        ) : h.on ? (
          <Button size="sm" variant="ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(false)}>
            Turn off
          </Button>
        ) : (
          h.installed && (
            <AskFirst
              size="sm"
              ask={`Turn on ${h.label}?`}
              detail={`Nothing goes to ${h.maker} until a session, Bot or job uses ${h.label}. Second opinions go to a different agent from the one that wrote the change, so they may start using it: pick otherwise in Who does what.`}
              yes="Turn on"
              onYes={() => toggle.mutate(true)}
            >
              Turn on
            </AskFirst>
          )
        )}
      </div>
      <p className="flex items-baseline gap-2 text-sm">
        <Dot tone={sign.tone} />
        <span>{sign.text}</span>
      </p>
      {h.installed && h.signIn.signedIn !== true && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>To sign in, run this in a terminal on the machine goalkeeper runs on:</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">{h.signInCommand}</code>
          <Copy text={h.signInCommand} />
        </div>
      )}
      {!h.installed && (
        <p className="text-xs text-muted-foreground">
          <a className="underline" href={h.install} target="_blank" rel="noreferrer">
            How to install {h.label}
          </a>
          , then press Check again.
        </p>
      )}
      {h.installed && (
        <p className="text-xs text-muted-foreground">
          {h.sandboxed ? 'Kept away from goalkeeper’s records and keys.' : 'Not sandboxed on this machine: it can read what your user account can read.'}
          {h.models.length > 0 && ` Models: ${h.models.map(m => m.label).join(', ')}.`}
          {h.note && ` ${h.note}`}
        </p>
      )}
      <Problem error={toggle.error} />
    </Card>
  );
}

export function YourAgents() {
  const agents = useApi<HarnessState[]>('/harnesses', { interval: false });
  const check = useSend<void>(() => ['/harnesses/check', 'POST']);
  const list = agents.data ?? [];
  const installed = list.filter(h => h.installed);
  const missing = list.filter(h => !h.installed);
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <p className="flex-1 text-sm text-muted-foreground">
          The coding agents on this machine. Each one runs with your own sign-in and plan; goalkeeper never sees or keeps it. Turn one on to choose it in{' '}
          <Link className="underline" to="/settings/who-does-what">
            Who does what
          </Link>
          , on a Bot, or when you start a session.
        </p>
        <Button size="sm" variant="ghost" disabled={check.isPending} onClick={() => check.mutate(undefined)}>
          {check.isPending ? 'Checking…' : 'Check again'}
        </Button>
      </div>
      {!agents.data && !agents.error && <p className="text-sm text-muted-foreground">Looking for agents…</p>}
      <Problem error={agents.error ?? check.error} />
      {installed.map(h => (
        <AgentCard key={h.id} h={h} />
      ))}
      {agents.data && !installed.length && <p className="text-sm">No coding agent is installed on this machine yet.</p>}
      {missing.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Not installed here: {missing.map(h => h.label).join(', ')}</summary>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-card">
            {missing.map(h => (
              <li key={h.id} className="flex items-baseline gap-3 px-3 py-2">
                <span className="font-medium">{h.label}</span>
                <span className="flex-1 text-xs text-muted-foreground">{h.maker}</span>
                <a className="text-xs underline" href={h.install} target="_blank" rel="noreferrer">
                  How to install
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">Install one, then press Check again.</p>
        </details>
      )}
    </div>
  );
}
