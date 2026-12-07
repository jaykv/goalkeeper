/** A Bot's own pages: listed on its page, and each drawn live from what it last drew. */
import type { Spec } from '@json-render/core';
import { Button, Card, Empty, Page, Problem, AskFirst } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { LayoutTemplate } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { Drawn } from '../generative-ui/web.tsx';
import { Avatar, type BotView } from './Avatar.tsx';

interface PageInfo {
  id: string;
  botId: string;
  name: string;
  title: string;
  spec: Spec;
  at: number;
}

const ASK_FOR_PAGE =
  'Draw yourself a page with bot_page: a form for the feedback you need to tell whether your work is helping (log what a person can tell you that the code cannot), a table of what has been logged, and a button I can press to have you look now.';

/** The Bot page's list of its pages, with a way to ask for one. */
export function PagesCard({ bot }: { bot: BotView }) {
  const pages = useApi<PageInfo[]>(`/bots/${bot.id}/pages`, { interval: 5000 });
  const ask = useSend<void>(() => [`/bots/${bot.id}/wake`, 'POST', { note: ASK_FOR_PAGE }]);
  return (
    <div data-testid="bot-pages"><Card className="space-y-1.5 text-sm">
      <p className="font-medium">Its pages</p>
      {pages.data?.map(p => (
        <Link key={p.id} to={`/bots/${bot.id}/pages/${p.name}`} className="flex items-center gap-2 hover:underline">
          <LayoutTemplate size={14} className="shrink-0 text-muted-foreground" /> {p.title}
        </Link>
      ))}
      {!pages.data?.length && (
        <p className="text-xs text-muted-foreground">
          Forms and buttons it draws for you: hand it feedback it can't read from the code, or ask it something with one press. What you log, it reads every time it wakes.
        </p>
      )}
      <Button size="sm" variant="ghost" disabled={bot.status === 'Working' || ask.isPending} onClick={() => ask.mutate(undefined)}>
        {pages.data?.length ? 'Ask it for another page' : 'Ask it to make one'}
      </Button>
      <Problem error={ask.error} />
    </Card></div>
  );
}

export function BotPageView() {
  const { id = '', page = '' } = useParams();
  const navigate = useNavigate();
  const bots = useApi<BotView[]>('/bots');
  // Polled, so a page the Bot is still drawing fills in as it goes.
  const drawn = useApi<PageInfo>(`/bots/${id}/pages/${page}`, { interval: 1500 });
  const remove = useSend<void>(() => [`/bots/${id}/pages/${page}`, 'DELETE']);
  const bot = bots.data?.find(b => b.id === id);
  return (
    <Page
      title={
        <>
          {bot && <Avatar id={bot.id} size={22} />} {drawn.data?.title ?? 'Page'}
        </>
      }
      actions={
        <>
          {bot && (
            <Button size="sm" variant="ghost" render={<Link to={`/bots/${bot.id}`} />}>
              {bot.name}
            </Button>
          )}
          <AskFirst size="sm" variant="ghost" ask={'Delete this page? What was logged stays.'} yes="Delete" onYes={() => remove.mutate(undefined, { onSuccess: () => navigate(`/bots/${id}`) })}>
            Delete
          </AskFirst>
        </>
      }
    >
      <div className="mx-auto max-w-3xl space-y-3 p-1">
        <Problem error={drawn.error} />
        {drawn.data ? (
          <>
            <Drawn spec={drawn.data.spec} botId={id} />
            <p className="text-xs text-muted-foreground">Drawn by {bot?.name ?? 'its Bot'}. Ask it in its chat to change anything here.</p>
          </>
        ) : (
          !drawn.error && <Empty>Loading…</Empty>
        )}
      </div>
    </Page>
  );
}
