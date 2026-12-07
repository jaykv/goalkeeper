/** How far a Bot has earned its schedule: read runs on the way to running alone, and its track record. */
import { Button, Card } from '@goalkeeper/sdk/ui';
import { useSend } from '@goalkeeper/sdk/web';
import type { BotView } from './Avatar.tsx';
import { TRIAL_RUNS } from './hints.ts';

/** Runs read since it was last asked, toward the next "run on its own?" question. */
const progress = (bot: BotView) => Math.min(TRIAL_RUNS, (bot.record?.looked ?? 0) - (bot.trial?.askedAt ?? 0));

export function trustLabel(bot: BotView): string | undefined {
  if (!bot.supervised || !bot.intervalMinutes) return;
  if (bot.trial?.decisionId) return 'asks to run alone';
  return `learning ${progress(bot)}/${TRIAL_RUNS}`;
}

function Dots({ done }: { done: number }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: TRIAL_RUNS }, (_, i) => (
        <span key={i} className={`size-2.5 rounded-full border-2 border-[#257de0] dark:border-[#338ced] ${i < done ? 'bg-[#257de0] dark:bg-[#338ced]' : ''}`} />
      ))}
    </span>
  );
}

export function TrustCard({ bot }: { bot: BotView }) {
  // Woken only by hand, every run is already one you chose: there is no schedule to earn.
  if (!bot.intervalMinutes) return null;
  const { looked = 0, approved = 0, turnedDown = 0 } = bot.record ?? {};
  const changes = approved + turnedDown;
  const done = progress(bot);
  const supervise = useSend<boolean>(on => [`/bots/${bot.id}/supervise`, 'POST', { on }]);
  return (
    <div data-testid="trust"><Card className="space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <p className="flex-1 font-medium">{bot.supervised ? 'Earning trust' : 'Runs on its own'}</p>
        {bot.supervised && <Dots done={bot.trial?.decisionId ? TRIAL_RUNS : done} />}
      </div>
      <p className="text-xs text-muted-foreground">
        {!bot.supervised
          ? 'It wakes on its schedule without waiting for you to read each report. Its changes still wait for your approval.'
          : bot.trial?.decisionId
            ? 'It has asked in Needs you whether it may run on its own.'
            : `Each run waits until you have read the last. ${done} of ${TRIAL_RUNS} read; then Needs you asks whether it may go on alone.`}
      </p>
      <p className="text-xs tabular-nums">
        {looked} {looked === 1 ? 'run' : 'runs'} read · {changes ? `${approved} of ${changes} changes approved` : 'no changes yet'}
      </p>
      {/* Your call either way, whenever you like: the trial only decides when it asks. */}
      <Button size="sm" variant="ghost" disabled={supervise.isPending} onClick={() => supervise.mutate(!bot.supervised)} data-testid="trust-toggle">
        {bot.supervised ? 'Let it run on its own now' : 'Check each run again'}
      </Button>
    </Card></div>
  );
}
