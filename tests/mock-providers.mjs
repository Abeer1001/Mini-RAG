// A local stand-in for Pinecone and Groq, so the whole request flow can be tested
// without keys. It matches words, so it says nothing about real answer quality.
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_PORT || 4010);
const DIM = 1024;
const STOP = new Set("a an and are at be by can for from has have how in is it its of on or that the to what when who with".split(" "));
let index = null;
const records = new Map();

const words = (s) => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOP.has(w));
function vector(text) {
  const v = new Array(DIM).fill(0);
  for (const w of words(text)) {
    let h = 7;
    for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    v[h % DIM]++;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const overlap = (q, text) => {
  const have = new Set(words(text));
  const want = words(q);
  return want.length ? want.filter((w) => have.has(w)).length / want.length : 0;
};

function handle(method, url, body) {
  const path = url.pathname;
  if (path === `/indexes` && method === "POST") {
    index = { host: `http://localhost:${PORT}`, dimension: body.dimension, status: { ready: true } };
    return [201, index];
  }
  if (path.startsWith("/indexes/")) return index ? [200, index] : [404, { error: "not found" }];
  if (path === "/embed") {
    return [200, {
      data: body.inputs.map((i) => ({ values: vector(i.text) })),
      usage: { total_tokens: body.inputs.reduce((n, i) => n + Math.ceil(i.text.length / 4), 0) },
    }];
  }
  if (path === "/vectors/upsert") {
    for (const v of body.vectors) records.set(v.id, v);
    return [200, { upsertedCount: body.vectors.length }];
  }
  if (path === "/vectors/list") {
    const prefix = url.searchParams.get("prefix") ?? "";
    return [200, { vectors: [...records.keys()].filter((id) => id.startsWith(prefix)).map((id) => ({ id })) }];
  }
  if (path === "/vectors/fetch") {
    const ids = url.searchParams.getAll("ids").filter((id) => records.has(id));
    return [200, { vectors: Object.fromEntries(ids.map((id) => [id, records.get(id)])) }];
  }
  if (path === "/vectors/delete") {
    body.ids.forEach((id) => records.delete(id));
    return [200, {}];
  }
  if (path === "/query") {
    const matches = [...records.values()]
      .filter((r) => Object.entries(body.filter).every(([k, v]) => (v.$in ?? [v]).includes(r.metadata[k])))
      .map((r) => ({ ...r, score: dot(r.values, body.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, body.topK);
    return [200, { matches }];
  }
  if (path === "/rerank") {
    if (body.query.includes("FAIL_RERANK")) return [429, { error: "quota" }];
    return [200, {
      data: body.documents
        .map((d, i) => ({ index: i, score: overlap(body.query, d.text) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, body.top_n),
    }];
  }
  if (path === "/chat/completions") {
    const prompt = body.messages[1].content;
    const question = prompt.slice(prompt.lastIndexOf("Question: ") + 10);
    if (question.includes("FAIL_LLM")) return [429, { error: "rate limit" }];
    if (question.includes("FAIL_MAIN") && body.model.endsWith("120b")) return [429, { error: "rate limit" }];
    let best = { score: 0, n: 0, sentence: "" };
    prompt.slice(0, prompt.lastIndexOf("Question: ")).split(/\n(?=\[\d+\] )/).forEach((block) => {
      const n = /^\[(\d+)\]/.exec(block)?.[1];
      if (n) for (const sentence of block.split(/(?<=\.)\s+/)) {
        const score = overlap(question, sentence);
        if (score > best.score) best = { score, n, sentence };
      }
    });
    const content = best.score >= 0.4 ? `${best.sentence} [${best.n}][9]` : "NO_ANSWER";
    return [200, { choices: [{ message: { content } }], usage: { prompt_tokens: Math.ceil(prompt.length / 4), completion_tokens: Math.ceil(content.length / 4) } }];
  }
  return [404, { error: `no mock for ${method} ${path}` }];
}

createServer(async (req, res) => {
  let raw = "";
  for await (const part of req.setEncoding("utf8")) raw += part;
  let status, body;
  try {
    [status, body] = handle(req.method, new URL(req.url, "http://localhost"), raw ? JSON.parse(raw) : null);
  } catch (e) {
    [status, body] = [400, { error: String(e) }];
  }
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}).listen(PORT, () => console.log(`Mock providers on http://localhost:${PORT}`));
