"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_FILE_BYTES, MAX_QUESTION_CHARS } from "../lib/config.ts";
import type { Doc, IngestResult, Library, QueryResult } from "../lib/types.ts";

const STORE = "rag-citations";
const SAMPLE_TITLE = "Meridian Station Handbook";
const SAMPLE_QUESTION = "Who has to approve a solo dive, and how deep can it go?";

async function call<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error ?? `The server returned an error (${res.status}). Try again.`);
  return body as T;
}

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export default function Home() {
  const [workspace, setWorkspace] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [library, setLibrary] = useState<Library | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const [addNote, setAddNote] = useState<{ text: string; error: boolean } | null>(null);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [active, setActive] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // A link like /#workspace=<id> opens documents that were loaded elsewhere.
    const linked = /^#workspace=([0-9a-f-]{36})$/.exec(location.hash)?.[1];
    if (linked) {
      setWorkspace(linked);
      setAddNote({ error: false, text: "Loading the documents from this link…" });
      call<{ documents: Doc[] }>(`/api/documents?workspace=${linked}`, {})
        .then((r) => {
          setDocs(r.documents);
          setAddNote(r.documents.length ? null : { error: true, text: "This link has no documents." });
        })
        .catch((e) => setAddNote({ error: true, text: message(e) }));
      return;
    }
    let saved: { workspace?: string; docs?: Doc[] } = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") ?? {};
    } catch {
      // Blocked or damaged storage: start a new workspace.
    }
    setWorkspace(saved.workspace ?? crypto.randomUUID());
    setDocs(Array.isArray(saved.docs) ? saved.docs : []);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const load = async () => {
      let folder: Library["folder"] = null;
      if (!document.hidden) {
        try {
          const latest = await call<Library>("/api/library", {});
          folder = latest.folder;
          if (!stopped) setLibrary(latest);
        } catch {
          if (!stopped) setLibrary((l) => l ?? { documents: [], unavailable: true, folder: null });
        }
      }
      // Only a watched folder changes by itself, so only then check again.
      if (!stopped && (folder || document.hidden)) timer = setTimeout(load, folder?.busy ? 4_000 : 10_000);
    };
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!workspace) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({ workspace, docs }));
    } catch {
      // Storage is unavailable; the workspace lasts until the tab closes.
    }
  }, [workspace, docs]);

  async function send(form: FormData): Promise<boolean> {
    setAdding(true);
    setAddNote(null);
    form.set("workspace", workspace);
    try {
      const r = await call<IngestResult>("/api/ingest", { method: "POST", body: form });
      setDocs((d) => [{ docId: r.docId, title: r.title, chunks: r.chunks }, ...d.filter((x) => x.docId !== r.docId)]);
      setAddNote({
        error: false,
        text: r.searchable
          ? `Added in ${seconds(r.ms)}: ${r.usage.embedTokens.toLocaleString("en")} tokens, about $${r.usage.costUsd.toFixed(5)}.`
          : "Added. It may take a few more seconds before it shows up in answers.",
      });
      return true;
    } catch (e) {
      setAddNote({ error: true, text: message(e) });
      return false;
    } finally {
      setAdding(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (file && file.size > MAX_FILE_BYTES) {
      setAddNote({ error: true, text: "That file is over 4 MB." });
      return;
    }
    const form = new FormData();
    if (file) form.set("file", file);
    else form.set("text", text);
    form.set("title", title);
    if (await send(form)) {
      setText("");
      setTitle("");
      clearFile();
    }
  }

  async function addSample() {
    try {
      const res = await fetch("/sample.md");
      if (!res.ok) throw new Error("The sample could not be loaded.");
      const form = new FormData();
      form.set("text", await res.text());
      form.set("title", SAMPLE_TITLE);
      if (await send(form)) setQuestion((q) => q || SAMPLE_QUESTION);
    } catch (e) {
      setAddNote({ error: true, text: message(e) });
    }
  }

  async function remove(doc: Doc) {
    setAddNote(null);
    try {
      await call("/api/documents", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace, docId: doc.docId }),
      });
      setDocs((d) => d.filter((x) => x.docId !== doc.docId));
    } catch (e) {
      setAddNote({ error: true, text: message(e) });
    }
  }

  function clearFile() {
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function ask(e: FormEvent) {
    e.preventDefault();
    if (asking || !question.trim()) return;
    setAsking(true);
    setAskError("");
    setResult(null);
    setActive(0);
    try {
      setResult(await call<QueryResult>("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace, question }),
      }));
    } catch (err) {
      setAskError(message(err));
    } finally {
      setAsking(false);
    }
  }

  function openSource(n: number) {
    setActive(n);
    const el = document.getElementById(`source-${n}`);
    el?.scrollIntoView({ block: "nearest" });
    el?.focus({ preventScroll: true });
  }

  const included = (library?.documents ?? []).filter((l) => !docs.some((d) => d.docId === l.docId));
  const ready = docs.length + included.length > 0;

  return (
    <main>
      <header>
        <h1>Ask your documents</h1>
        <p>Ask a question and check the answer against the passages it came from.</p>
      </header>

      <div className="columns">
        <section aria-labelledby="ask-heading" className="ask">
          <h2 id="ask-heading">Question</h2>
          <form onSubmit={ask} className="askbox">
            <input type="text" aria-labelledby="ask-heading" maxLength={MAX_QUESTION_CHARS} value={question}
              onChange={(e) => setQuestion(e.target.value)} placeholder="What do you want to know?" />
            <button type="submit" disabled={!workspace || asking || !question.trim()}>{asking ? "Asking…" : "Ask"}</button>
          </form>

          <div aria-live="polite">
            {asking && <p className="note">Searching, reranking and writing an answer…</p>}
            {askError && <p className="note error">{askError}</p>}
            {!asking && !askError && !result && (
              <p className="empty">
                {!library ? "Loading documents…"
                  : ready ? `Type a question. It searches ${docs.length + included.length === 1 ? "the document" : `all ${docs.length + included.length} documents`} listed on this page.`
                  : "Add a document first, or use the sample to try it out."}
              </p>
            )}
            {result && (
              <div className={result.answered ? "answer" : "answer none"}>
                {result.answer.split(/(\[\d+\])/).map((part, i) => {
                  const n = /^\[(\d+)\]$/.exec(part)?.[1];
                  return n ? (
                    <button key={i} type="button" className="cite" aria-label={`Show source ${n}`}
                      onClick={() => openSource(Number(n))}>{n}</button>
                  ) : part;
                })}
              </div>
            )}
            {result?.warnings.map((w) => <p key={w} className="note warn">{w}</p>)}
          </div>

          {result && <Stats r={result} />}

          {result && result.sources.length > 0 && (
            <>
              <h3>{result.answered ? "Sources" : "Closest passages"}</h3>
              <ol className="sources">
                {result.sources.map((s) => (
                  <li key={s.n} id={`source-${s.n}`} tabIndex={-1}
                    className={[active === s.n && "active", result.answered && !result.cited.includes(s.n) && "unused"]
                      .filter(Boolean).join(" ")}>
                    <div className="sourcehead">
                      <span className="num">{s.n}</span>
                      <div>
                        <strong>{s.title}</strong>
                        {s.section && <span className="sectionname">{s.section}</span>}
                        <small>
                          Chunk {s.position + 1} of {s.totalChunks}, characters {s.charStart.toLocaleString("en")} to {s.charEnd.toLocaleString("en")}
                          {s.source !== s.title && `, from ${s.source}`}
                        </small>
                        <small>
                          {s.rerankScore !== null && `Rerank ${s.rerankScore.toFixed(3)}, `}vector {s.vectorScore.toFixed(3)}
                          {result.answered && !result.cited.includes(s.n) && ", not cited"}
                        </small>
                      </div>
                    </div>
                    <Passage text={s.text} open={active === s.n} />
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>

        <section aria-labelledby="docs-heading" className="docs">
          <h2 id="docs-heading">Documents</h2>
          {included.length > 0 && (
            <>
              <h3>Included</h3>
              <ul className="doclist">
                {included.map((d) => (
                  <li key={d.docId}>
                    <span>
                      <strong>{d.title}</strong>
                      <small>{d.chunks} {d.chunks === 1 ? "chunk" : "chunks"}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {library?.folder?.busy && <p className="note" role="status">Updating from the data folder…</p>}
          {!!library?.folder?.skipped.length && (
            <details>
              <summary>{library.folder.skipped.length} {library.folder.skipped.length === 1 ? "file" : "files"} in the folder not included</summary>
              <ul>
                {library.folder.skipped.map((s) => <li key={s.name}><strong>{s.name}</strong> {s.reason}</li>)}
              </ul>
            </details>
          )}
          {library?.unavailable && <p className="note error">The included documents could not be listed. Reload to try again.</p>}
          {included.length > 0 && <h3>Add your own (optional)</h3>}
          <form onSubmit={add}>
            <label htmlFor="text">Paste text</label>
            <textarea id="text" rows={8} value={text} disabled={!!file} onChange={(e) => setText(e.target.value)}
              placeholder={file ? "The chosen file will be used" : "Notes, an article, a policy…"} />
            <label htmlFor="file">Or choose a file (.txt, .md, .pdf or .docx, up to 4 MB)</label>
            <div className="row">
              <input id="file" ref={fileInput} type="file" accept=".txt,.md,.markdown,.pdf,.docx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              {file && <button type="button" className="quiet" onClick={clearFile}>Clear file</button>}
            </div>
            <label htmlFor="title">Title (optional)</label>
            <input id="title" type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
            <p className="hint">Adding a document with the same title replaces the old one.</p>
            <div className="row">
              <button type="submit" disabled={!workspace || adding || (!file && !text.trim())}>
                {adding ? "Adding…" : "Add document"}
              </button>
              <button type="button" className="quiet" disabled={!workspace || adding} onClick={addSample}>
                Use the sample
              </button>
            </div>
          </form>
          <p role="status" className={addNote?.error ? "note error" : "note"}>{addNote?.text}</p>

          {docs.length > 0 && (
            <ul className="doclist">
              {docs.map((d) => (
                <li key={d.docId}>
                  <span>
                    <strong>{d.title}</strong>
                    <small>{d.chunks} {d.chunks === 1 ? "chunk" : "chunks"}</small>
                  </span>
                  <button type="button" className="quiet" aria-label={`Remove ${d.title}`} onClick={() => remove(d)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">This is a public demo with no accounts. Don&apos;t add anything private.</p>
        </section>
      </div>
    </main>
  );
}

function Passage({ text, open }: { text: string; open: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 320;
  const full = expanded || open || !long;
  return (
    <>
      <blockquote>{full ? text : `${text.slice(0, 300).trimEnd()}…`}</blockquote>
      {long && !open && (
        <button type="button" className="quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show the full passage"}
        </button>
      )}
    </>
  );
}

function Stats({ r }: { r: QueryResult }) {
  const t = r.timings;
  const items: [string, string][] = [
    ["Total", seconds(t.total)],
    ["Embed", seconds(t.embed)],
    [`Search (${r.counts.retrieved} found, ${r.counts.afterMmr} kept)`, seconds(t.retrieve)],
    ["Rerank", r.counts.reranked ? seconds(t.rerank) : "skipped"],
    ["LLM", r.usage.model ? seconds(t.llm) : "skipped"],
    ["LLM tokens", `${r.usage.inputTokens.toLocaleString("en")} in, ${r.usage.outputTokens.toLocaleString("en")} out`],
    ["Estimated cost", `$${r.usage.costUsd.toFixed(5)}`],
  ];
  return (
    <dl className="stats">
      {items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}
