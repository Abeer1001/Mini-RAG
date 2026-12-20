import { MAX_FILE_BYTES, MAX_TEXT_CHARS } from "../../../lib/config.ts";
import { AppError, checkWorkspace, errorResponse, rateLimit } from "../../../lib/http.ts";
import { ingest } from "../../../lib/rag.ts";

export const maxDuration = 60;

async function readFile(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new AppError(413, "That file is over 4 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.pdf$/i.test(file.name)) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    let text: string;
    try {
      const pages = await extractText(await getDocumentProxy(bytes), { mergePages: false });
      text = pages.text.join("\n\n");
    } catch {
      throw new AppError(422, "That PDF could not be read. It may be damaged or password protected.");
    }
    if (!text.trim()) throw new AppError(422, "That PDF has no selectable text. Scanned pages are not supported.");
    return text;
  }
  if (/\.docx$/i.test(file.name)) {
    const { default: mammoth } = await import("mammoth");
    let text: string;
    try {
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } catch {
      throw new AppError(422, "That Word file could not be read. It may be damaged or password protected.");
    }
    if (!text.trim()) throw new AppError(422, "That Word file has no text in it.");
    return text;
  }
  if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new AppError(415, "Use a .txt, .md, .pdf or .docx file.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AppError(422, "That file is not UTF-8 text.");
  }
}

export async function POST(req: Request) {
  try {
    rateLimit(req, "ingest", 10);
    const form = await req.formData().catch(() => {
      throw new AppError(400, "Send the document as form data.");
    });
    const workspace = checkWorkspace(form.get("workspace"));
    const file = form.get("file");
    const isFile = file instanceof File && file.size > 0;
    const text = isFile ? await readFile(file) : String(form.get("text") ?? "");
    if (!text.trim()) throw new AppError(400, "Paste some text or choose a file.");
    if (text.length > MAX_TEXT_CHARS) {
      throw new AppError(413, `That is ${text.length.toLocaleString("en")} characters. The limit is ${MAX_TEXT_CHARS.toLocaleString("en")}.`);
    }
    const title = (String(form.get("title") ?? "").trim() || (isFile ? file.name : "")).slice(0, 120);
    const source = isFile ? file.name.slice(0, 200) : "pasted text";
    return Response.json(await ingest(workspace, { text, title, source }));
  } catch (e) {
    return errorResponse("ingest", e);
  }
}
