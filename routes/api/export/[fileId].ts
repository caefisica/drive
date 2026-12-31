import { defineHandler } from "void";
import { parseDriveIdx } from "#src/server/platform/config";
import { exportWorkspaceFile } from "#src/server/integrations/google-drive";
import { verifyStreamToken } from "#src/server/access/crypto";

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

  const format = c.req.query("as") === "pdf" ? "pdf" : "office";
  const exported = await exportWorkspaceFile(driveIdx, fileId, c.env, format);
  if (exported.status !== "ok") {
    const { error, status } = FAILURES[exported.status];
    return c.json({ error }, status);
  }

  const disposition = format === "pdf" ? "inline" : "attachment";
  return new Response(exported.body, {
    status: 200,
    headers: {
      "Content-Type": exported.mimeType,
      "Content-Disposition": contentDisposition(disposition, exported.name + exported.extension),
      "Cache-Control": "private, max-age=3600",
    },
  });
});

// A header value holds only Latin-1, so the full name travels percent-encoded (RFC 6266), with
// an ASCII copy for clients that read only `filename`.
function contentDisposition(type: "inline" | "attachment", filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
