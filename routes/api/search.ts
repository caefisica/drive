import { defineHandler } from "void";

import { getUnlockedFolders } from "#src/services/folder-access";
import { parseSearchRequest, searchIndex } from "#src/services/search";

export const GET = defineHandler(async (c) => {
  const request = parseSearchRequest(c.req.query("q"), c.req.query("d"));
  if ("error" in request) return c.json({ error: request.error }, 400);

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  return c.json({ hits: await searchIndex(request, unlocked, c.env) });
});
