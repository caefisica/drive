import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { executeD1, localTarget } from "./store-password";

const migrationsDir = "db/migrations";

// A fresh local database under `persistDir`, built from the real migrations.
export function migrateLocalD1(persistDir: string) {
  const sql = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(migrationsDir, name), "utf8"))
    .join("\n");

  executeD1(localTarget(persistDir), sql, "ignore");
}

export function storedPasswords(persistDir: string) {
  const output = executeD1(
    [...localTarget(persistDir), "--json"],
    "SELECT drive_idx, folder_id, hash FROM folder_passwords ORDER BY drive_idx, folder_id",
    "pipe",
  );
  const [{ results }] = JSON.parse(output) as [
    { results: { drive_idx: number; folder_id: string; hash: string }[] },
  ];

  return results.map((row) => ({
    driveIdx: row.drive_idx,
    folderId: row.folder_id,
    hash: row.hash,
  }));
}
