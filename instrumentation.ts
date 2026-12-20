/** Next.js calls this once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const folder = process.env.DATA_DIR;
  if (!folder || process.env.VERCEL || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startFolderSync } = await import("./lib/folder-sync.ts");
  void startFolderSync(folder); // runs in the background so the app opens right away
}
