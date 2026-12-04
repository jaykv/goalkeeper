/** Turns what an agent wrote into one self-contained, readable page that cannot run anything. */
import { marked } from 'marked';

export interface Artifact {
  id: string;
  title: string;
  kind: 'markdown' | 'html';
  sessionId: string;
  projectId?: string;
  versions: { content: string; at: number }[];
}

const escape = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const STYLE = `:root{color-scheme:light dark;--fg:#1a1a1a;--bg:#fff;--soft:#f3f3f2;--line:#e2e2e0;--muted:#6b6b68}
@media(prefers-color-scheme:dark){:root{--fg:#e8e8e6;--bg:#161615;--soft:#222220;--line:#34342f;--muted:#a0a09a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:3rem 1.25rem}h1,h2,h3{line-height:1.25;margin:1.8em 0 .6em}h1{margin-top:0;font-size:1.9rem}
table{border-collapse:collapse;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:.4rem .7rem;text-align:left;vertical-align:top}th{background:var(--soft)}
pre,code{background:var(--soft);border-radius:6px;font:.88em ui-monospace,Menlo,monospace}code{padding:.1em .35em}pre{padding:1rem;overflow-x:auto}pre code{padding:0}
blockquote{margin:1em 0;padding-left:1rem;border-left:3px solid var(--line);color:var(--muted)}img,svg{max-width:100%;height:auto}a{color:inherit}`;

/** No scripts, no network: nothing in the page can phone home, here or once downloaded. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";

export function renderPage(artifact: Pick<Artifact, 'title' | 'kind'>, content: string): string {
  const body = artifact.kind === 'markdown' ? (marked.parse(content, { async: false, gfm: true }) as string) : content;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(artifact.title)}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}
