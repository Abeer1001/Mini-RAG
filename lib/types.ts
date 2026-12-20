export interface Source {
  n: number;
  title: string;
  source: string;
  section: string;
  position: number;
  totalChunks: number;
  charStart: number;
  charEnd: number;
  text: string;
  vectorScore: number;
  rerankScore: number | null;
}

export interface QueryResult {
  answer: string;
  answered: boolean;
  cited: number[];
  sources: Source[];
  warnings: string[];
  timings: { embed: number; retrieve: number; rerank: number; llm: number; total: number };
  counts: { retrieved: number; afterMmr: number; reranked: number };
  usage: { embedTokens: number; inputTokens: number; outputTokens: number; costUsd: number; model: string | null };
}

export interface Doc {
  docId: string;
  title: string;
  chunks: number;
}

export interface Library {
  documents: Doc[];
  unavailable: boolean;
  folder: { busy: boolean; skipped: { name: string; reason: string }[] } | null;
}

export interface IngestResult {
  docId: string;
  title: string;
  chunks: number;
  searchable: boolean;
  ms: number;
  usage: { embedTokens: number; costUsd: number };
}
