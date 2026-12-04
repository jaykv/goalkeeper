/** Ranked full-text search over a handful of documents, with no index to keep: BM25, built fresh per query. */

const STOP = new Set(
  'a an and are as at be but by for from has have how i if in into is it its of on or that the their then there these this to was we what when where which who why will with you your'.split(' '),
);

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 1 && !STOP.has(w)).map(stem);
}

/** Enough stemming that "tests", "testing" and "tested" meet. */
function stem(word: string): string {
  if (word.length < 5) return word;
  return word.replace(/(ies|ing|ed|es|s)$/, m => (m === 'ies' ? 'y' : ''));
}

export interface Doc {
  id: string;
  title: string;
  body: string;
}

export interface Ranked<T> {
  doc: T;
  score: number;
  /** The few lines that matched best, for showing in place of the whole text. */
  excerpt: string;
}

const K1 = 1.2;
const B = 0.75;
/** A word in the title counts this many times. */
const TITLE_WEIGHT = 3;

export function rank<T extends Doc>(docs: T[], query: string, limit = 8): Ranked<T>[] {
  const terms = [...new Set(words(query))];
  if (!terms.length || !docs.length) return [];
  const bags = docs.map(doc => {
    const all = [...Array(TITLE_WEIGHT).fill(words(doc.title)).flat(), ...words(doc.body)];
    const counts = new Map<string, number>();
    for (const w of all) counts.set(w, (counts.get(w) ?? 0) + 1);
    return { doc, counts, length: all.length };
  });
  const average = bags.reduce((sum, b) => sum + b.length, 0) / bags.length || 1;
  const idf = new Map(
    terms.map(t => {
      const having = bags.filter(b => b.counts.has(t)).length;
      return [t, Math.log(1 + (docs.length - having + 0.5) / (having + 0.5))];
    }),
  );
  return bags
    .map(({ doc, counts, length }) => {
      let score = 0;
      for (const t of terms) {
        const f = counts.get(t) ?? 0;
        if (f) score += idf.get(t)! * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * length) / average)));
      }
      return { doc, score, excerpt: excerpt(doc.body, terms) };
    })
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** The lines that mention the most query words, in their original order. */
export function excerpt(body: string, terms: string[], keep = 3): string {
  const lines = body.split('\n').filter(l => l.trim());
  if (lines.length <= keep) return lines.join('\n');
  const scored = lines.map((line, i) => ({ i, hits: new Set(words(line).filter(w => terms.includes(w))).size }));
  const best = scored
    .filter(s => s.hits)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, keep)
    .sort((a, b) => a.i - b.i);
  return (best.length ? best.map(s => lines[s.i]) : lines.slice(0, keep)).join('\n');
}
