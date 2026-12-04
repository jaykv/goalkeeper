/**
 * Knowledge search by meaning: every note embedded through any OpenAI-compatible `/embeddings` endpoint
 * (OpenAI, Ollama, LM Studio, vLLM, a TEI server), kept in an in-process Orama index, and mixed with the
 * built-in word ranking on the `knowledge.search` hook. Vectors are cached in a file, so a restart
 * re-embeds only notes that changed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { count, create, insert, remove, search, type AnyOrama } from '@orama/orama';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { KnowledgeSearchHook, KnowledgeService, type Note } from '../knowledge/api.ts';
import { applies } from '../knowledge/brief.ts';
import { excerpt, words } from '../knowledge/search.ts';
import { WriteHook } from '../store/api.ts';
import { fuse, type Near } from './fuse.ts';

/** Characters of a note that are embedded: well inside every common model's input limit. */
const MAX_TEXT = 6000;
/** Notes sent per embeddings request. */
const BATCH = 32;
/** The agent is waiting on a search; past this it gets the word results alone. */
const QUERY_TIMEOUT = 5000;
const RETRY_AFTER = 60_000;

interface Cached {
  hash: string;
  vector: number[];
}

export interface Status {
  model: string;
  /** How much meaning counts against matching words, 0 to 1. */
  weight: number;
  minSimilarity: number;
  notes: number;
  indexed: number;
  dimensions?: number;
  /** The last thing that went wrong talking to the embeddings endpoint, cleared by the next success. */
  error?: string;
  lastIndexedAt?: number;
}

const number = (raw: string | undefined, fallback: number, name: string) => {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`${name} is a number from 0 to 1`);
  return n;
};

const textOf = (note: Note) => `${note.title}\n${note.body}`.slice(0, MAX_TEXT);

