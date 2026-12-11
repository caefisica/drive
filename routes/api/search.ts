import { defineHandler } from "void";

import { getDrives, parseDriveIdx } from "#src/config";
import { getUnlockedFolders } from "#src/services/folder-access";
import { searchIndex } from "#src/services/search";

export const GET = defineHandler(async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  const driveIdxParam = c.req.query("d");

  if (!q) {
    return c.json({ error: "q is required" }, 400);
  }

  let driveIdx: number | undefined;

  if (driveIdxParam !== undefined) {
    const parsed = parseDriveIdx(driveIdxParam);

    if (parsed === null) {
      return c.json({ error: "d must be a non-negative integer" }, 400);
    }

    driveIdx = parsed;
  }

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const hits = await searchIndex(q, driveIdx, unlocked, c.env);
  const drives = getDrives(c.env);

  const rows = hits
    .map((hit) => {
      const driveName = drives[hit.driveIdx]?.name ?? `drive ${hit.driveIdx}`;

      return `<li><a href="${escapeHtml(hit.url)}">${escapeHtml(hit.name)}</a> <small>${escapeHtml(driveName)}</small></li>`;
    })
    .join("\n");

  return c.html(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>search: ${escapeHtml(q)}</title></head>
<body>
<h1>results for "${escapeHtml(q)}"</h1>
${hits.length === 0 ? "<p>no results</p>" : `<ul>${rows}</ul>`}
<p><a href="/">← back</a></p>
</body>
</html>`);
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
