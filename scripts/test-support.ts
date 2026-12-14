import { applyMigrations } from "../src/test-support/migrations";
import { withLocalD1 } from "./d1";

// A fresh local database under `persistDir`, built from the real migrations.
export function migrateLocalD1(persistDir: string) {
  return withLocalD1(persistDir, applyMigrations);
}

export async function storedPasswords(persistDir: string) {
  const { results } = await withLocalD1(persistDir, (db) =>
    db
      .prepare(
        "SELECT drive_idx, folder_id, hash FROM folder_passwords ORDER BY drive_idx, folder_id",
      )
      .all<{ drive_idx: number; folder_id: string; hash: string }>(),
  );

  return results.map((row) => ({
    driveIdx: row.drive_idx,
    folderId: row.folder_id,
    hash: row.hash,
  }));
}
