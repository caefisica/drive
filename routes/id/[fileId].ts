import { defineHandler } from "void";

import { fileLink, isDriveId } from "#src/server/catalog/file-link";
import { getUnlockedFolders } from "#src/server/access/folder-access";

// A stable link to a Drive ID. A rename or a move changes the browse path, not this link.
export const GET = defineHandler(async (c) => {
  const fileId = c.req.param("fileId") ?? "";
  if (!isDriveId(fileId)) return c.json({ error: "not a Drive file ID" }, 404);

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  return c.redirect(await fileLink(fileId, unlocked, c.env), 302);
});
