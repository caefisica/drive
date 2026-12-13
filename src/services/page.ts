import type { CloudEnv } from "void";

import { getDrive, getDriveBySlug, getDrives, parseDriveIdx, summarizeDrive } from "#src/config";
import { getFileKind } from "#src/file-kind";
import { isWorkspaceFile, WORKSPACE_EXTENSION } from "#src/integrations/google-drive";
import { signStreamToken } from "#src/services/crypto";
import { firstLockedFolder, getUnlockedFolders } from "#src/services/folder-access";
import { readPath } from "#src/services/listing";
import { renderPreview } from "#src/services/preview";
import { urlPath } from "#src/url-names";

export type PageRequest = { driveIdx: number; segments: string[]; isDirectory: boolean };

// What a browse page renders. Not-found and not-crawled never reach a component: the loader turns
// them into Void's error pages.
export type ShownPage = Exclude<
  Awaited<ReturnType<typeof loadPage>>,
  { type: "not-found" | "not-crawled" }
>;
export type DirectoryPage = Extract<ShownPage, { type: "directory" }>;
export type FilePage = Extract<ShownPage, { type: "file" }>;

// What a browse URL asks for, or where its page moved to.
export type PageRoute = { request: PageRequest } | { redirect: string };

// A browse URL is `/<slug>/<name>/<name>...`; a trailing slash or a bare drive asks for a folder.
// A drive's id in place of its slug is the URL form shared before slugs, which moves to the slug.
export function routePage(raw: string, env: CloudEnv["Bindings"]): PageRoute | null {
  const parts = raw.replace(/^\//, "").split("/").filter(Boolean);
  if (parts.length === 0) return null;

  const segments = parts.slice(1).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  const isDirectory = raw.endsWith("/") || segments.length === 0;

  const bySlug = getDriveBySlug(parts[0], env);
  if (bySlug) return { request: { driveIdx: bySlug.id, segments, isDirectory } };

  const id = parseDriveIdx(parts[0]);
  const byId = id === null ? null : getDrive(id, env);
  return byId ? { redirect: urlPath(byId.slug, segments, isDirectory) } : null;
}

// The view model of one browse page: a password gate, a folder or a file. `path` is the URL the
// page answers, so the gate can send the visitor back to it.
export async function loadPage(
  { driveIdx, segments, isDirectory }: PageRequest,
  path: string,
  cookie: string | undefined,
  env: CloudEnv["Bindings"],
) {
  const drives = getDrives(env);
  const drive = getDrive(driveIdx, env);
  if (!drive) return { type: "not-found" as const };

  const [resolved, unlocked] = await Promise.all([
    readPath(driveIdx, segments, env, { list: isDirectory }),
    getUnlockedFolders(cookie, env.UNLOCK_SECRET),
  ]);
  if (resolved.status !== "found") return { type: resolved.status };

  const frame = {
    drives: drives.map(summarizeDrive),
    drive: summarizeDrive(drive),
    driveIdx,
    path,
  };

  const lockedId = firstLockedFolder(driveIdx, resolved.ids, resolved.protectedIds, unlocked);
  if (lockedId) return { type: "locked" as const, ...frame, folderId: lockedId, segments };

  const { finalId, item: file, listing } = resolved;

  // A path of no segment, the only one with no item, is always a folder, so it has a listing.
  if (listing || !file) {
    const items = (listing ?? []).map((item) => ({ ...item, kind: getFileKind(item.mimeType) }));
    return { type: "directory" as const, ...frame, segments, items };
  }

  const kind = getFileKind(file.mimeType);
  const token = encodeURIComponent(await signStreamToken(finalId, driveIdx, env.STREAM_SECRET));
  const query = `?d=${driveIdx}&t=${token}`;

  // A failed preview still serves the page, with the download.
  const renderedHtml = await renderPreview(driveIdx, { ...file, id: finalId, kind }, env).catch(
    () => null,
  );

  return {
    type: "file" as const,
    ...frame,
    segments: segments.slice(0, -1),
    file: { ...file, kind },
    streamUrl: `/api/stream/${finalId}${query}`,
    exportUrl: isWorkspaceFile(file.mimeType) ? `/api/export/${finalId}${query}` : null,
    exportExt: WORKSPACE_EXTENSION[file.mimeType] ?? "",
    renderedHtml,
  };
}
