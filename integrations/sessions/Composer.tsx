import { Problem } from '@goalkeeper/sdk/ui';
import { useSlots } from '@goalkeeper/sdk/web';
import { ArrowUp, Square } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  placeholder: string;
  busy?: boolean;
  error?: Error | null;
  onSend: (text: string, mode: string, done: () => void) => void;
  onStop?: () => void;
  /** Extra pickers, shown beside the mode. */
  children?: ReactNode;
  pickMode?: boolean;
  /** Starting points under an empty box: tapping one fills it in, for you to change and send. */
  suggestions?: string[];
}

export function Composer({ placeholder, busy, error, onSend, onStop, children, pickMode, suggestions }: Props) {
  const { composerModes, composerActions } = useSlots();
  const [text, setText] = useState('');
  const [mode, setMode] = useState('normal');
  const box = useRef<HTMLTextAreaElement>(null);
  // Grows with what you write, up to about ten lines, then scrolls.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);
  const send = () => {
    if (text.trim() && !busy) onSend(text.trim(), mode, () => setText(''));
  };
  return (
    <div className="w-full space-y-1">
      <div className="rounded-2xl border border-border bg-card p-3 transition-colors focus-within:border-foreground/30">
        <textarea
          ref={box}
          className="w-full resize-none bg-transparent text-sm outline-none"
          rows={2}
          aria-label={placeholder}
          data-testid="composer"
          placeholder={placeholder}
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
          <div className="flex items-center gap-2">
            {composerActions.map(({ id, Component }) => (
              <Component key={id} insert={spoken => setText(current => `${current}${current && ' '}${spoken}`)} />
            ))}
            {pickMode && (
              <select
                className="bg-transparent outline-none"
                value={mode}
                onChange={e => setMode(e.target.value)}
                aria-label="Mode"
                title={composerModes.find(m => m.id === mode)?.hint ?? 'Does the work: changes code on its own branch, and asks before merging.'}
              >
                <option value="normal" title="Does the work: changes code on its own branch, and asks before merging.">Make changes</option>
                {composerModes.map(m => (
                  <option key={m.id} value={m.id} title={m.hint}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}
            {busy && onStop ? (
              <button className="grid size-7 place-items-center rounded-full bg-foreground text-background" onClick={onStop} aria-label="Stop">
                <Square size={12} />
              </button>
            ) : (
              <button
                className="grid size-7 place-items-center rounded-full bg-foreground text-background disabled:opacity-30"
                disabled={!text.trim() || busy}
                onClick={send}
                aria-label="Send"
                data-testid="send"
              >
                <ArrowUp size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
      <Problem error={error} />
      {suggestions && !text && (
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          {suggestions.map(idea => (
            <button
              key={idea}
              className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
              onClick={() => (setText(idea), box.current?.focus())}
            >
              {idea}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
