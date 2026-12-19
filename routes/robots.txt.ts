import { defineHandler } from "void";

// Each crawl of a folder page reads its rows from D1. In December 2026 GPTBot and ClaudeBot made
// most of the site's 28,000 daily requests, and drive-db reached 4M of the account's 5M daily row
// reads, so Cloudflare mailed a usage warning every day. These crawlers honor robots.txt.
// Search engines stay allowed, except for the API.
const AI_CRAWLERS = [
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "anthropic-ai",
  "CCBot",
  "Google-Extended",
  "PerplexityBot",
  "Bytespider",
  "Amazonbot",
  "Applebot-Extended",
  "meta-externalagent",
];

const ROBOTS = [
  ...AI_CRAWLERS.map((agent) => `User-agent: ${agent}`),
  "Disallow: /",
  "",
  "User-agent: *",
  "Disallow: /api/",
  "",
].join("\n");

export const GET = defineHandler(
  () =>
    new Response(ROBOTS, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    }),
);
