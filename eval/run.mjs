// Runs the gold set against a running app: BASE_URL=https://... npm run eval
// Exits 1 if any question fails.
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const base = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const workspace = randomUUID();
const gold = JSON.parse(await readFile(new URL("gold.json", import.meta.url), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(path, init) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + path, init);
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    if (res.status === 429 && attempt < 3) {
      console.log("Rate limited, waiting 60 seconds");
      await sleep(60_000);
      continue;
    }
    throw new Error(`${path} returned ${res.status}: ${body.error ?? "no message"}`);
  }
}
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const form = new FormData();
form.set("workspace", workspace);
form.set("title", "Meridian Station Handbook");
form.set("text", await readFile(new URL("../public/sample.md", import.meta.url), "utf8"));
const doc = await request("/api/ingest", { method: "POST", body: form });
console.log(`Added the sample: ${doc.chunks} chunks`);
if (!doc.searchable) await sleep(10_000);

const rows = [];
try {
  for (const g of gold) {
    const r = await request("/api/query", json("POST", { workspace, question: g.question, library: false }));
    const rank = g.evidence ? r.sources.findIndex((s) => s.text.includes(g.evidence)) + 1 : 0;
    const row = {
      question: g.question,
      answerable: g.answer !== null,
      rank,
      citedEvidence: rank > 0 && r.cited.includes(rank),
      citationPrecision: r.cited.length ? (r.cited.includes(rank) ? 1 : 0) / r.cited.length : 0,
      correct: g.answer === null
        ? !r.answered
        : r.answered && g.mustInclude.every((p) => new RegExp(p, "i").test(r.answer)),
      model: r.usage.model,
      ms: r.timings.total,
      answer: r.answer,
    };
    rows.push(row);
    console.log(`${row.correct ? "PASS" : "FAIL"}  ${g.question}\n      ${r.answer}`);
  }
} finally {
  await request("/api/documents", json("DELETE", { workspace, docId: doc.docId })).catch((e) => console.error(e.message));
}

const answerable = rows.filter((r) => r.answerable);
const mean = (xs) => (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2);
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const report = `# Eval results

Run ${new Date().toISOString()} against ${base}

| Metric | Value |
|---|---|
| Correct answers (answerable questions) | ${answerable.filter((r) => r.correct).length} of ${answerable.length} |
| Correct refusals (unanswerable questions) | ${rows.filter((r) => !r.answerable && r.correct).length} of ${rows.length - answerable.length} |
| Retrieval recall@4 | ${mean(answerable.map((r) => (r.rank > 0 ? 1 : 0)))} |
| Mean reciprocal rank | ${mean(answerable.map((r) => (r.rank ? 1 / r.rank : 0)))} |
| Citation precision | ${mean(answerable.map((r) => r.citationPrecision))} |
| Citation recall | ${mean(answerable.map((r) => (r.citedEvidence ? 1 : 0)))} |

| Question | Evidence rank | Correct | Model | Time | Answer |
|---|---|---|---|---|---|
${rows.map((r) => `| ${cell(r.question)} | ${r.answerable ? r.rank || "missed" : "n/a"} | ${r.correct ? "yes" : "no"} | ${r.model ?? "none"} | ${r.ms} ms | ${cell(r.answer)} |`).join("\n")}
`;
const out = process.env.EVAL_OUT || new URL("results.md", import.meta.url);
await writeFile(out, report);
console.log(`\n${report}`);
if (rows.some((r) => !r.correct)) process.exitCode = 1;