const setup: ServerSetup = ctx => {
  const url = ctx.env('KNOWLEDGE_EMBEDDINGS_URL')!.replace(/\/$/, '');
  const model = ctx.env('KNOWLEDGE_EMBEDDINGS_MODEL')!;
  const key = ctx.env('KNOWLEDGE_EMBEDDINGS_KEY');
  const weight = number(ctx.env('KNOWLEDGE_MEANING_WEIGHT'), 0.5, 'KNOWLEDGE_MEANING_WEIGHT');
  const floor = number(ctx.env('KNOWLEDGE_MIN_SIMILARITY'), 0.35, 'KNOWLEDGE_MIN_SIMILARITY');
  if (!/^https?:\/\//.test(url)) throw new Error('KNOWLEDGE_EMBEDDINGS_URL is the API root, for example https://api.openai.com/v1 or http://localhost:11434/v1');
  const knowledge = ctx.use(KnowledgeService);

  const dir = join(ctx.dataDir, 'knowledge-vectors');
  mkdirSync(dir, { recursive: true });
  // One file per model: vectors from different models do not compare.
  const file = join(dir, `${createHash('sha256').update(`${url} ${model}`).digest('hex').slice(0, 16)}.json`);
  const cache = new Map<string, Cached>(existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, 'utf8'))) : []);
  const save = () => writeFileSync(file, JSON.stringify(Object.fromEntries(cache)));

  const status: Omit<Status, 'notes' | 'indexed'> = { model, weight, minSimilarity: floor };
  let db: AnyOrama | undefined;
  const inIndex = new Map<string, string>();

  async function embed(input: string[], timeoutMs = 60_000): Promise<number[][]> {
    let response: Response;
    try {
      response = await fetch(`${url}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, input }),
        // A redirect would carry the key elsewhere.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(`Could not reach ${url}/embeddings: ${(error as Error).message}`);
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`${url}/embeddings answered ${response.status}: ${text.slice(0, 200)}`);
    const data: { index?: number; embedding: number[] }[] = JSON.parse(text).data ?? [];
    const vectors = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(d => d.embedding);
    if (vectors.length !== input.length || vectors.some(v => !Array.isArray(v) || !v.length)) throw new Error(`${url}/embeddings answered without one embedding per input`);
    return vectors;
  }

  async function put(id: string, entry: Cached) {
    if (!db) {
      db = create({ schema: { id: 'string', embedding: `vector[${entry.vector.length}]` } as const });
      status.dimensions = entry.vector.length;
    }
    if (entry.vector.length !== status.dimensions) throw new Error(`The model gave ${entry.vector.length} numbers where earlier notes have ${status.dimensions}`);
    if (inIndex.has(id)) await remove(db, id);
    await insert(db, { id, embedding: entry.vector });
    inIndex.set(id, entry.hash);
  }

  /** Brings the index in line with the notes: embeds what is new or changed, drops what is gone. */
  let running: Promise<void> | undefined;
  let dirty = true;
  let failedAt = 0;
  function sync(): Promise<void> {
    if (running) return ((dirty = true), running);
    dirty = false;
    running = (async () => {
      const notes = knowledge.notes();
      const ids = new Set(notes.map(n => n.id));
      for (const id of [...inIndex.keys()].filter(id => !ids.has(id))) {
        await remove(db!, id);
        inIndex.delete(id);
      }
      for (const id of [...cache.keys()].filter(id => !ids.has(id))) cache.delete(id);
      const wanted = notes.map(n => ({ id: n.id, text: textOf(n), hash: createHash('sha256').update(textOf(n)).digest('hex') }));
      for (const w of wanted) {
        const cached = cache.get(w.id);
        if (cached?.hash === w.hash && inIndex.get(w.id) !== w.hash) await put(w.id, cached);
      }
      const missing = wanted.filter(w => cache.get(w.id)?.hash !== w.hash);
      for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        const vectors = await embed(batch.map(b => b.text));
        for (const [j, b] of batch.entries()) {
          cache.set(b.id, { hash: b.hash, vector: vectors[j]! });
          await put(b.id, cache.get(b.id)!);
        }
        save();
      }
      save();
      status.error = undefined;
      status.lastIndexedAt = Date.now();
    })()
      .catch(error => {
        status.error = (error as Error).message;
        failedAt = Date.now();
        dirty = true;
      })
      .finally(() => {
        running = undefined;
        if (dirty && !status.error) void sync();
      });
    return running;
  }
  const nudge = () => {
    if (dirty && !running && Date.now() - failedAt > RETRY_AFTER) void sync();
  };

  void sync();
  ctx.after(WriteHook, write => {
    if (write.collection !== 'knowledge') return;
    dirty = true;
    failedAt = 0;
    nudge();
  });

  /** The last few questions' vectors: agents and people often ask the same thing twice. */
  const asked = new Map<string, number[]>();
  async function vectorOf(query: string): Promise<number[]> {
    const hit = asked.get(query);
    if (hit) return hit;
    const [vector] = await embed([query], QUERY_TIMEOUT);
    asked.set(query, vector!);
    if (asked.size > 100) asked.delete(asked.keys().next().value!);
    return vector!;
  }

  ctx.before(KnowledgeSearchHook, async payload => {
    nudge();
    if (!db || !inIndex.size) return;
    let vector: number[];
    try {
      vector = await vectorOf(payload.query);
    } catch (error) {
      // Searching by words alone beats failing the agent's search.
      status.error = (error as Error).message;
      return;
    }
    if (vector.length !== status.dimensions) return;
    const notes = new Map(knowledge.notes().map(n => [n.id, n]));
    const found = await search(db, { mode: 'vector', vector: { value: vector, property: 'embedding' }, similarity: floor, limit: count(db), includeVectors: false });
    const terms = [...new Set(words(payload.query))];
    const near = found.hits.flatMap((h): Near[] => {
      const note = notes.get(h.id);
      if (!note || !applies(note, payload.session)) return [];
      return [{ noteId: note.id, title: note.kind === 'playbook' ? `!${note.title}` : note.title, text: excerpt(note.body, terms), similarity: h.score }];
    });
    return { ...payload, hits: fuse(payload.hits, near, weight, floor) };
  });

  ctx.route('GET', '/knowledge-vectors', (): Status => {
    nudge();
    return { ...status, notes: knowledge.notes().length, indexed: inIndex.size };
  });
  /** Embeds whatever is not yet, now, and says how it went. */
  ctx.route('POST', '/knowledge-vectors/sync', async (): Promise<Status> => {
    failedAt = 0;
    dirty = true;
    await sync();
    if (running) await running;
    return { ...status, notes: knowledge.notes().length, indexed: inIndex.size };
  });
};
export default setup;
