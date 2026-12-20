import { createHash } from "node:crypto";
import { chunkText } from "./chunk.ts";
import { cleanCitations } from "./citations.ts";
import * as C from "./config.ts";
import { AppError, ProviderError, log } from "./http.ts";
import { generateAnswer } from "./llm.ts";
import { mmr } from "./mmr.ts";
import * as db from "./pinecone.ts";
import type { Doc, IngestResult, QueryResult, Source } from "./types.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
export const normalizeText = (s: string) => s.replace(/\r\n?/g, "\n").replaceAll("\u0000", "");
export const textHash = (text: string) => hash(normalizeText(text));
export const docIdFor = (title: string) => hash(title);
const NO_ANSWER = "I couldn't find an answer to that in your documents.";

export async function ingest(
  workspace: string,
  input: { text: string; title: string; source: string },
): Promise<IngestResult> {
  const started = performance.now();
  const text = normalizeText(input.text);
  const chunks = chunkText(text);
  if (!chunks.length) throw new AppError(400, "There is no text to add.");

  const contentHash = hash(text);
  // The title identifies a document: adding the same title again replaces it.
  const title = input.title || `Pasted text ${contentHash.slice(0, 6)}`;
  const docId = docIdFor(title);
  const prefix = `${workspace}#${docId}#`;

  const { vectors, tokens } = await db.embed(
    chunks.map((c) => `${title}${c.section ? ` - ${c.section}` : ""}\n\n${c.text}`),
    "passage",
  );

  const records = chunks.map((c, i) => ({
    id: `${prefix}${i}`,
    values: vectors[i],
    metadata: {
      workspace,
      doc_id: docId,
      content_hash: contentHash,
      source: input.source,
      title,
      section: c.section,
      position: i,
      total_chunks: chunks.length,
      char_start: c.start,
      char_end: c.end,
      text: c.text,
    },
  }));
  await db.upsert(records);

  const current = new Set(records.map((r) => r.id));
  const stale = (await db.listIds(prefix)).filter((id) => !current.has(id));
  if (stale.length) await db.deleteIds(stale);

  // Pinecone is eventually consistent, so wait until the new chunks can be found.
  const expected = Math.min(records.length, 100);
  let searchable = false;
  for (let i = 0; i < 12 && !searchable; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000));
    const found = await db.query(vectors[0], expected, { workspace, doc_id: docId, content_hash: contentHash });
    searchable = found.length >= expected;
  }

  const ms = Math.round(performance.now() - started);
  log("ingest", { chunks: chunks.length, stale: stale.length, tokens, searchable, ms });
  return {
    docId,
    title,
    chunks: chunks.length,
    searchable,
    ms,
    usage: { embedTokens: tokens, costUsd: (tokens / 1e6) * C.PRICE_EMBED_PER_M },
  };
}

export async function listDocuments(workspace: string): Promise<Doc[]> {
  const docs = (await db.firstChunks(workspace)).map((m) => ({ docId: m.doc_id, title: m.title, chunks: m.total_chunks }));
  return docs.sort((a, b) => a.title.localeCompare(b.title));
}

export async function removeDocument(workspace: string, docId: string) {
  const ids = await db.listIds(`${workspace}#${docId}#`);
  if (ids.length) await db.deleteIds(ids);
  log("delete", { chunks: ids.length });
}

export async function answerQuestion(workspaces: string[], question: string): Promise<QueryResult> {
  const started = performance.now();
  const timings = { embed: 0, retrieve: 0, rerank: 0, llm: 0, total: 0 };
  const timed = async <T>(step: keyof typeof timings, run: () => Promise<T>) => {
    const t = performance.now();
    try {
      return await run();
    } finally {
      timings[step] = Math.round(performance.now() - t);
    }
  };
  const warnings: string[] = [];
  const usage: QueryResult["usage"] = { embedTokens: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, model: null };
  const counts = { retrieved: 0, afterMmr: 0, reranked: 0 };

  const finish = (answer: string, answered: boolean, cited: number[], sources: Source[]): QueryResult => {
    timings.total = Math.round(performance.now() - started);
    usage.costUsd += (usage.embedTokens / 1e6) * C.PRICE_EMBED_PER_M;
    log("query", {
      answered, cited: cited.length, ...counts, timings, usage, topRerank: sources[0]?.rerankScore ?? null,
    });
    return { answer, answered, cited, sources, warnings, timings, counts, usage };
  };

  const embedded = await timed("embed", () => db.embed([question], "query"));
  usage.embedTokens = embedded.tokens;

  const candidates = await timed("retrieve", () => 
    db.query(embedded.vectors[0], C.TOP_K, { workspace: { $in: workspaces } }));
  counts.retrieved = candidates.length;
  if (!candidates.length) return finish("There is nothing to search yet. Add a document first.", false, [], []);

  const diverse = mmr(candidates, C.MMR_K, C.MMR_LAMBDA);
  counts.afterMmr = diverse.length;

  let ranked: { index: number; score: number | null }[];
  try {
    ranked = await timed("rerank", () =>
      db.rerank(question, diverse.map((m) => m.metadata.text), C.RERANK_TOP_N));
    usage.costUsd += C.PRICE_RERANK_PER_REQUEST;
    counts.reranked = diverse.length;
  } catch (e) {
    // The free plan allows 500 reranks a month. Degrade visibly instead of failing.
    if (!(e instanceof ProviderError)) throw e;
    log("rerank_failed", { upstream: e.upstreamStatus, cause: String(e.cause) });
    warnings.push("The reranker was unavailable, so sources are in vector-search order.");
    ranked = diverse.slice(0, C.RERANK_TOP_N).map((_, index) => ({ index, score: null }));
  }

  const sources = ranked.map(({ index, score }, i): Source => {
    const { metadata: m, score: vectorScore } = diverse[index];
    return {
      n: i + 1,
      title: m.title,
      source: m.source,
      section: m.section,
      position: m.position,
      totalChunks: m.total_chunks,
      charStart: m.char_start,
      charEnd: m.char_end,
      text: m.text,
      vectorScore,
      rerankScore: score,
    };
  });

  if (sources.every((s) => s.rerankScore !== null && s.rerankScore < C.MIN_RERANK_SCORE)) {
    return finish(NO_ANSWER, false, [], sources);
  }

  const llm = await timed("llm", () => generateAnswer(question, sources));
  usage.inputTokens = llm.inputTokens;
  usage.outputTokens = llm.outputTokens;
  usage.model = llm.model;
  const price = C.PRICE_LLM_PER_M[llm.model];
  if (price) usage.costUsd += (llm.inputTokens * price.input + llm.outputTokens * price.output) / 1e6;
  else warnings.push(`No price is configured for ${llm.model}, so the cost leaves out the LLM.`);

  if (/^\W*NO_ANSWER\W*$/.test(llm.text)) return finish(NO_ANSWER, false, [], sources);
  const { answer, cited } = cleanCitations(llm.text, sources.length);
  if (!cited.length) {
    warnings.push("The model cited no source for this answer. Check it against the passages below.");
  }
  return finish(answer, true, cited, sources);
}
