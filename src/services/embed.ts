import type { CloudEnv } from "void";

import { getFileKind } from "#src/file-kind";
import { signStreamToken } from "#src/services/crypto";
import { findFile, googlePreviewUrl } from "#src/services/file-link";
import { getUnlockedFolders } from "#src/services/folder-access";

export type EmbedPage = {
  file: { id: string; name: string; kind: "video" | "audio" };
  streamUrl: string;
  pageUrl: string;
};

// The player a page of another site frames for a Drive ID, or Google's own player when the index
// cannot play the file: it lacks it, hides it, or holds something that is not video or audio.
export async function loadEmbed(
  fileId: string,
  cookie: string | undefined,
  env: CloudEnv["Bindings"],
): Promise<EmbedPage | { redirect: string }> {
  const unlocked = await getUnlockedFolders(cookie, env.UNLOCK_SECRET);
  const found = await findFile(fileId, unlocked, env);
  const kind = found ? getFileKind(found.item.mimeType) : null;
  if (!found || (kind !== "video" && kind !== "audio")) {
    return { redirect: googlePreviewUrl(fileId) };
  }

  const { id, name, driveIdx } = found.item;
  const token = encodeURIComponent(await signStreamToken(id, driveIdx, env.STREAM_SECRET));
  return {
    file: { id, name, kind },
    streamUrl: `/api/stream/${id}?d=${driveIdx}&t=${token}`,
    pageUrl: found.path,
  };
}
