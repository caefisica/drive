import { defineHandler } from "void";
import type { InferProps } from "void";

import { getDrives } from "#src/config";
import { getUnlockedFolders } from "#src/services/folder-access";
import { parseSearchRequest, searchIndex } from "#src/services/search";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  const request = parseSearchRequest(q, c.req.query("d"));
  if ("error" in request) return { q, error: request.error, hits: [] };

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const drives = getDrives(c.env);
  const hits = (await searchIndex(request, unlocked, c.env)).map((hit) => ({
    ...hit,
    driveName: drives[hit.driveIdx]?.name ?? `drive ${hit.driveIdx}`,
  }));

  return { q, error: null, hits };
});
