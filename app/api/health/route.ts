export const dynamic = "force-dynamic";

/** Says which keys are set, never their values. */
export function GET() {
  const pinecone = Boolean(process.env.PINECONE_API_KEY);
  const groq = Boolean(process.env.GROQ_API_KEY);
  return Response.json({ ok: pinecone && groq, configured: { pinecone, groq } });
}
