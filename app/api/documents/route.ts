import { AppError, checkWorkspace, errorResponse, rateLimit } from "../../../lib/http.ts";
import { listDocuments, removeDocument } from "../../../lib/rag.ts";

export async function GET(req: Request) {
  try {
    rateLimit(req, "list", 20);
    const workspace = checkWorkspace(new URL(req.url).searchParams.get("workspace"));
    return Response.json({ documents: await listDocuments(workspace) });
  } catch (e) {
    return errorResponse("documents", e);
  }
}

export async function DELETE(req: Request) {
  try {
    rateLimit(req, "delete", 20);
    const body = await req.json().catch(() => null);
    const workspace = checkWorkspace(body?.workspace);
    if (typeof body?.docId !== "string" || !/^[0-9a-f]{16}$/.test(body.docId)) {
      throw new AppError(400, "Invalid document id.");
    }
    await removeDocument(workspace, body.docId);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse("documents", e);
  }
}
