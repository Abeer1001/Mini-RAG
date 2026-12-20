# Ask your documents

A small RAG app (Track B). Paste text or upload a file (.txt, .md, .pdf or .docx), ask a question, and get an answer with numbered citations that link to the passages it came from.

- **Live URL:** https://mini-rag-2ytk.vercel.app
- **Resume:** https://drive.google.com/file/d/1iYqaXaP2_gYCT7ZBR91e11soJX2QlnNG/view

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Documents, question, answer, sources]
  end
  subgraph Next.js on Vercel
    I["/api/ingest"]
    Q["/api/query"]
  end
  subgraph Pinecone
    E[llama-text-embed-v2]
    V[(Serverless index)]
    R[bge-reranker-v2-m3]
  end
  G[Groq: gpt-oss-120b, then gpt-oss-20b]

  UI -- text or file --> I
  I -- "1. chunks" --> E
  I -- "2. upsert" --> V
  UI -- question --> Q
  Q -- "1. embed" --> E
  Q -- "2. top 20, MMR to 10" --> V
  Q -- "3. rerank, keep 4" --> R
  Q -- "4. grounded answer" --> G
  Q -- answer, citations, timings, cost --> UI
```

All provider calls happen on the server. The browser never receives an API key.

## Quick start

Needs Node 22.18 or later, a [Pinecone](https://app.pinecone.io) key and a [Groq](https://console.groq.com/keys) key. Both have free plans.

```bash
npm install
cp .env.example .env.local   # fill in the two keys
npm run dev                  # http://localhost:3000
```

The Pinecone index is created the first time a document is added.

| Command | What it does |
|---|---|
| `npm test` | Unit tests for chunking, MMR and citations |
| `npm run eval` | Runs the gold set against `BASE_URL` (default `http://localhost:3000`) |
| `npm run load -- data` | Adds every file in a folder to the app at `BASE_URL` and prints a link that opens them |
| `npm run mock` | Local stand-in for both providers, for testing without keys (see `.env.example`) |

To deploy, import the repo in Vercel, add `PINECONE_API_KEY` and `GROQ_API_KEY` as environment variables, and deploy. `/api/health` shows whether both keys are set.

### Built-in library

Visitors can ask questions without uploading anything. Load a folder with `npm run load -- data`, then set `DEFAULT_WORKSPACE` to the ID it prints. Every question searches that library together with the visitor's own documents. The ID stays on the server, but the answers and sources show the text, so only load documents that every visitor may read.

On your own computer, also set `DATA_DIR=data` to keep the library in step with that folder. While the app runs, files you add or change are loaded and files you remove are deleted, and changes made while it was off are picked up at the next start. When two files have nearly the same text (80% or more of their five-word phrases in common), only the newest is kept. The page lists every file that was left out and why. An empty folder changes nothing, so the library cannot be wiped by accident. Documents loaded into that workspace in any other way are removed, because the folder decides what is in it.

## Index configuration

| Setting | Value |
|---|---|
| Database | Pinecone serverless, AWS `us-east-1` |
| Index | `rag-citations` (`PINECONE_INDEX`) |
| Namespace | `documents` |
| Dimensions | 1024 |
| Metric | cosine |
| Embedding model | `llama-text-embed-v2`, with `passage` input for chunks and `query` for questions |

**Record ID:** `{workspace}#{doc_id}#{position}`

**Metadata:**

| Field | Meaning |
|---|---|
| `workspace` | Random ID kept in the browser. Every search filters on it, plus the built-in library if one is set |
| `doc_id` | Hash of the title |
| `content_hash` | Hash of the full text |
| `source` | File name, or `pasted text` |
| `title`, `section` | Document title, and the Markdown headings the chunk covers |
| `position`, `total_chunks` | Chunk number and count |
| `char_start`, `char_end` | Where the chunk sits in the source text |
| `text` | The chunk itself |

**Upsert strategy:** IDs are deterministic, so adding a document with the same title overwrites its chunks. Chunks left over from a longer earlier version are then deleted. Vectors are sent in batches of 50. Pinecone is eventually consistent, so the app waits up to about 12 seconds until the new chunks can be found.

## Chunking

| Setting | Value |
|---|---|
| Size | Up to 800 tokens |
| Overlap | Up to 100 tokens (12.5%), in whole sentences |
| Boundaries | Sentences. A Markdown heading also starts a new chunk once the current one has 150 tokens |

