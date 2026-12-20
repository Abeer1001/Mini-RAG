import { libraryWorkspace, log, rateLimit, errorResponse } from "../../../lib/http.ts";
import { folderStatus } from "../../../lib/folder-sync.ts";
import { listDocuments } from "../../../lib/rag.ts";

export const dynamic = "force-dynamic";

/** Lists the built-in documents. The library's workspace id is never sent to the browser. */
export async function GET(req: Request) {
  try {
    rateLimit(req, "library", 30);
  } catch (e) {
    return errorResponse("library", e);
  }
  const folder = folderStatus(); // only when the app runs next to a data folder
  try {
    const workspace = libraryWorkspace();
    return Response.json({ documents: workspace ? await listDocuments(workspace) : [], unavailable: false, folder });
  } catch (e) {
    // The page still works without this list, so report the problem instead of failing.
    log("library_failed", { message: String(e) });
    return Response.json({ documents: [], unavailable: true, folder });
  }
}
