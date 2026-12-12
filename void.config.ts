import { defineConfig } from "void/config";

// Inline, so no file has to live at the root, where the catch-all drive page answers every path.
const FAVICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#3b82f6" d="M3 7a2 2 0 0 1 2-2h7l3 3h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

export default defineConfig({
  head: {
    link: [{ rel: "icon", href: `data:image/svg+xml,${encodeURIComponent(FAVICON)}` }],
  },
  worker: {
    compatibility_date: "2026-08-30",
    compatibility_flags: ["nodejs_compat", "nodejs_als"],
  },
  cloudflare: {
    name: "drive",
    // Stated so a deploy can republish them after a secret change made outside Void, which leaves
    // a deployment without Void's record of them.
    workers_dev: true,
    preview_urls: true,
    routes: [],
    // Password guesses per visitor, folder and minute. Each guess costs a PBKDF2 hash.
    ratelimits: [
      { name: "UNLOCK_LIMITER", namespace_id: "1001", simple: { limit: 10, period: 60 } },
    ],
  },
});
