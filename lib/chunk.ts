import { countTokens } from "gpt-tokenizer";
import { CHUNK_MIN_AT_HEADING, CHUNK_OVERLAP, CHUNK_TOKENS } from "./config.ts";

export interface Chunk {
  text: string;
  section: string;
  index: number;
  start: number; // character offsets into the source text
  end: number;
  tokens: number;
}

interface Unit {
  start: number;
  end: number;
  tokens: number;
  section: string;
  heading: boolean;
}

const count = (s: string) => countTokens(s, { disallowedSpecial: new Set() });

/** Split the text into contiguous sentence-sized units that cover every character. */
function toUnits(text: string, max: number): Unit[] {
  const units: Unit[] = [];
  let section = "";

  const add = (start: number, end: number, heading: boolean) => {
    const tokens = count(text.slice(start, end));
    if (tokens > max && end - start > 1) {
      // No usable sentence break: cut at a space near the middle, else mid-run.
      const mid = start + Math.floor((end - start) / 2);
      const space = text.lastIndexOf(" ", mid);
      let cut = space > start + (end - start) / 4 ? space + 1 : mid;
      const code = text.charCodeAt(cut);
      if (code >= 0xdc00 && code <= 0xdfff && cut - 1 > start) cut--; // keep surrogate pairs whole
      add(start, cut, heading);
      add(cut, end, false);
      return;
    }
    units.push({ start, end, tokens, section, heading });
  };

  for (const line of text.matchAll(/[^\n]*\n+|[^\n]+$/g)) {
    const base = line.index;
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line[0].trim());
    if (heading) {
      section = heading[1].slice(0, 120);
      add(base, base + line[0].length, true);
      continue;
    }
    for (const s of line[0].matchAll(/.+?(?:[.!?]["')\]]*\s+|[。！？]|$)/gs)) {
      add(base + s.index, base + s.index + s[0].length, false);
    }
  }
  return units;
}

/**
 * Pack sentences into chunks of at most `size` tokens. Chunks split by size share
 * up to `overlap` tokens of whole sentences; chunks split at a heading share none.
 */
export function chunkText(text: string, size = CHUNK_TOKENS, overlap = CHUNK_OVERLAP): Chunk[] {
  // Leave room for a full overlap plus at least one new unit in every chunk.
  const units = toUnits(text, size - overlap);
  const chunks: Chunk[] = [];
  let from = 0; // first unit of the current chunk
  let fresh = 0; // first unit not already in the previous chunk
  let total = 0;

  const flush = (to: number) => {
    const start = units[from].start;
    const end = units[to - 1].end;
    const body = text.slice(start, end);
    if (body.trim()) {
      const sections = [...new Set(units.slice(fresh, to).map((u) => u.section).filter(Boolean))];
      chunks.push({
        text: body.trim(),
        section: sections.join(" / ").slice(0, 200),
        index: chunks.length,
        start,
        end,
        tokens: count(body),
      });
    }
  };

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const atHeading = u.heading && total >= CHUNK_MIN_AT_HEADING && i > fresh;
    if (atHeading || (total + u.tokens > size && i > fresh)) {
      flush(i);
      from = i;
      total = 0;
      if (!atHeading) {
        while (from > 0 && total + units[from - 1].tokens <= overlap) total += units[--from].tokens;
      }
      fresh = i;
    }
    total += u.tokens;
  }
  if (units.length) flush(units.length);
  return chunks;
}
