import { defineHandler } from "void";
import type { InferProps } from "void";

import { getDrives, parseDriveIdx, summarizeDrive } from "#src/config";
import { getFileKind } from "#src/file-kind";
import { isWorkspaceFile, WORKSPACE_EXTENSION } from "#src/integrations/google-drive";
import { signStreamToken } from "#src/services/crypto";
import { checkFolderPassword, getUnlockedFolders } from "#src/services/folder-access";
import { notCrawledResponse, readPath } from "#src/services/listing";
import { renderPreview } from "#src/services/preview";

export type Props = InferProps<typeof loader>;

function parsePath(
  raw: string,
): { driveIdx: number; segments: string[]; isDirectory: boolean } | null {
  const cleaned = raw.replace(/^\//, "");
  const parts = cleaned.split("/").filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  const driveIdx = parseDriveIdx(parts[0]);

  if (driveIdx === null) {
    return null;
  }

  const segments = parts.slice(1).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });

  const isDirectory = raw.endsWith("/") || segments.length === 0;

  return { driveIdx, segments, isDirectory };
}

export const loader = defineHandler(async (c) => {
  const raw = c.req.param("path") ?? "";
  const parsed = parsePath(raw);

  if (!parsed) {
    return c.json({ error: "not found" }, 404);
  }

  const { driveIdx, segments, isDirectory } = parsed;
  const drives = getDrives(c.env);
  const drive = drives[driveIdx];

  if (!drive) {
    return c.json({ error: "drive not found" }, 404);
  }

  const publicDrives = drives.map(summarizeDrive);
  const publicDrive = summarizeDrive(drive);

  const resolved = await readPath(driveIdx, segments, c.env, { list: isDirectory });

  if (resolved.status === "not-crawled") {
    return notCrawledResponse();
  }

  if (resolved.status === "not-found") {
    return c.json({ error: "not found" }, 404);
  }

  const { ids, finalId, item: file, listing } = resolved;
  const unlockedFolders = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const locked = await checkFolderPassword(driveIdx, ids, unlockedFolders, c.env);

  if (locked) {
    return {
      type: "locked" as const,
      driveIdx,
      folderId: locked.folderId,
      path: raw,
      drives: publicDrives,
      drive: publicDrive,
      segments,
    };
  }

  // A path of no segment, the only one with no item, is always a directory, so it has a listing.
  if (listing || !file) {
    const items = (listing ?? []).map((file) => ({
      ...file,
      kind: getFileKind(file.mimeType),
    }));

    return {
      type: "directory" as const,
      drives: publicDrives,
      driveIdx,
      drive: publicDrive,
      path: raw,
      segments,
      items,
    };
  }

  const kind = getFileKind(file.mimeType);
  const streamToken = await signStreamToken(finalId, driveIdx, c.env.STREAM_SECRET);

  const streamUrl =
    `/api/stream/${finalId}?d=${driveIdx}` + `&t=${encodeURIComponent(streamToken)}`;

  const exportUrl = isWorkspaceFile(file.mimeType)
    ? `/api/export/${finalId}?d=${driveIdx}` + `&t=${encodeURIComponent(streamToken)}`
    : null;

  const exportExt = WORKSPACE_EXTENSION[file.mimeType] ?? "";

  // A failed preview still serves the page, with the download.
  const renderedHtml = await renderPreview(driveIdx, { ...file, id: finalId, kind }, c.env).catch(
    () => null,
  );

  return {
    type: "file" as const,
    drives: publicDrives,
    driveIdx,
    drive: publicDrive,
    path: raw,
    segments: segments.slice(0, -1),
    file: { ...file, kind },
    streamUrl,
    exportUrl,
    exportExt,
    renderedHtml,
  };
});
