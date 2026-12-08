import { AskFirst, Button, Card, field, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { HarnessState } from './api.ts';
import type { SignInRun } from './sign-in.ts';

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

/** Starts the agent's own sign-in here and shows what it says: the page to open, and a box for a code if it asks. */
function SignInHere({ h, onDone }: { h: HarnessState; onDone: () => void }) {
  const run = useApi<{ run: SignInRun | null }>(`/harnesses/${h.id}/sign-in`, { interval: 1500 });
  const start = useSend<void, SignInRun>(() => [`/harnesses/${h.id}/sign-in`, 'POST']);
  const stop = useSend<void>(() => [`/harnesses/${h.id}/sign-in`, 'DELETE']);
  const type = useSend<string, SignInRun>(text => [`/harnesses/${h.id}/sign-in/type`, 'POST', { text }]);
  const [code, setCode] = useState('');
  const now = run.data?.run;
  // When its sign-in ends, read the agent again: it may now say who is signed in.
  const running = !!now?.running;
  const [was, setWas] = useState(running);
  useEffect(() => {
    if (was && !running) onDone();
    setWas(running);
  }, [running]);
  if (!now?.running) {
    return (
      <div className="space-y-1">
        <Button size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
          Sign in here
        </Button>
        {now && now.exitCode !== 0 && <p className="text-xs text-muted-foreground">The last try ended without signing in{now.output.trim() ? `: ${now.output.trim().split('\n').at(-1)}` : '.'}</p>}
        <Problem error={start.error} />
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-border p-2 text-sm" data-testid="sign-in-here">
      {now.url ? (
        <p>
          <a className="font-medium underline" href={now.url} target="_blank" rel="noreferrer">
            Open the {h.maker} sign-in page
          </a>
          <span className="text-muted-foreground">, finish there, and this card updates on its own.</span>
        </p>
      ) : (
        <p className="text-muted-foreground">Starting {h.label}’s sign-in…</p>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={e => {
          e.preventDefault();
          if (code.trim()) type.mutate(code, { onSuccess: () => setCode('') });
        }}
      >
        <input className={`${field} max-w-72`} value={code} onChange={e => setCode(e.target.value)} placeholder="If it asks for a code, paste it here" aria-label="Sign-in code" />
        <Button size="sm" type="submit" disabled={!code.trim() || type.isPending}>
          Send
        </Button>
        <Button size="sm" variant="ghost" onClick={() => stop.mutate()}>
          Cancel
        </Button>
      </form>
      {now.output.trim() && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">What it said</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted p-2">{now.output.trim()}</pre>
        </details>
      )}
      <Problem error={type.error} />
    </div>
  );
}

interface Tried {
  ok: boolean;
  reply: string;
  ms: number;
  costUsd?: number;
}

/** One short real turn on this agent, on the person's own plan: does it answer? */
function TestIt({ h }: { h: HarnessState }) {
  const [model, setModel] = useState('');
  const test = useSend<void, Tried>(() => [`/harnesses/${h.id}/test`, 'POST', { model }]);
  return (
    <div className="space-y-1 text-xs" data-testid="agent-test">
      <div className="flex flex-wrap items-center gap-2">
        {h.models.length > 1 && (
          <select className={`${field} max-w-56`} value={model} onChange={e => setModel(e.target.value)} aria-label={`Model to test ${h.label} on`}>
            {h.models.map(m => (
              <option key={m.id} value={m.id === 'default' ? '' : m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
        <Button size="sm" variant="ghost" disabled={test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? 'Asking…' : 'Test it'}
        </Button>
        {!test.data && !test.isPending && <span className="text-muted-foreground">Sends one short message, on your plan, and shows the answer.</span>}
      </div>
      {test.data && (
        <p className="flex items-baseline gap-2">
          <Dot tone={test.data.ok ? 'good' : 'warn'} />
          <span>
            {test.data.ok ? 'Answered' : 'Did not answer'} in {(test.data.ms / 1000).toFixed(1)}s{test.data.costUsd ? `, $${test.data.costUsd.toFixed(4)}` : ''}: <q>{test.data.reply}</q>
          </span>
        </p>
      )}
      <Problem error={test.error} />
    </div>
  );
}

function signInWords(h: HarnessState): { tone: 'good' | 'warn' | 'off'; text: string } {
  if (!h.installed) return { tone: 'off', text: 'Not installed on this machine' };
  if (h.signIn.signedIn === true) return { tone: 'good', text: h.signIn.as ? `Signed in: ${h.signIn.as}` : 'Signed in' };
  if (h.signIn.signedIn === false) return { tone: 'warn', text: 'Not signed in' };
  return { tone: 'good', text: 'Installed. It says whether it is signed in the first time it runs' };
}

function AgentCard({ h, onSignedIn }: { h: HarnessState; onSignedIn: () => void }) {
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
      {h.canSignIn && h.signIn.signedIn !== true && <SignInHere h={h} onDone={onSignedIn} />}
      {h.installed && h.signIn.signedIn !== true && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{h.canSignIn ? 'Or run this in a terminal on the machine goalkeeper runs on:' : 'To sign in, run this in a terminal on the machine goalkeeper runs on:'}</span>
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
      {h.on && h.installed && <TestIt h={h} />}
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
        <AgentCard key={h.id} h={h} onSignedIn={() => check.mutate(undefined)} />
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
