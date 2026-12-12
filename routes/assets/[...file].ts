import { defineHandler } from "void";

// Drives live at the root of the URL space, so the catch-all page matches every path, and Void
// gives a matched route no way to fall through to the asset store. This route owns the built files
// instead. Vite names each one by its content hash, so a browser may keep it forever.
export const GET = defineHandler(async (c) => {
  const file = await c.env.ASSETS.fetch(c.req.raw);
  if (file.status === 404) return c.json({ error: "not found" }, 404);

  const headers = new Headers(file.headers);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  return new Response(file.body, { status: file.status, statusText: file.statusText, headers });
});
