import { sql, type SqlBool } from "kysely";
import type { CloudEnv } from "void";

import { FOLDER_MIME } from "#src/shared/drive";
import { batch, db } from "#src/server/platform/db";
import { listChildren } from "#src/server/integrations/google-drive";

import {
  deleteUnlisted,
  FOLDERS_PER_STEP,
  itemRow,
  jsonRows,
  upsertItems,
  type Guard,
} from "./sync-rows";

// Lists the contents of folders the change feed brought into the drive. The feed names a folder
// moved in, but none of the files already inside it, so each such folder is listed down to its
// leaves, one level a step. A running crawl lists them itself, so a step does nothing meanwhile.
export type SubtreeStep = { type: "subtree"; driveIdx: number; folderIds: string[] };

export function subtreeSteps(driveIdx: number, folderIds: string[]): SubtreeStep[] {
  const steps: SubtreeStep[] = [];

  for (let start = 0; start < folderIds.length; start += FOLDERS_PER_STEP) {
    steps.push({
      type: "subtree",
      driveIdx,
      folderIds: folderIds.slice(start, start + FOLDERS_PER_STEP),
    });
  }

  return steps;
}

// Lists the step's folders that the index still holds and writes their children. Returns the
// steps for the subfolders it wrote.
export async function subtreeStep(
  { driveIdx, folderIds }: SubtreeStep,
  env: CloudEnv["Bindings"],
): Promise<SubtreeStep[]> {
  const [state, held] = await batch(env.DB, [
    db.selectFrom("syncState").select("status").where("driveIdx", "=", driveIdx),
    db
      .selectFrom("driveItems")
      .select("id")
      .where("driveIdx", "=", driveIdx)
      .where("mimeType", "=", FOLDER_MIME)
      .where("id", "in", db.selectFrom(jsonRows(folderIds)).select(sql<string>`j.value`.as("id"))),
  ]);

  if (!state[0] || state[0].status === "crawling" || held.length === 0) {
    return [];
  }

  const listed = held.map((row) => row.id);
  const files = await listChildren(driveIdx, listed, env);
  const statements = listed.flatMap((folderId) => {
    const children = files.filter((file) => file.parents.includes(folderId));
    const guard = folderStill(driveIdx, folderId);

    return [
      deleteUnlisted(driveIdx, [folderId], children, guard),
      ...upsertItems(
        driveIdx,
        children.map((file) => itemRow(folderId, file)),
        guard,
      ),
    ];
  });

  await batch(env.DB, statements);

  return subtreeSteps(
    driveIdx,
    files.filter((file) => file.mimeType === FOLDER_MIME).map((file) => file.id),
  );
}

// True while no crawl runs and the folder is still in the index: a folder moved out again while
// the step listed it must not leave its children behind.
function folderStill(driveIdx: number, folderId: string): Guard {
  return sql<SqlBool>`not exists ${db
    .selectFrom("syncState")
    .select("driveIdx")
    .where("driveIdx", "=", driveIdx)
    .where("status", "=", "crawling")} and exists ${db
    .selectFrom("driveItems")
    .select("id")
    .where("driveIdx", "=", driveIdx)
    .where("id", "=", folderId)}`;
}
