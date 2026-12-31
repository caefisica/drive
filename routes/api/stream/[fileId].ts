import { defineHandler } from "void";
import { parseDriveIdx } from "#src/server/platform/config";
import { verifyStreamToken } from "#src/server/access/crypto";
import { streamMedia } from "#src/server/media/media-stream";

export const GET = defineHandler(async (c) => {
  const fileId = c.req.param("fileId");
  if (!fileId) return c.json({ error: "not found" }, 404);
  const driveIdx = parseDriveIdx(c.req.query("d"));
  if (driveIdx === null) return c.json({ error: "d must be a non-negative integer" }, 400);
  const token = c.req.query("t") ?? "";

  if (!(await verifyStreamToken(token, fileId, driveIdx, c.env.STREAM_SECRET))) {
    return c.json({ error: "forbidden" }, 403);
  }

  return streamMedia(driveIdx, fileId, c.req.header("Range"), c.env);
});
