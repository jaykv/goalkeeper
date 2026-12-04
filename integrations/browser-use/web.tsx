import type { Session } from '@goalkeeper/sdk';
import { Empty } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, fileUrl, useApi } from '@goalkeeper/sdk/web';
import { useEffect, useState } from 'react';

interface Recording {
  name: string;
  type: string;
  size: number;
}

function Media({ sessionId, recording }: { sessionId: string; recording: Recording }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    let gone = false;
    void fileUrl(`/sessions/${sessionId}/recording?name=${encodeURIComponent(recording.name)}`).then(u => {
      made = u;
      if (gone) URL.revokeObjectURL(u);
      else setUrl(u);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sessionId, recording.name, recording.size]);
  return (
    <figure className="space-y-1">
      {url && (recording.type.startsWith('video') ? <video src={url} controls className="w-full rounded-lg" /> : <img src={url} alt={recording.name} className="w-full rounded-lg border border-border" />)}
      <figcaption className="text-xs text-muted-foreground">{recording.name}</figcaption>
    </figure>
  );
}

function Recordings({ session }: { session: Session }) {
  const list = useApi<Recording[]>(`/sessions/${session.id}/recordings`, { interval: 4000 });
  if (!list.data?.length) return <Empty>Nothing recorded. Screenshots and video appear when the agent uses its browser.</Empty>;
  // A video is only complete once the browser closes.
  const shown = list.data.filter(r => r.size > 0 && !(r.type.startsWith('video') && session.status === 'working'));
  return (
    <div className="space-y-3">
      {shown.map(r => (
        <Media key={r.name} sessionId={session.id} recording={r} />
      ))}
    </div>
  );
}

export default defineWebIntegration({ sessionTabs: [{ id: 'recordings', label: 'Recordings', order: 5, Component: Recordings }] });
