import type { CloudEnv } from "void";

import { getDrive, getDrives, parseDriveIdx, summarizeDrive } from "#src/config";
import { getFileKind, OFFICE_VIEWER_LIMIT, type FileKind } from "#src/file-kind";
import {
  hasPdfPreview,
  isWorkspaceFile,
  WORKSPACE_EXTENSION,
} from "#src/integrations/google-drive";
import { signStreamToken } from "#src/services/crypto";
import { firstLockedFolder, getUnlockedFolders } from "#src/services/folder-access";
import { readPath, type ListedFile } from "#src/services/listing";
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

// A browse URL is `/<id>/<name>/<name>...`; a trailing slash or a bare drive asks for a folder.
export function routePage(raw: string, env: CloudEnv["Bindings"]): PageRequest | null {
  const parts = raw.replace(/^\//, "").split("/").filter(Boolean);
  if (parts.length === 0) return null;
  const id = parseDriveIdx(parts[0]);
  if (id === null || !getDrive(id, env)) return null;

  const segments = parts.slice(1).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  return { driveIdx: id, segments, isDirectory: raw.endsWith("/") || segments.length === 0 };
}

// The value lands in an href, so anything but an https URL (a `javascript:` URL, a typo) shows no
// link.
function contributeUrl(raw: string | undefined): string | null {
  return raw && URL.canParse(raw) && new URL(raw).protocol === "https:" ? raw : null;
}

type Neighbour = { name: string; href: string };

// The files of the same kind in the file's folder, in listing order, so a class's videos or a
// gallery's images play one after another. `position` counts from 1.
function neighbours(
  listing: ListedFile[],
  fileId: string,
  kind: FileKind,
  basePath: string,
): { position: number; total: number; previous: Neighbour | null; next: Neighbour | null } {
  const same = listing.filter((item) => getFileKind(item.mimeType) === kind);
  const at = same.findIndex((item) => item.id === fileId);
  const link = (item: ListedFile | undefined): Neighbour | null =>
    item ? { name: item.name, href: `${basePath}${encodeURIComponent(item.urlName)}` } : null;
  return {
    position: at + 1,
    total: same.length,
    previous: at > 0 ? link(same[at - 1]) : null,
    next: at >= 0 ? link(same[at + 1]) : null,
  };
}

// Microsoft's viewer fetches the file itself, so it needs an absolute URL. It fetches once, when
// the page opens, so the stream token's expiry does not cut a long view short.
function officeViewerUrl(
  file: Pick<ListedFile, "mimeType" | "size">,
  streamUrl: string,
  origin: string,
): string | null {
  const limit = OFFICE_VIEWER_LIMIT[file.mimeType];
  if (!limit || !file.size || file.size > limit) return null;
  const src = encodeURIComponent(new URL(streamUrl, origin).href);
  return `https://view.officeapps.live.com/op/embed.aspx?src=${src}`;
}

// The view model of one browse page: a password gate, a folder or a file. `path` is the URL the
// page answers, so the gate can send the visitor back to it; `origin` is the site's own.
export async function loadPage(
  { driveIdx, segments, isDirectory }: PageRequest,
  path: string,
  origin: string,
  cookie: string | undefined,
  env: CloudEnv["Bindings"],
) {
  const drives = getDrives(env);
  const drive = getDrive(driveIdx, env);
  if (!drive) return { type: "not-found" as const };

  const [resolved, unlocked] = await Promise.all([
    readPath(driveIdx, segments, env, { list: isDirectory ? "folder" : "parent" }),
    getUnlockedFolders(cookie, env.UNLOCK_SECRET),
  ]);
  if (resolved.status !== "found") return { type: resolved.status };

  const frame = {
    drives: drives.map(summarizeDrive),
    drive: summarizeDrive(drive),
    driveIdx,
    path,
    contributeUrl: contributeUrl(env.CONTRIBUTE_URL),
  };

  const lockedId = firstLockedFolder(driveIdx, resolved.ids, resolved.protectedIds, unlocked);
  if (lockedId) return { type: "locked" as const, ...frame, folderId: lockedId, segments };

  const { finalId, item: file, listing } = resolved;

  // A path of no segment, the only one with no item, is always a folder, so it has a listing.
  if (isDirectory || !file) {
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

  const parentSegments = segments.slice(0, -1);
  const streamUrl = `/api/stream/${finalId}${query}`;
  return {
    type: "file" as const,
    ...frame,
    segments: parentSegments,
    file: { ...file, kind },
    neighbours: neighbours(listing ?? [], file.id, kind, urlPath(driveIdx, parentSegments, true)),
    streamUrl,
    exportUrl: isWorkspaceFile(file.mimeType) ? `/api/export/${finalId}${query}` : null,
    exportExt: WORKSPACE_EXTENSION[file.mimeType] ?? "",
    previewUrl: hasPdfPreview(file.mimeType) ? `/api/export/${finalId}${query}&as=pdf` : null,
    officeUrl: kind === "office" ? officeViewerUrl(file, streamUrl, origin) : null,
    renderedHtml,
  };
}
