import { EMBED_BATCH, EMBED_DIM, EMBED_MODEL, NAMESPACE, RERANK_MODEL, env } from "./config.ts";
import { AppError, ProviderError, callJson, requireKey } from "./http.ts";

export interface ChunkMeta {
  workspace: string;
  doc_id: string;
  content_hash: string;
  source: string; // file name, or "pasted text"
  title: string;
  section: string;
  position: number; // chunk number within the document, from 0
  total_chunks: number;
  char_start: number;
  char_end: number;
  text: string;
}

export interface Match {
  id: string;
  score: number;
  values: number[];
  metadata: ChunkMeta;
}

const headers = () => ({
  "Api-Key": requireKey("PINECONE_API_KEY"),
  "Content-Type": "application/json",
  "X-Pinecone-Api-Version": "2025-04",
});

const post = <T>(url: string, body: unknown) =>
  callJson<T>("Pinecone", url, { method: "POST", headers: headers(), body: JSON.stringify(body) });

interface IndexInfo {
  host: string;
  dimension: number;
  status: { ready: boolean };
}

let hostPromise: Promise<string> | undefined;

/** Find the index host, creating the index on first use. */
function indexHost(): Promise<string> {
  hostPromise ??= findOrCreate().catch((e) => {
    hostPromise = undefined;
    throw e;
  });
  return hostPromise;
}

async function findOrCreate(): Promise<string> {
  const url = `${env.pineconeUrl}/indexes`;
  const describe = () =>
    callJson<IndexInfo>("Pinecone", `${url}/${env.pineconeIndex}`, { headers: headers() });
  let info: IndexInfo;
  try {
    info = await describe();
  } catch (e) {
    if (!(e instanceof ProviderError) || e.upstreamStatus !== 404) throw e;
    try {
      info = await post<IndexInfo>(url, {
        name: env.pineconeIndex,
        dimension: EMBED_DIM,
        metric: "cosine",
        spec: { serverless: { cloud: "aws", region: "us-east-1" } },
      });
    } catch (created) {
      if (!(created instanceof ProviderError) || created.upstreamStatus !== 409) throw created;
      info = await describe(); // another request created it first
    }
  }
  for (let i = 0; !info.status.ready; i++) {
    if (i >= 30) throw new AppError(503, "The vector index is still starting. Try again in a minute.");
    await new Promise((r) => setTimeout(r, 1000));
    info = await describe();
  }
  if (info.dimension !== EMBED_DIM) {
    throw new AppError(503, `Index ${env.pineconeIndex} has ${info.dimension} dimensions; this app needs ${EMBED_DIM}.`);
  }
  return info.host.startsWith("http") ? info.host : `https://${info.host}`;
}

export async function embed(texts: string[], inputType: "passage" | "query") {
  const vectors: number[][] = [];
  let tokens = 0;
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const res = await post<{ data: { values: number[] }[]; usage: { total_tokens: number } }>(
      `${env.pineconeUrl}/embed`,
      {
        model: EMBED_MODEL,
        parameters: { input_type: inputType, truncate: "END", dimension: EMBED_DIM },
        inputs: texts.slice(i, i + EMBED_BATCH).map((text) => ({ text })),
      },
    );
    vectors.push(...res.data.map((d) => d.values));
    tokens += res.usage.total_tokens;
  }
  return { vectors, tokens };
}

export async function upsert(vectors: { id: string; values: number[]; metadata: ChunkMeta }[]) {
  const host = await indexHost();
  for (let i = 0; i < vectors.length; i += 50) {
    await post(`${host}/vectors/upsert`, { namespace: NAMESPACE, vectors: vectors.slice(i, i + 50) });
  }
}

export async function query(vector: number[], topK: number, filter: Record<string, unknown>): Promise<Match[]> {
  const res = await post<{ matches?: Match[] }>(`${await indexHost()}/query`, {
    namespace: NAMESPACE,
    vector,
    topK,
    filter,
    includeValues: true,
    includeMetadata: true,
  });
  return res.matches ?? [];
}

export async function listIds(prefix: string): Promise<string[]> {
  const host = await indexHost();
  const ids: string[] = [];
  let next = "";
  do {
    const params = new URLSearchParams({ namespace: NAMESPACE, prefix, limit: "100" });
    if (next) params.set("paginationToken", next);
    const res = await callJson<{ vectors?: { id: string }[]; pagination?: { next?: string } }>(
      "Pinecone",
      `${host}/vectors/list?${params}`,
      { headers: headers() },
    );
    ids.push(...(res.vectors ?? []).map((v) => v.id));
    next = res.pagination?.next ?? "";
  } while (next);
  return ids;
}

export async function fetchMetadata(ids: string[]): Promise<ChunkMeta[]> {
  const host = await indexHost();
  const found: ChunkMeta[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const params = new URLSearchParams({ namespace: NAMESPACE });
    for (const id of ids.slice(i, i + 50)) params.append("ids", id);
    const res = await callJson<{ vectors?: Record<string, { metadata: ChunkMeta }> }>(
      "Pinecone",
      `${host}/vectors/fetch?${params}`,
      { headers: headers() },
    );
    found.push(...Object.values(res.vectors ?? {}).map((v) => v.metadata));
  }
  return found;
}

/** Metadata of the first chunk of every document in a workspace. */
export async function firstChunks(workspace: string): Promise<ChunkMeta[]> {
  return fetchMetadata((await listIds(`${workspace}#`)).filter((id) => id.endsWith("#0")));
}

export async function deleteIds(ids: string[]) {
  const host = await indexHost();
  for (let i = 0; i < ids.length; i += 1000) {
    await post(`${host}/vectors/delete`, { namespace: NAMESPACE, ids: ids.slice(i, i + 1000) });
  }
}

export async function rerank(question: string, texts: string[], topN: number) {
  const res = await post<{ data: { index: number; score: number }[] }>(`${env.pineconeUrl}/rerank`, {
    model: RERANK_MODEL,
    query: question,
    documents: texts.map((text, i) => ({ id: String(i), text })),
    rank_fields: ["text"],
    top_n: Math.min(topN, texts.length),
    return_documents: false,
    parameters: { truncate: "END" },
  });
  return res.data;
}
