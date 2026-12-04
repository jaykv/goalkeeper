import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { fuse } from '../integrations/knowledge-vectors/fuse.ts';
import type { Hit } from '../integrations/knowledge/api.ts';
import { gitRepo, product, until } from './helpers.ts';

/** A stand-in embedding model: words that mean the same thing land on the same axis. */
const AXES = [/deploy|ship|release|prod|staging/, /test|check|ci/, /style|format|lint/];
function embedding(text: string): number[] {
  const v = AXES.map(a => (text.toLowerCase().match(new RegExp(a, 'g')) ?? []).length);
  v.push(0.2);
  const length = Math.hypot(...v);
  return v.map(x => x / length);
}

const hit = (noteId: string, score: number): Hit => ({ title: noteId, text: '', source: 'Knowledge', score, noteId, match: 'words' });

describe('knowledge search by meaning', () => {
  it('mixes word and meaning scores by one weight, adds notes found only by meaning, and leaves other sources alone', () => {
    const other: Hit = { title: 'Docs', text: '', source: 'Docs site', score: 4 };
    const near = [
      { noteId: 'a', title: 'a', text: '', similarity: 0.9 },
      { noteId: 'c', title: 'c', text: '', similarity: 0.6 },
      { noteId: 'd', title: 'd', text: '', similarity: 0.2 },
    ];
    const mixed = fuse([hit('a', 2), hit('b', 4), other], near, 0.5, 0.35);
    expect(mixed.map(h => [h.title, h.match])).toEqual([
      ['a', 'both'],
      ['b', 'words'],
      ['Docs', undefined],
      ['c', 'meaning'],
    ]);
    expect(mixed.find(h => h.title === 'Docs')!.score).toBe(4);
    expect(fuse([hit('a', 2), hit('b', 4)], near, 0, 0.35).map(h => h.title)).toEqual(['b', 'a']);
    expect(fuse([hit('a', 2), hit('b', 4)], near, 1, 0.35).map(h => h.title)).toEqual(['a', 'c']);
  });

  it('finds a note that shares no words with the question, embeds only what changed, and searches by words when the endpoint is down', async () => {
    const asked: string[][] = [];
    let down = false;
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => {
        if (down) return res.writeHead(503).end('down');
        const { input } = JSON.parse(body) as { input: string[] };
        asked.push(input);
        res.end(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: embedding(text) })) }));
      });
    }).listen(0);
    Object.assign(process.env, { KNOWLEDGE_EMBEDDINGS_URL: `http://127.0.0.1:${(server.address() as any).port}/v1`, KNOWLEDGE_EMBEDDINGS_MODEL: 'fake' });
    try {
      const p = await product(() => {});
      const repo = await p.call('POST', '/repos', { path: gitRepo() });
      await p.call('POST', '/knowledge', { title: 'Deploys', body: 'Staging deploys go through make stage.', reach: 'lookup' });
      await p.call('POST', '/knowledge', { title: 'Style', body: 'Run the formatter before you lint.' });
      await until(async () => (await p.call('GET', '/knowledge-vectors')).indexed === 2);

      const [found] = await p.call<Hit[]>('GET', `/knowledge/search?q=${encodeURIComponent('how do we ship to prod')}&repoId=${repo.id}`);
      expect(found).toMatchObject({ title: 'Deploys', match: 'meaning' });
      const both = await p.call<Hit[]>('GET', `/knowledge/search?q=staging&repoId=${repo.id}`);
      expect(both[0]).toMatchObject({ title: 'Deploys', match: 'both' });

      down = true;
      const words = await p.call<Hit[]>('GET', `/knowledge/search?q=formatter&repoId=${repo.id}`);
      expect(words[0]).toMatchObject({ title: 'Style', match: 'words' });
      expect((await p.call('GET', '/knowledge-vectors')).error).toContain('503');

      down = false;
      const style = (await p.call<{ id: string; title: string }[]>('GET', '/knowledge')).find(n => n.title === 'Style')!;
      await p.call('POST', `/knowledge/${style.id}`, { body: 'Run the formatter, then the linter.' });
      await until(async () => asked.some(a => a.length === 1 && a[0]!.includes('then the linter')));
      expect(asked.flat().filter(t => t.startsWith('Deploys'))).toHaveLength(1);
      await p.kernel.stop();
    } finally {
      delete process.env.KNOWLEDGE_EMBEDDINGS_URL;
      delete process.env.KNOWLEDGE_EMBEDDINGS_MODEL;
      server.close();
    }
  });
});
