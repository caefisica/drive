import { defineConfig } from "void/config";

export default defineConfig({
  worker: {
    compatibility_date: "2026-08-30",
    compatibility_flags: ["nodejs_compat", "nodejs_als"],
  },
  cloudflare: {
    name: "drive",
    // Password guesses per visitor, folder and minute. Each guess costs a PBKDF2 hash.
    ratelimits: [
      { name: "UNLOCK_LIMITER", namespace_id: "1001", simple: { limit: 10, period: 60 } },
    ],
  },
});
