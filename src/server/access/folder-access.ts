import type { CloudEnv } from "void";

import { all, db } from "#src/server/platform/db";
import { verifyPassword, verifyUnlockCookie, type UnlockEntry } from "./crypto";

// A password belongs to a folder as the configuration names it, so a locked My Drive root is stored
// under `root`. The unlock cookie names folders the same way.

export async function getUnlockedFolders(
  cookieHeader: string | undefined,
  secret: string,
): Promise<UnlockEntry[]> {
  const match = /(?:^|;\s*)drive_unlock=([^;]+)/.exec(cookieHeader ?? "");

  if (!match) {
    return [];
  }

  const parsed = await verifyUnlockCookie(decodeURIComponent(match[1]), secret);

  return parsed?.u ?? [];
}

export async function checkPassword(
  driveIdx: number,
  folderId: string,
  password: string,
  env: CloudEnv["Bindings"],
): Promise<"correct" | "incorrect" | "no-password"> {
  const [row] = await all(
    env.DB,
    db
      .selectFrom("folderPasswords")
      .select("hash")
      .where("driveIdx", "=", driveIdx)
      .where("folderId", "=", folderId),
  );
  if (!row) return "no-password";
  return (await verifyPassword(password, row.hash)) ? "correct" : "incorrect";
}

function isUnlocked(unlocked: UnlockEntry[], driveIdx: number, folderId: string): boolean {
  return unlocked.some((entry) => entry.d === driveIdx && entry.f === folderId);
}

// The folders a visitor may not see into, keyed `<drive>:<folder ID>`, from every stored password
// and the root ID each crawl stored. A password on the `root` alias of a drive with no stored root
// closes the whole drive, since its top-level files cannot be told apart.
export type ClosedFolders = { folders: Set<string>; drives: Set<number> };

export function closedFolders(
  passwords: { driveIdx: number; folderId: string }[],
  storedRoots: { driveIdx: number; rootId: string | null }[],
  unlocked: UnlockEntry[],
): ClosedFolders {
  const roots = new Map(storedRoots.map((row) => [row.driveIdx, row.rootId]));
  const closed: ClosedFolders = { folders: new Set(), drives: new Set() };

  for (const { driveIdx, folderId } of passwords) {
    if (isUnlocked(unlocked, driveIdx, folderId)) continue;

    const id = folderId === "root" ? (roots.get(driveIdx) ?? null) : folderId;
    if (id === null) closed.drives.add(driveIdx);
    else closed.folders.add(`${driveIdx}:${id}`);
  }

  return closed;
}

// Whether a file is hidden, given the parent IDs of the file and of each folder above it.
export function isHidden(
  closed: ClosedFolders,
  driveIdx: number,
  parentIds: (string | null)[],
): boolean {
  return (
    closed.drives.has(driveIdx) ||
    parentIds.some((id) => id !== null && closed.folders.has(`${driveIdx}:${id}`))
  );
}

// The first folder of the path, from the root down, that holds a password this visitor has not
// entered. `protectedIds` are the folders of the path that hold one.
export function firstLockedFolder(
  driveIdx: number,
  pathIds: string[],
  protectedIds: string[],
  unlocked: UnlockEntry[],
): string | null {
  return (
    pathIds.find((id) => protectedIds.includes(id) && !isUnlocked(unlocked, driveIdx, id)) ?? null
  );
}
