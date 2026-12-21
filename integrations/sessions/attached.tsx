/** Files on a message: chosen, pasted or dropped before it is sent, and shown on it after. */
import type { MessageFile } from '@goalkeeper/sdk';
import { fileUrl } from '@goalkeeper/sdk/web';
import { FileText, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SentFile } from './api.ts';

const MAX_BYTES = 10_000_000;
const isPicture = (type: string) => /^image\/(png|jpeg|gif|webp)$/.test(type);
const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

const read = (blob: Blob, name: string, type: string) =>
  new Promise<SentFile>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done({ name, type, data: String(reader.result).split(',')[1] ?? '' });
    reader.onerror = () => fail(new Error(`${name} could not be read`));
    reader.readAsDataURL(blob);
  });

export async function readFiles(files: File[]): Promise<SentFile[]> {
  const big = files.find(f => f.size > MAX_BYTES);
  if (big) throw new Error(`${big.name} is over ${MAX_BYTES / 1_000_000} MB`);
  return Promise.all(files.map(f => read(f, f.name, f.type || 'application/octet-stream')));
}

const at = (sessionId: string, file: MessageFile) => `/sessions/${sessionId}/attached?path=${encodeURIComponent(file.path)}`;

/** The files of a message already sent, to send with another. */
export async function filesAgain(sessionId: string, files: MessageFile[] = []): Promise<SentFile[]> {
  return Promise.all(
    files.map(async f => {
      const url = await fileUrl(at(sessionId, f));
      const blob = await (await fetch(url)).blob();
      URL.revokeObjectURL(url);
      return read(blob, f.name, f.type);
    }),
  );
}

/** What goes with the message being written. */
export function Chosen({ files, drop }: { files: SentFile[]; drop: (index: number) => void }) {
  if (!files.length) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-2" aria-label="Attached">
      {files.map((f, i) => (
        <li key={i} className="flex max-w-56 items-center gap-2 rounded-lg border border-border bg-background py-1 pl-1 pr-1.5 text-xs">
          {isPicture(f.type) ? <img src={`data:${f.type};base64,${f.data}`} alt="" className="size-9 rounded object-cover" /> : <FileText size={14} className="ml-1 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0">
            <span className="block truncate">{f.name}</span>
            <span className="text-muted-foreground">{size(Math.round(f.data.length * 0.75))}</span>
          </span>
          <button className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Remove ${f.name}`} onClick={() => drop(i)}>
            <X size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Picture({ sessionId, file }: { sessionId: string; file: MessageFile }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let made: string | undefined;
    let gone = false;
    fileUrl(at(sessionId, file)).then(
      u => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))),
      () => !gone && setUrl(null),
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sessionId, file.path]);
  if (url === null) return <Plain file={file} />;
  if (!url) return <span className="block h-32 w-44 animate-pulse rounded-xl bg-muted" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" title={file.name}>
      <img src={url} alt={file.name} className="max-h-64 max-w-full rounded-xl border border-border object-contain" />
    </a>
  );
}

const Plain = ({ file }: { file: MessageFile }) => (
  <span className="flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5 text-xs">
    <FileText size={13} className="text-muted-foreground" aria-hidden />
    <span className="max-w-48 truncate">{file.name}</span>
    <span className="text-muted-foreground">{size(file.size)}</span>
  </span>
);

/** What came with a message, or back from a step. */
export const Attached = ({ sessionId, files, className = '' }: { sessionId: string; files?: MessageFile[]; className?: string }) =>
  files?.length ? (
    <div className={`flex flex-wrap gap-2 ${className}`} data-testid="attached">
      {files.map(f => (isPicture(f.type) ? <Picture key={f.path} sessionId={sessionId} file={f} /> : <Plain key={f.path} file={f} />))}
    </div>
  ) : null;
