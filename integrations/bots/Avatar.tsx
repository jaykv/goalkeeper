import type { Bot } from '@goalkeeper/sdk';
import { Bot as BotIcon } from 'lucide-react';

export type BotView = Bot & { status: string; needsYou: number };

/** A stable colour per Bot, so each is recognisable at a glance. */
export function Avatar({ id, size = 28 }: { id: string; size?: number }) {
  const hue = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  return (
    <span className="grid shrink-0 place-items-center rounded-lg text-white" style={{ width: size, height: size, background: `hsl(${hue} 65% 48%)` }}>
      <BotIcon size={size * 0.6} />
    </span>
  );
}