The reranker reads at most 1,024 tokens of question and chunk together, so larger chunks would be cut off before scoring. Chunks that end at a heading do not overlap. Tokens are counted with `gpt-tokenizer`, which is close to, but not the same as, the tokenizers Pinecone uses.

The title and section are added to each chunk before embedding, but not to the stored text.

## Retriever and reranker

1. **Vector search:** the 20 nearest chunks in the workspace.
2. **MMR:** keeps 10, with lambda 0.7, to drop near-duplicates.
3. **Rerank:** `bge-reranker-v2-m3` scores those 10 and the best 4 go to the LLM.
4. **No-answer check:** if every reranker score is below 0.001, the app says it found nothing and skips the LLM. Otherwise the LLM can still reply that the sources do not contain the answer.

Citations that point at a source that does not exist are removed. An answer with no citation is shown with a warning. All settings are in [`lib/config.ts`](lib/config.ts).

## Providers

| Job | Provider and model | List price used for estimates |
|---|---|---|
| Embeddings | Pinecone `llama-text-embed-v2` | $0.16 per 1M tokens |
| Reranking | Pinecone `bge-reranker-v2-m3` | $2 per 1,000 requests |
| Answers | Groq `openai/gpt-oss-120b` | $0.33 in, $0.71 out per 1M tokens |
| Answers when rate limited | Groq `openai/gpt-oss-20b` | $0.17 in, $0.36 out per 1M tokens |

The cost shown in the app is an estimate at list price. Usage inside the free plans costs nothing.

## Evaluation

[`eval/gold.json`](eval/gold.json) has five question and answer pairs about [`public/sample.md`](public/sample.md), plus one question the document cannot answer. `npm run eval` adds the sample to a new workspace, asks all six, removes the sample, and writes `eval/results.md`. It reports:

- **Success rate:** the answer contains the expected facts, or the app correctly declines.
- **Retrieval recall@4:** the passage with the evidence is among the four sources.
- **Citation precision and recall:** the share of citations that point at the evidence passage, and how often that passage is cited.

**Results** (20 December 2026, real Pinecone and Groq, app running locally, full output in [`eval/results.md`](eval/results.md)):

| Metric | Value |
|---|---|
| Correct answers | 5 of 5 |
| Correct refusals | 1 of 1 |
| Retrieval recall@4 | 1.00 |
| Citation precision | 1.00 |
| Citation recall | 1.00 |

Each question took about 2 to 2.5 seconds. The no-answer cutoff was lowered from 0.005 to 0.001 after a first run, because one correct passage scored only 0.02.

This is a smoke test. The sample makes only 8 chunks, so vector search returns all of them and the reranker does the real selection. Six questions on one short document cannot show how well the app does on other material.

## Remarks

**Limits**

- Pinecone's free plan allows 500 reranks a month. After that the app keeps answering in vector-search order and says so.
- Groq's free limits are low (its docs list 8,000 tokens a minute and 100 requests a day for each model). Long documents can use most of a minute's allowance in one question, so the app switches to the second model when the first is limited.
- Vercel limits request bodies to 4.5 MB, so files are capped at 4 MB and text at 200,000 characters.
- Scanned PDFs and images are not supported, because there is no OCR. Text inside pictures in a PDF or Word file is also skipped.

**Trade-offs**

- There are no accounts. The workspace ID separates visitors' documents, but anyone who has the ID can read them, so private text does not belong in the demo.
- Workspaces share one namespace and are separated by a filter, because the free plan allows only 100 namespaces.
- The rate limit of 10 requests a minute per IP is held in memory, so it is approximate across server instances.
- Pinecone handles storage, embeddings and reranking. That means one key and less setup, but also one point of failure.
- The app calls the provider APIs directly instead of using a RAG framework, which keeps each step easy to follow.

**Next steps**

- Add keyword search alongside vectors, for names and codes.
- Stream the answer.
- Add accounts and delete old demo data automatically.
- Build a larger gold set from several documents, and use it to tune the thresholds.

## Credits

Built with Next.js, React, [gpt-tokenizer](https://github.com/niieani/gpt-tokenizer), [unpdf](https://github.com/unjs/unpdf) and [mammoth](https://github.com/mwilliamson/mammoth.js). No starter template was used. The code was written with help from Claude Code.
