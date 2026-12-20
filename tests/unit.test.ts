import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chunkText } from "../lib/chunk.ts";
import { cleanCitations } from "../lib/citations.ts";
import { pickNewest } from "../lib/folder-sync.ts";
import { mmr } from "../lib/mmr.ts";

const sentences = (n: number) =>
  Array.from({ length: n }, (_, i) => `Sentence number ${i} talks about topic ${i % 7} in plain words.`).join(" ");

test("long text: chunks stay within the limit, overlap, and cover everything", () => {
  const text = sentences(400);
  const chunks = chunkText(text);
  assert.ok(chunks.length > 4);
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks.at(-1)!.end, text.length);
  chunks.forEach((c, i) => {
    assert.ok(c.tokens <= 805, `chunk ${i} has ${c.tokens} tokens`);
    assert.equal(c.index, i);
    assert.equal(c.text, text.slice(c.start, c.end).trim());
    if (i) assert.ok(c.start < chunks[i - 1].end, "overlaps the previous chunk");
  });
});

test("text with no spaces or sentence breaks is still split", () => {
  const text = "é😀x".repeat(3000);
  const chunks = chunkText(text);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.at(-1)!.end, text.length);
  for (const c of chunks) {
    assert.ok(c.tokens <= 810);
    assert.ok(c.text.isWellFormed());
  }
});

test("headings set the section and start a new chunk", () => {
  const chunks = chunkText(`# One\n\n${sentences(20)}\n\n## Two\n\n${sentences(20)}`);
  assert.deepEqual(chunks.map((c) => c.section), ["One", "Two"]);
  assert.ok(chunks[1].text.startsWith("## Two"));
});

test("empty, short and special-token input", () => {
  assert.deepEqual(chunkText(""), []);
  assert.deepEqual(chunkText(" \n\n "), []);
  assert.equal(chunkText("Hello.")[0].text, "Hello.");
  assert.equal(chunkText("a <|endoftext|> b")[0].text, "a <|endoftext|> b");
});

test("the sample gives more chunks than the LLM sees, so retrieval matters", () => {
  const chunks = chunkText(readFileSync(new URL("../public/sample.md", import.meta.url), "utf8").replace(/\r\n/g, "\n"));
  assert.ok(chunks.length >= 8, `${chunks.length} chunks`);
});

test("every gold evidence string is in the sample", () => {
  const sample = readFileSync(new URL("../public/sample.md", import.meta.url), "utf8");
  const gold = JSON.parse(readFileSync(new URL("../eval/gold.json", import.meta.url), "utf8"));
  for (const g of gold) if (g.evidence) assert.ok(sample.includes(g.evidence), g.evidence);
});

test("MMR picks the best match first, then avoids its duplicate", () => {
  const items = [
    { id: "a", score: 0.9, values: [1, 0] },
    { id: "a-copy", score: 0.89, values: [1, 0.01] },
    { id: "b", score: 0.7, values: [0, 1] },
  ];
  assert.deepEqual(mmr(items, 2, 0.7).map((x) => x.id), ["a", "b"]);
  assert.deepEqual(mmr(items, 2, 1).map((x) => x.id), ["a", "a-copy"]);
  assert.equal(mmr(items, 10, 0.7).length, 3);
});

test("citations are normalised and invalid ones removed", () => {
  assert.deepEqual(cleanCitations("A [1, 3]. B 【2†L1】. C [9].", 4), { answer: "A [1][3]. B [2]. C.", cited: [1, 2, 3] });
  assert.deepEqual(cleanCitations("No source.", 4), { answer: "No source.", cited: [] });
});

test("folder: near-identical files keep only the newest", () => {
  const report = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const { keep, skipped } = pickNewest([
    { name: "old.docx", modified: 1, text: report },
    { name: "new.pdf", modified: 2, text: `Page 1 ${report} the end` },
    { name: "other.txt", modified: 1, text: "Something else entirely, with its own words." },
    { name: "short.txt", modified: 1, text: "Hi" },
    { name: "short2.txt", modified: 1, text: "Yo" },
  ]);
  assert.deepEqual(keep.map((f) => f.name).sort(), ["new.pdf", "other.txt", "short.txt", "short2.txt"]);
  assert.deepEqual(skipped.map((s) => s.name), ["old.docx"]);
});
