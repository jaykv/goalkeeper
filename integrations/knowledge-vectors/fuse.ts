/** Hybrid ranking: a note's word score and its meaning score, mixed by one weight. */
import type { Hit } from '../knowledge/api.ts';

/** A note close in meaning to the question: cosine similarity, 1 is the same meaning. */
export interface Near {
  noteId: string;
  title: string;
  text: string;
  similarity: number;
}

/** Built-in scores run about 0 to 10; fused ones are put back on that scale so other sources still merge by score. */
const SCALE = 10;

/**
 * Mixes the word-ranked notes in `hits` with the notes `near` in meaning.
 * `weight` is how much meaning counts, 0 to 1: 0 ranks by words alone, 1 by meaning alone, 0.5 evenly.
 * A similarity at `floor` counts as nothing and 1 as everything. Hits from other sources are left as they are.
 */
export function fuse(hits: Hit[], near: Near[], weight: number, floor: number): Hit[] {
  const own = hits.filter(h => h.noteId);
  const best = Math.max(0, ...own.map(h => h.score)) || 1;
  const meaning = new Map(near.filter(n => n.similarity > floor).map(n => [n.noteId, Math.min(1, (n.similarity - floor) / (1 - floor))]));
  const seen = new Set<string>();
  const mixed = own.map((h): Hit => {
    seen.add(h.noteId!);
    const m = meaning.get(h.noteId!);
    return { ...h, score: SCALE * ((1 - weight) * (h.score / best) + weight * (m ?? 0)), match: m === undefined ? 'words' : 'both' };
  });
  const added = near
    .filter(n => meaning.has(n.noteId) && !seen.has(n.noteId))
    .map((n): Hit => ({ title: n.title, text: n.text, source: 'Knowledge', score: SCALE * weight * meaning.get(n.noteId)!, noteId: n.noteId, match: 'meaning' }));
  return [...hits.filter(h => !h.noteId), ...mixed, ...added].filter(h => h.score > 0).sort((a, b) => b.score - a.score);
}
