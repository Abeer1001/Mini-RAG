// Keeps the built-in library in step with a local folder (DATA_DIR): new and changed
// files are added, and files that were removed are deleted. For running the app on
// your own computer; hosts like Vercel have no folder to watch.
import { watch } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { extractFileText } from "./files.ts";
import { AppError, libraryWorkspace, log } from "./http.ts";
import { firstChunks } from "./pinecone.ts";
import { docIdFor, ingest, normalizeText, removeDocument, textHash } from "./rag.ts";

const MAX_CHARS = 1_000_000;
const SAME_DOCUMENT = 0.8;

export interface FolderStatus {
  busy: boolean;
  skipped: { name: string; reason: string }[];
}
// Next.js bundles this file separately for routes, so share the status globally.
const shared = globalThis as typeof globalThis & { folderSync?: FolderStatus };
export const folderStatus = (): FolderStatus | null => shared.folderSync ?? null;

export interface FolderFile {
  name: string;
  modified: number;
  text: string;
}

function shingles(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const set = new Set<string>();
  for (let i = 0; i + 5 <= words.length; i++) set.add(words.slice(i, i + 5).join(" "));
  return set;
}

function similarity(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const s of a) if (b.has(s)) both++;
  const all = a.size + b.size - both;
  return all ? both / all : 0;
}

/** Keep one file per document: when two are nearly the same text, the newest wins. */
export function pickNewest(files: FolderFile[]): { keep: FolderFile[]; skipped: FolderStatus["skipped"] } {
  const keep: { file: FolderFile; set: Set<string> }[] = [];
  const skipped: FolderStatus["skipped"] = [];
  const sorted = [...files].sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
  for (const file of sorted) {
    const set = shingles(file.text);
    const twin = keep.find((k) => k.file.text === file.text || similarity(k.set, set) >= SAME_DOCUMENT);
    if (twin) skipped.push({ name: file.name, reason: `Nearly the same text as ${twin.file.name}, which is newer.` });
    else keep.push({ file, set });
  }
  return { keep: keep.map((k) => k.file), skipped };
}

export async function startFolderSync(folder: string) {
  const root = resolve(/* turbopackIgnore: true */ process.cwd(), folder);
  const status: FolderStatus = (shared.folderSync = { busy: true, skipped: [] });
  const cache = new Map<string, { stamp: string; text?: string; reason?: string }>();
  let loaded: Map<string, string> | undefined; // title -> content hash in the vector DB
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };

  /** Returns true if something should be tried again soon. */
  async function sync(): Promise<boolean> {
    const workspace = libraryWorkspace();
    if (!workspace) throw new AppError(503, "DATA_DIR needs DEFAULT_WORKSPACE to be set as well.");
    loaded ??= new Map((await firstChunks(workspace)).map((m) => [m.title, m.content_hash]));

    let retry = false;
    const files: FolderFile[] = [];
    const skipped: FolderStatus["skipped"] = [];
    const present = new Set<string>();
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || /^(\.|~\$)|\.(tmp|crdownload|part)$/i.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      const name = path.slice(root.length + 1).replaceAll("\\", "/").slice(0, 120);
      present.add(name);
      try {
        const info = await stat(path);
        const stamp = `${info.size}:${info.mtimeMs}`;
        let item = cache.get(name);
        if (item?.stamp !== stamp) {
          item = { stamp };
          const bytes = new Uint8Array(await readFile(path));
          try {
            item.text = normalizeText(await extractFileText(name, bytes));
            if (item.text.length > MAX_CHARS) throw new AppError(413, "That file has over 1,000,000 characters of text.");
          } catch (e) {
            if (!(e instanceof AppError)) throw e;
            item = { stamp, reason: e.message };
          }
          cache.set(name, item);
        }
        if (item.text !== undefined) files.push({ name, modified: info.mtimeMs, text: item.text });
        else skipped.push({ name, reason: item.reason ?? "Could not be read." });
      } catch (e) {
        // Usually a file that is still being copied or is open in another program.
        retry = true;
        skipped.push({ name, reason: "Could not be opened yet. Trying again." });
        log("folder_file_busy", { message: String(e) });
      }
    }

    const picked = pickNewest(files);
    status.skipped = [...skipped, ...picked.skipped].sort((a, b) => a.name.localeCompare(b.name));
    const counts = { added: 0, removed: 0 };
    for (const file of picked.keep) {
      const hash = textHash(file.text);
      if (loaded.get(file.name) === hash) continue;
      await ingest(workspace, { text: file.text, title: file.name, source: file.name });
      loaded.set(file.name, hash);
      counts.added++;
    }
    // An empty folder is more likely a mistake than a wish to delete everything.
    if (present.size) {
      const wanted = new Set(picked.keep.map((f) => f.name));
      // A file that is present but unreadable right now keeps its last good version.
      const unreadable = new Set(skipped.map((s) => s.name));
      for (const title of [...loaded.keys()]) {
        if (wanted.has(title) || (present.has(title) && unreadable.has(title))) continue;
        await removeDocument(workspace, docIdFor(title));
        loaded.delete(title);
        counts.removed++;
      }
    }
    log("folder_sync", { files: present.size, inLibrary: loaded.size, skipped: status.skipped.length, ...counts });
    return retry;
  }

  async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    status.busy = true;
    let retryIn = 0;
    try {
      if (await sync()) retryIn = 5_000;
    } catch (e) {
      log("folder_sync_failed", { message: String(e) });
      retryIn = 60_000;
    }
    running = false;
    status.busy = false;
    if (again) {
      again = false;
      schedule(500);
    } else if (retryIn) schedule(retryIn);
  }

  try {
    // Copying one file fires many events, so wait until the folder goes quiet.
    watch(root, { recursive: true }, () => schedule(1_500)).on("error", (e) =>
      log("folder_watch_failed", { message: String(e) }));
  } catch (e) {
    status.busy = false;
    log("folder_watch_failed", { message: String(e) });
    return;
  }
  await run();
}
