import { AppError } from "./http.ts";

/** Read the text out of a .txt, .md, .pdf or .docx file. */
export async function extractFileText(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (/\.pdf$/i.test(name)) {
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
  if (/\.docx$/i.test(name)) {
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
  if (!/\.(txt|md|markdown)$/i.test(name)) throw new AppError(415, "Use a .txt, .md, .pdf or .docx file.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AppError(422, "That file is not UTF-8 text.");
  }
  if (!text.trim()) throw new AppError(400, "That file is empty.");
  return text;
}
