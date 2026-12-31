import { defineMiddleware } from "void";

// The dev server sends every path to the worker first, and the catch-all page would answer Vite's
// module paths (/pages/index.vue, /src/client/browse/BrowsePage.vue) with its 404 page, so the
// client never hydrates.
// In dev, ASSETS falls through to Vite, which serves them. A built app has no such files, so the
// page renders as before. No drive URL starts with these directories: drives start with an index.
const MODULE_PATH = /^\/(?:pages|src)\//;

export default defineMiddleware(async (c, next) => {
  if (MODULE_PATH.test(c.req.path)) {
    const file = await c.env.ASSETS.fetch(c.req.raw);
    if (file.status !== 404) return file;
  }
  await next();
});
