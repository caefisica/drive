import type { CloudEnv } from "void";

import { getDrives } from "#src/server/platform/config";
import { batch, db, reader } from "#src/server/platform/db";
import type { UnlockEntry } from "#src/server/access/crypto";
import { closedFolders, isHidden } from "#src/server/access/folder-access";
import {
  type ChainRow,
  chainPath,
  chainsQuery,
  driveBases,
  groupChains,
  rootsQuery,
} from "#src/server/catalog/item-urls";

// Drive IDs are URL-safe base64. Anything else cannot name a file and is not looked up.
const DRIVE_ID = /^[\w-]{1,100}$/;

export function isDriveId(id: string): boolean {
  return DRIVE_ID.test(id);
}

// Google's own page for a file or folder. It applies Google's sharing, so it hides what drive hides.
export function googleUrl(fileId: string): string {
  return `https://drive.google.com/open?id=${encodeURIComponent(fileId)}`;
}

// Google's own player for a file. Like googleUrl, it applies Google's sharing.
export function googlePreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}

export type FoundFile = { path: string; item: ChainRow; restricted: boolean };

// Where a link to a Drive ID leads: the file's browse path in the index, or Google's page when the
// index lacks the file, its path does not reach a drive root, or a folder this visitor has not
// unlocked holds it.
export async function fileLink(
  fileId: string,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<string> {
  return (await findFile(fileId, unlocked, env))?.path ?? googleUrl(fileId);
}

// The file a Drive ID names in the index, with its browse path, when this visitor may open it.
// Listing the drives lets the unique (drive, id) index answer.
export async function findFile(
  fileId: string,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
  onlyDriveIdx?: number,
): Promise<FoundFile | null> {
  const drives = getDrives(env)
    .map((drive) => drive.id)
    .filter((id) => onlyDriveIdx === undefined || id === onlyDriveIdx);
  if (drives.length === 0) return null;

  const seeds = db
    .selectFrom("driveItems")
    .select(["id", "driveIdx"])
    .where("driveIdx", "in", drives)
    .where("id", "=", fileId);

  const [rows, stored, passwords] = await batch(reader(env.DB), [
    chainsQuery(seeds),
    rootsQuery(),
    db.selectFrom("folderPasswords").select(["driveIdx", "folderId"]),
  ]);

  const closed = closedFolders(passwords, stored, unlocked);
  const closedToEveryone = closedFolders(passwords, stored, []);
  const bases = driveBases(stored, env);

  for (const chain of groupChains(rows).values()) {
    const driveIdx = chain[0].driveIdx;
    const base = bases.get(driveIdx);
    const parents = chain.map((row) => row.parentId);
    if (!base || isHidden(closed, driveIdx, parents)) continue;

    const path = chainPath(base, chain);
    if (path) {
      return { path, item: chain[0], restricted: isHidden(closedToEveryone, driveIdx, parents) };
    }
  }

  return null;
}
