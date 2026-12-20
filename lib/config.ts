export const EMBED_MODEL = "llama-text-embed-v2";
export const EMBED_DIM = 1024;
export const EMBED_BATCH = 96; // provider maximum per request
export const RERANK_MODEL = "bge-reranker-v2-m3";
export const NAMESPACE = "documents";

// The reranker reads at most 1,024 tokens of query + chunk, so 800 leaves room
// for the query and for tokenizer differences.
export const CHUNK_TOKENS = 800;
export const CHUNK_OVERLAP = 100;
// A heading starts a new chunk only once the current chunk is at least this big.
export const CHUNK_MIN_AT_HEADING = 150;

export const TOP_K = 20; // candidates from the vector DB
export const MMR_K = 10; // kept after MMR, sent to the reranker
export const MMR_LAMBDA = 0.7; // 1 = relevance only, 0 = diversity only
export const RERANK_TOP_N = 4; // sources given to the LLM
// Below this for every chunk: no answer. Kept low because good matches can score
// near 0.02; above it the LLM decides whether the sources hold the answer.
export const MIN_RERANK_SCORE = 0.001;

export const MAX_FILE_BYTES = 4_000_000; // Vercel caps request bodies at 4.5 MB
export const MAX_TEXT_CHARS = 200_000;
export const MAX_QUESTION_CHARS = 500;

// USD list prices, checked December 2026.
export const PRICE_EMBED_PER_M = 0.16;
export const PRICE_RERANK_PER_REQUEST = 0.002;
export const PRICE_LLM_PER_M: Record<string, { input: number; output: number }> = {
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
  "openai/gpt-oss-20b": { input: 0.17, output: 0.36 },
};

export const env = {
  get pineconeUrl() { return process.env.PINECONE_API_URL || "https://api.pinecone.io"; },
  get pineconeIndex() { return process.env.PINECONE_INDEX || "rag-citations"; },
  get groqUrl() { return process.env.GROQ_API_URL || "https://api.groq.com/openai/v1"; },
  get groqModel() { return process.env.GROQ_MODEL || "openai/gpt-oss-120b"; },
  get groqFallback() { return process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-20b"; },
};
