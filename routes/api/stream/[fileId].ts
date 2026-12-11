import { defineHandler } from "void";
import { parseDriveIdx } from "#src/config";
import { fetchFileMedia } from "#src/integrations/google-drive";
import { verifyStreamToken } from "#src/services/crypto";

const PASSED_HEADERS = ["Content-Type", "Content-Length", "Content-Range", "Last-Modified", "ETag"];

export const GET = defineHandler(async (c) => {
  const fileId = c.req.param("fileId");
  if (!fileId) return c.json({ error: "not found" }, 404);
  const driveIdx = parseDriveIdx(c.req.query("d"));
  if (driveIdx === null) return c.json({ error: "d must be a non-negative integer" }, 400);
  const token = c.req.query("t") ?? "";

  if (!(await verifyStreamToken(token, fileId, driveIdx, c.env.STREAM_SECRET))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const upstream = await fetchFileMedia(driveIdx, fileId, c.env, c.req.header("Range"));

  const headers = new Headers();
  for (const key of PASSED_HEADERS) {
    const val = upstream.headers.get(key);
    if (val) headers.set(key, val);
  }
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=3600");

  return new Response(upstream.body, { status: upstream.status, headers });
});
