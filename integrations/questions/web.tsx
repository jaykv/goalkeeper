/** The form an agent is waiting on, at the end of its chat. */
import { Button, field, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { MessageCircleQuestion } from 'lucide-react';
import { useState } from 'react';
import type { Answers, Field, Question } from './api.ts';

const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:border-foreground/40'}`;

function Ask({ field: f, value, set, press }: { field: Field; value: Answers[string] | undefined; set: (v: Answers[string]) => void; press?: (v: Answers[string]) => void }) {
  const [own, setOwn] = useState(false);
  if (f.kind === 'yes-no')
    return (
      <div className="flex gap-2" role="group" aria-label={f.label}>
        {[true, false].map(v => (
          <button key={String(v)} type="button" aria-pressed={value === v} className={chip(value === v)} onClick={() => (press ?? set)(v)}>
            {v ? 'Yes' : 'No'}
          </button>
        ))}
      </div>
    );
  if (f.kind === 'choices') {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap gap-2" role="group" aria-label={f.label}>
        {f.options!.map(o => (
          <button key={o} type="button" aria-pressed={chosen.includes(o)} className={chip(chosen.includes(o))} onClick={() => set(chosen.includes(o) ? chosen.filter(c => c !== o) : [...chosen, o])}>
            {o}
          </button>
        ))}
      </div>
    );
  }
  if (f.kind === 'choice')
    return (
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={f.label}>
        {f.options!.map(o => (
          <button key={o} type="button" aria-pressed={value === o && !own} className={chip(value === o && !own)} onClick={() => (setOwn(false), (press ?? set)(o))}>
            {o}
          </button>
        ))}
        {own ? (
          <input autoFocus className={`${field} max-w-xs`} aria-label={`${f.label}, in your own words`} placeholder="In your own words" onChange={e => set(e.target.value)} />
        ) : (
          <button type="button" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => (setOwn(true), set(''))}>
            Something else
          </button>
        )}
      </div>
    );
  return (
    <input
      className={field}
      aria-label={f.label}
      type={f.kind === 'number' ? 'number' : 'text'}
      step="any"
      value={value === undefined ? '' : String(value)}
      onChange={e => set(f.kind === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)}
    />
  );
}

function Form({ question }: { question: Question }) {
  const [answers, setAnswers] = useState<Answers>({});
  const send = useSend<{ answers?: Answers; skip?: boolean }>(body => [`/questions/${question.id}`, 'POST', body]);
  const { fields } = question;
  // One question answered by a press needs no second press to send it.
  const press = fields.length === 1 ? (v: Answers[string]) => send.mutate({ answers: { [fields[0]!.id]: v } }) : undefined;
  const ready = fields.every(f => (f.kind === 'choices' ? true : answers[f.id] !== undefined && answers[f.id] !== ''));
  return (
    <form
      className="space-y-3 rounded-xl border border-blue-500/40 bg-blue-500/5 p-3 text-sm"
      role="group"
      aria-label="The agent has a question"
      data-testid="question"
      onSubmit={e => {
        e.preventDefault();
        if (ready) send.mutate({ answers: { ...Object.fromEntries(fields.filter(f => f.kind === 'choices').map(f => [f.id, []])), ...answers } });
      }}
    >
      <p className="flex items-center gap-2 font-medium">
        <MessageCircleQuestion size={15} className="shrink-0 text-blue-700 dark:text-blue-400" aria-hidden /> {question.title}
      </p>
      {fields.map(f => (
        <div key={f.id} className="space-y-1.5">
          {f.label !== question.title && <p className="text-sm">{f.label}</p>}
          <Ask field={f} value={answers[f.id]} set={v => setAnswers(a => ({ ...a, [f.id]: v }))} press={press} />
        </div>
      ))}
      <Problem error={send.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={!ready || send.isPending}>
          Answer
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={send.isPending} onClick={() => send.mutate({ skip: true })}>
          You decide
        </Button>
        <span className="text-xs text-muted-foreground">The agent is waiting, and goes on from here.</span>
      </div>
    </form>
  );
}

function Questions({ sessionId }: { sessionId: string }) {
  const open = useApi<Question[]>(`/questions/sessions/${sessionId}`, { interval: 1000 });
  return open.data?.map(q => <Form key={q.id} question={q} />) ?? null;
}

export default defineWebIntegration({ chatBlocks: [{ id: 'questions', Component: Questions }] });
