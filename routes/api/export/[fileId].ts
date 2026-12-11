import { defineHandler } from "void";
import { parseDriveIdx } from "#src/config";
import { exportWorkspaceFile } from "#src/integrations/google-drive";
import { verifyStreamToken } from "#src/services/crypto";

const FAILURES = {
  "not-found": { error: "file not found", status: 404 },
  "not-exportable": { error: "not exportable", status: 400 },
  failed: { error: "export failed", status: 502 },
} as const;

export const GET = defineHandler(async (c) => {
  const fileId = c.req.param("fileId");
  if (!fileId) return c.json({ error: "not found" }, 404);
  const driveIdx = parseDriveIdx(c.req.query("d"));
  if (driveIdx === null) return c.json({ error: "d must be a non-negative integer" }, 400);
  const token = c.req.query("t") ?? "";

  if (!(await verifyStreamToken(token, fileId, driveIdx, c.env.STREAM_SECRET))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const exported = await exportWorkspaceFile(driveIdx, fileId, c.env);
  if (exported.status !== "ok") {
    const { error, status } = FAILURES[exported.status];
    return c.json({ error }, status);
  }

  return new Response(exported.body, {
    status: 200,
    headers: {
      "Content-Type": exported.mimeType,
      "Content-Disposition": `attachment; filename="${exported.name}${exported.extension}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
});
