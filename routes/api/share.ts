import { defineHandler } from "void";

import { isDriveIdx } from "#src/server/platform/config";
import { isDriveId, findFile } from "#src/server/catalog/file-link";
import { getUnlockedFolders } from "#src/server/access/folder-access";
import { createShareLink } from "#src/server/share/share-links";

// First share of an indexed object. The object id alone is not enough: file IDs are unique only
// within a drive. Existence, reachability and folder locks are checked against the index before a
// code is written, so the endpoint cannot mint links to objects the visitor cannot open.
export const POST = defineHandler(async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    driveIdx?: unknown;
    fileId?: unknown;
  } | null;

  if (!isDriveIdx(body?.driveIdx) || typeof body.fileId !== "string" || !isDriveId(body.fileId)) {
    return c.json({ error: "invalid request" }, 400);
  }

  const visitor = c.req.header("cf-connecting-ip") ?? "unknown";
  const { success } = await c.env.SHARE_LIMITER.limit({ key: `create:${visitor}` });
  if (!success) {
    c.header("Retry-After", "60");
    return c.json({ error: "too many share requests, try again in a minute" }, 429);
  }

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const found = await findFile(body.fileId, unlocked, c.env, body.driveIdx);
  if (!found) return c.json({ error: "file not found" }, 404);

  const link = await createShareLink(body.driveIdx, body.fileId, c.env);
  c.header("Cache-Control", "no-store");
  return c.json({ code: link.code }, link.created ? 201 : 200);
});
