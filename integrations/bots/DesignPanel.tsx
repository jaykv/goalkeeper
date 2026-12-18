/** "Design it with me": the designer interviews you and fills in the brief below as it learns. */
import { Button, Card, field, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { BriefDraft, Designing } from './design.ts';

type Shown = Designing & { status: 'thinking' | 'ready' | 'failed' | 'gone'; reply?: string; activity?: string; earlier?: { you?: string; it: string }[] };

export function DesignPanel({ repoId, runner, onDraft }: { repoId?: string; runner?: string; onDraft: (draft: BriefDraft) => void }) {
  const [params, setParams] = useSearchParams();
  const [id, setId] = useState(params.get('design') ?? undefined);
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [seen, setSeen] = useState(0);
  const design = useApi<Shown>(`/bots/designs/${id}`, { enabled: !!id, interval: 1000 });
  const start = useSend<string, Shown>(t => ['/bots/design', 'POST', { text: t, repoId: repoId || undefined, runner: runner || undefined }]);
  const reply = useSend<string, Shown>(t => [`/bots/designs/${id}/messages`, 'POST', { text: t }]);
  const d = design.data;
  useEffect(() => {
    if (d?.draft && (d.versions ?? 0) > seen) {
      setSeen(d.versions ?? 0);
      onDraft(d.draft);
    }
  }, [d, seen, onDraft]);
  const begin = () =>
    start.mutate(text, {
      onSuccess: made => {
        setId(made.id);
        setSeen(0);
        // The address keeps the conversation, so a reload carries on.
        setParams(p => (p.set('design', made.id), p), { replace: true });
      },
    });
  const send = () => answer.trim() && reply.mutate(answer, { onSuccess: () => setAnswer('') });
  const thinking = start.isPending || reply.isPending || d?.status === 'thinking';
  return (
    <Card className="space-y-2 p-3" data-testid="bot-designer">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Sparkles size={14} className="text-muted-foreground" /> Design it with me
      </p>
      {!id ? (
        <>
          <p className="text-xs text-muted-foreground">
            Say what you want off your plate. It asks you one question at a time, helps you word the goal, and fills in the brief below. Nothing is created until you press Create.
          </p>
          <textarea
            className={field}
            rows={2}
            autoFocus
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              // Enter starts, as in every other box you talk to an agent in; Shift+Enter adds a line.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim() && !thinking && repoId) (e.preventDefault(), begin());
            }}
            placeholder="I spend every Monday chasing unpaid invoices"
          />
          <Button size="sm" variant="primary" disabled={!text.trim() || thinking || !repoId} onClick={begin}>
            {thinking ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Start the interview
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">“{d?.ask ?? text}”</p>
          {/* The interview so far: its earlier questions faded, your answers on the right, the one to answer now in full. */}
          {(d?.earlier ?? []).map((t, i, all) => (
            <div key={i} className="space-y-2">
              {t.you && <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-lg border border-border px-3 py-1.5 text-sm">{t.you}</p>}
              {t.it && i < all.length - 1 && <p className="whitespace-pre-wrap px-1 text-xs text-muted-foreground">{t.it}</p>}
            </div>
          ))}
          {thinking && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 size={12} className="animate-spin" /> {d?.activity || 'Thinking about it…'}
            </p>
          )}
          {!thinking && d?.status === 'ready' && d.reply && <p className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm">{d.reply}</p>}
          {!thinking && d?.note && <p className="text-xs text-muted-foreground">{d.note}</p>}
          {!thinking && d?.status === 'failed' && <p className="text-xs text-red-600">The designer stopped: {d.activity}</p>}
          {!thinking && d?.status === 'gone' && (
            <p className="text-xs text-muted-foreground">
              That conversation has gone.{' '}
              <button className="underline" onClick={() => (setId(undefined), setParams(p => (p.delete('design'), p), { replace: true }))}>
                Start again
              </button>
            </p>
          )}
          {(d?.status === 'ready' || d?.status === 'failed') && (
            <div className="flex gap-2">
              <input className={field} autoFocus placeholder="Your answer" aria-label="Your answer" value={answer} disabled={thinking} onChange={e => setAnswer(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
              <Button size="sm" disabled={!answer.trim() || thinking} onClick={send}>Answer</Button>
            </div>
          )}
          {!!d?.versions && <p className="text-xs text-muted-foreground">The brief below has its draft {d.versions}. Change anything before you create it.</p>}
        </>
      )}
      <Problem error={start.error ?? reply.error} />
    </Card>
  );
}
