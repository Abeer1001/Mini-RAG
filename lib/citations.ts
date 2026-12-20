/** Normalise citation styles to [n] and drop any that point at no source. */
export function cleanCitations(answer: string, sourceCount: number): { answer: string; cited: number[] } {
  const cited = new Set<number>();
  const text = answer
    .replace(/【(\d+)[^】]*】/g, "[$1]")
    .replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_, list: string) =>
      list.split(",").map((n) => `[${n.trim()}]`).join(""))
    .replace(/\s?\[(\d+)\]/g, (match, n: string) => {
      const id = Number(n);
      if (id < 1 || id > sourceCount) return "";
      cited.add(id);
      return match;
    });
  return { answer: text.trim(), cited: [...cited].sort((a, b) => a - b) };
}
