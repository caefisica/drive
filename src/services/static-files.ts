// An app with pages runs the Worker first for every path, and the root catch-all page claims every
// path that is not a drive. Built files and public/ files therefore reach the page loader, which
// serves them from the asset store.

const HASHED_DIR = "/assets/";

/** The file the asset store holds at the request's path, or a JSON 404 when it holds none. */
export async function serveStaticFile(
  request: Request,
  assets: { fetch(request: Request): Promise<Response> },
): Promise<Response> {
  const file = await assets.fetch(request);
  if (file.status === 404) return Response.json({ error: "not found" }, { status: 404 });
  if (!new URL(request.url).pathname.startsWith(HASHED_DIR)) return file;

  // Vite names every file under /assets/ by its content hash.
  const headers = new Headers(file.headers);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  return new Response(file.body, { status: file.status, statusText: file.statusText, headers });
}
