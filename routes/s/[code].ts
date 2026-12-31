import { defineHandler } from "void";

import { getUnlockedFolders } from "#src/server/access/folder-access";
import { readShareTarget, shareDestination } from "#src/server/share/share-links";
import { normalizeShareCode } from "#src/shared/share-code";

// `/s/<code>` is only a stable object reference. The destination is resolved at open time because
// renames, moves and folder locks change it, so the redirect is always a 302 and never cacheable
// by the browser.
export const GET = defineHandler(async (c) => {
  const code = normalizeShareCode(c.req.param("code") ?? "");
  if (!code) return c.notFound();

  const visitor = c.req.header("cf-connecting-ip") ?? "unknown";
  const { success } = await c.env.SHARE_LIMITER.limit({ key: `open:${visitor}` });
  if (!success) {
    c.header("Retry-After", "60");
    return c.json({ error: "too many share requests, try again in a minute" }, 429);
  }

  const target = await readShareTarget(code, c.env);
  if (!target) return c.notFound();

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const destination = await shareDestination(target, unlocked, c.env);

  c.header("Cache-Control", "no-store");
  return c.redirect(destination, 302);
});
