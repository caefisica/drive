import { defineConfig } from "void/config";

// Inline, so no file has to live at the root, where the catch-all drive page answers every path.
const FAVICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#3b82f6" d="M3 7a2 2 0 0 1 2-2h7l3 3h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

// Runs before first paint, so a light theme never flashes dark. The saved choice wins over the
// system setting. pages/layout.vue reads the result from the root's data-theme.
const THEME_SCRIPT =
  'try{var t=localStorage.getItem("theme")||(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark");document.documentElement.dataset.theme=t}catch(e){}';

export default defineConfig({
  head: {
    titleTemplate: "%s | Drive de @caefisica",
    htmlAttrs: { lang: "es" },
    meta: [
      { charset: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
    ],
    link: [{ rel: "icon", href: `data:image/svg+xml,${encodeURIComponent(FAVICON)}` }],
    script: [{ innerHTML: THEME_SCRIPT }],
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
    observability: { enabled: true, redact_query_string: true, issues: { enabled: true } },
    // Password guesses per visitor, folder and minute. Each guess costs a PBKDF2 hash. A short-link
    // open or create is limited per visitor and action; invented codes otherwise turn into D1 lookups.
    ratelimits: [
      { name: "UNLOCK_LIMITER", namespace_id: "1001", simple: { limit: 10, period: 60 } },
      { name: "SHARE_LIMITER", namespace_id: "1002", simple: { limit: 30, period: 60 } },
    ],
  },
});
