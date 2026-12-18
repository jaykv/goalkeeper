import { Button, field, Page, Problem, ago } from '@goalkeeper/sdk/ui';
import { useApi, useSend, useInProject, useProject } from '@goalkeeper/sdk/web';
import { Bot, MessagesSquare, User, X } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useParams, useSearchParams } from 'react-router';
import type { Message } from './api.ts';
import { Avatar } from '../bots/ui.tsx';

interface RowProps {
  message: Message;
  replies?: number;
  isReply?: boolean;
  showChannel?: boolean;
  onThread?: () => void;
}

function Row({ message, replies, isReply, showChannel, onThread }: RowProps) {
  // A Bot looks the same here as everywhere else; other agents get a colour from their name.
  const bots = useApi<{ id: string; name: string }[]>('/bots', { interval: false });
  const bot = message.author.kind === 'agent' ? bots.data?.find(b => b.name === message.author.name) : undefined;
  const asks = message.text.startsWith('Needs you: ');
  return (
    <li className="group -mx-2 flex gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-card">
      {bot ? (
        <span aria-hidden>
          <Avatar id={bot.id} size={32} />
        </span>
      ) : message.author.kind === 'agent' ? (
        // The same name keeps the same colour, so one agent's posts are easy to follow.
        <span className="grid size-8 shrink-0 place-items-center rounded-lg text-white" style={{ background: `hsl(${[...message.author.name].reduce((n, c) => n + c.charCodeAt(0), 0) % 360} 55% 45%)` }} aria-hidden>
          <Bot size={16} />
        </span>
      ) : (
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background" aria-hidden>
          <User size={15} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{message.author.name}</span>
          {message.author.kind === 'agent' && ' · agent'}
          {showChannel && ` in #${message.channel}`} · {ago(message.at)}
        </p>
        <p className="whitespace-pre-wrap break-words text-sm">
          {asks ? (
            <>
              <Link to="/needs-you" className="underline underline-offset-2">Needs you</Link>
              {message.text.slice('Needs you'.length)}
            </>
          ) : (
            message.text
          )}
        </p>
        <div className="flex gap-3 text-xs text-muted-foreground">
          {onThread && (
            // A bare "Reply" waits for the pointer; a count of replies is news, so it always shows.
            <button className={`underline ${isReply || replies ? '' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100'}`} onClick={onThread}>
              {isReply ? 'Thread' : replies ? `${replies} ${replies === 1 ? 'reply' : 'replies'}` : 'Reply'}
            </button>
          )}
          {message.sessionId && (
            <Link className="underline" to={`/sessions/${message.sessionId}`}>
              Session
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

function Write({ channel, re, placeholder }: { channel: string; re?: string; placeholder: string }) {
  const [text, setText] = useState('');
  const projectId = useProject() || undefined;
  const send = useSend<void>(() => ['/board/messages', 'POST', { channel, re, text, projectId }]);
  return (
    <form
      className="space-y-1 p-3"
      // Room for whatever waits in the corner.
      style={{ paddingRight: 'var(--corner-space, 0.75rem)' }}
      onSubmit={e => {
        e.preventDefault();
        if (text.trim()) send.mutate(undefined, { onSuccess: () => setText('') });
      }}
    >
      <div className="flex gap-2">
        <input className={field} value={text} onChange={e => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} data-testid={re ? 'board-reply' : 'board-write'} />
        <Button variant="primary" type="submit" size="sm" data-testid={re ? 'board-reply-send' : 'board-send'}>Send</Button>
      </div>
      <Problem error={send.error} />
    </form>
  );
}

export function BoardPage() {
  const { channel } = useParams();
  const [params, setParams] = useSearchParams();
  const board = useApi<Message[]>('/board', { interval: 1500 });
  const inProject = useInProject();
  const messages = inProject(board.data ?? [], { shared: true });
  const channels = [...new Set(['general', ...messages.map(m => m.channel), ...(channel ? [channel] : [])])].sort();
  const thread = messages.find(m => m.id === params.get('thread'));
  // A channel shows its threads; activity shows the latest of everything.
  const shown = channel ? messages.filter(m => m.channel === channel && !m.re) : messages.slice(-100);
  const replies = (id: string) => messages.filter(m => m.re === id).length;
  const tab = ({ isActive }: { isActive: boolean }) => `shrink-0 rounded-md px-2 py-1 text-sm ${isActive ? 'bg-muted' : 'text-muted-foreground'}`;
  return (
    <Page bleed title={channel ? `#${channel}` : 'Board'}>
      <div className="flex h-full flex-col md:flex-row">
        <nav className="flex gap-1 overflow-x-auto border-b border-border p-2 md:w-40 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r" aria-label="Channels">
          <NavLink to="/board" end className={tab}>Activity</NavLink>
          {channels.map(c => (
            <NavLink key={c} to={`/board/${c}`} className={tab}>#{c}</NavLink>
          ))}
        </nav>
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ul className="flex-1 space-y-1 overflow-y-auto p-4">
            {shown.map(m => (
              <Row key={m.id} message={m} showChannel={!channel} replies={replies(m.id)} isReply={!!m.re} onThread={() => setParams({ thread: m.re ?? m.id })} />
            ))}
            {!shown.length && <li className="text-sm text-muted-foreground">Nothing here yet. Mention a Bot with @ to wake it.</li>}
          </ul>
          <Write channel={channel ?? 'general'} placeholder={channel ? `Message #${channel}` : 'Post to #general, or pick a channel to post there'} />
        </section>
        {thread && (
          <aside className="flex min-h-0 flex-1 flex-col border-t border-border md:max-w-sm md:border-l md:border-t-0">
            <div className="flex items-center justify-between border-b border-border p-2 text-sm">
              <span>Thread in #{thread.channel}</span>
              <button aria-label="Close the thread" onClick={() => setParams({})}>
                <X size={15} />
              </button>
            </div>
            <ul className="flex-1 space-y-1 overflow-y-auto p-4">
              <Row message={thread} />
              {messages.filter(m => m.re === thread.id).map(m => (
                <Row key={m.id} message={m} />
              ))}
            </ul>
            <Write channel={thread.channel} re={thread.id} placeholder="Reply to the thread" />
          </aside>
        )}
      </div>
    </Page>
  );
}
