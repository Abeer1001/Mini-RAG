import { MAX_QUESTION_CHARS } from "../../../lib/config.ts";
import { AppError, checkWorkspace, errorResponse, libraryWorkspace, rateLimit } from "../../../lib/http.ts";
import { answerQuestion } from "../../../lib/rag.ts";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    rateLimit(req, "query", 10);
    const body = await req.json().catch(() => null);
    const workspace = checkWorkspace(body?.workspace);
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    if (!question) throw new AppError(400, "Type a question first.");
    if (question.length > MAX_QUESTION_CHARS) {
      throw new AppError(400, `Keep the question under ${MAX_QUESTION_CHARS} characters.`);
    }
    // The eval sends library: false so that only its own document is searched.
    const library = body.library === false ? null : libraryWorkspace();
    return Response.json(await answerQuestion(library && library !== workspace ? [workspace, library] : [workspace], question));
  } catch (e) {
    return errorResponse("query", e);
  }
}
