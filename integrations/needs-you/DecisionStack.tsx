/** One decision at a time, ready to make. */
import type { Decision } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { useSend } from '@goalkeeper/sdk/web';
import { MarkdownRenderer } from '@mastra/playground-ui/components/MarkdownRenderer';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

export function DecisionCard({ decision }: { decision: Decision }) {
  const preferred = decision.options?.find(o => o.recommended)?.id ?? decision.options?.[0]?.id ?? '';
  const [choice, setChoice] = useState(preferred);
  const [other, setOther] = useState('');
  const resolve = useSend<string>(resolution => [`/decisions/${decision.id}`, 'POST', { resolution }]);
  const answer = choice === '' ? other.trim() : choice;
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-base font-medium">{decision.title}</h3>
        <p className="text-xs text-muted-foreground">{ago(decision.createdAt)}</p>
      </div>
      <div className="max-h-52 overflow-auto text-sm">
        <MarkdownRenderer>{decision.detail}</MarkdownRenderer>
      </div>
      {decision.evidence.length > 0 && (
        <dl className="space-y-1 rounded-lg border border-border p-2 text-xs">
          {decision.evidence.map((e, i) => (
            <div key={i} className="flex gap-2">
              <dt className="w-20 shrink-0 text-muted-foreground">{e.label}</dt>
              <dd className="min-w-0 break-words">{e.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {decision.sessionId && (
        <Link className="text-xs underline underline-offset-2 hover:text-foreground" to={`/sessions/${decision.sessionId}`}>
          Open the session
        </Link>
      )}
      {decision.kind === 'choose' && (
        <fieldset className="space-y-1 text-sm">
          {decision.options?.map(option => (
            <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 transition-colors ${choice === option.id ? 'border-foreground/40 bg-muted' : 'border-border hover:bg-muted/50'}`}>
              <input type="radio" name={decision.id} checked={choice === option.id} onChange={() => setChoice(option.id)} />
              {option.label}
              {option.recommended && <span className="ml-auto shrink-0 text-xs text-muted-foreground">Recommended</span>}
            </label>
          ))}
          <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
            <input type="radio" name={decision.id} checked={choice === ''} onChange={() => setChoice('')} />
            <input className={field} placeholder="Other" aria-label="Other answer" value={other} onFocus={() => setChoice('')} onChange={e => setOther(e.target.value)} />
          </label>
        </fieldset>
      )}
      <Problem error={resolve.error} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => resolve.mutate('dismiss')}>
          Dismiss
        </Button>
        {decision.kind === 'approve' && (
          <Button size="sm" variant="primary" disabled={resolve.isPending} onClick={() => resolve.mutate('approve')}>
            {decision.action?.type === 'merge' ? 'Approve and merge' : decision.action?.type === 'push' ? 'Approve and push branch' : 'Approve'}
          </Button>
        )}
        {decision.kind === 'choose' && (
          <Button size="sm" variant="primary" disabled={!answer} onClick={() => resolve.mutate(answer)}>
            Confirm
          </Button>
        )}
        {decision.kind === 'read' && (
          <Button size="sm" variant="primary" onClick={() => resolve.mutate('ack')}>
            Got it
          </Button>
        )}
      </div>
    </div>
  );
}

export function DecisionStack({ decisions }: { decisions: Decision[] }) {
  const [index, setIndex] = useState(0);
  // Reports wait behind anything that blocks work.
  const open = decisions.filter(d => d.status === 'open').sort((a, b) => Number(a.kind === 'read') - Number(b.kind === 'read'));
  if (!open.length) return <Empty>Nothing needs you.</Empty>;
  const at = Math.min(index, open.length - 1);
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span>
          <b>Needs you</b> <span className="text-muted-foreground">{at + 1}/{open.length}</span>
        </span>
        <span className="flex gap-1">
          <button aria-label="Previous" disabled={at === 0} className="disabled:opacity-30" onClick={() => setIndex(at - 1)}>
            <ChevronUp size={16} />
          </button>
          <button aria-label="Next" disabled={at === open.length - 1} className="disabled:opacity-30" onClick={() => setIndex(at + 1)}>
            <ChevronDown size={16} />
          </button>
        </span>
      </div>
      <DecisionCard key={open[at]!.id} decision={open[at]!} />
    </Card>
  );
}
