import { defineConfig } from "void/config";

export default defineConfig({
  head: {
    link: [{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }],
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
