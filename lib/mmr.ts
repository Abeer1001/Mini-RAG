export interface Scored {
  score: number; // cosine similarity to the query
  values: number[];
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

/** Maximal marginal relevance: relevant to the query, but not repeats of each other. */
export function mmr<T extends Scored>(candidates: T[], k: number, lambda: number): T[] {
  const rest = candidates.map((c) => ({ c, nearest: 0 }));
  const picked: T[] = [];
  while (picked.length < k && rest.length) {
    let best = 0;
    let bestValue = -Infinity;
    rest.forEach(({ c, nearest }, i) => {
      const value = lambda * c.score - (1 - lambda) * nearest;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    });
    const [{ c }] = rest.splice(best, 1);
    picked.push(c);
    for (const r of rest) r.nearest = Math.max(r.nearest, cosine(r.c.values, c.values));
  }
  return picked;
}
