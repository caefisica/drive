import type { CloudEnv } from "void";

import { getDrives } from "#src/config";
import { batch, db, reader } from "#src/db";
import type { UnlockEntry } from "#src/services/crypto";
import { closedFolders, isHidden } from "#src/services/folder-access";
import {
  chainPath,
  chainsQuery,
  driveBases,
  groupChains,
  rootsQuery,
} from "#src/services/item-urls";

// Drive IDs are URL-safe base64. Anything else cannot name a file and is not looked up.
const DRIVE_ID = /^[\w-]{1,100}$/;

export function isDriveId(id: string): boolean {
  return DRIVE_ID.test(id);
}

// Google's own page for a file or folder. It applies Google's sharing, so it hides what drive hides.
export function googleUrl(fileId: string): string {
  return `https://drive.google.com/open?id=${encodeURIComponent(fileId)}`;
}

// Where a link to a Drive ID leads: the file's browse path in the index, or Google's page when the
// index lacks the file, its path does not reach a drive root, or a folder this visitor has not
// unlocked holds it. Listing the drives lets the unique (drive, id) index answer.
export async function fileLink(
  fileId: string,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<string> {
  const drives = getDrives(env).map((drive) => drive.id);
  if (drives.length === 0) return googleUrl(fileId);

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
  const bases = driveBases(stored, env);

  for (const chain of groupChains(rows).values()) {
    const driveIdx = chain[0].driveIdx;
    const base = bases.get(driveIdx);
    const parents = chain.map((row) => row.parentId);
    if (!base || isHidden(closed, driveIdx, parents)) continue;

    const path = chainPath(base, chain);
    if (path) return path;
  }

  return googleUrl(fileId);
}
