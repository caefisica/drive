import type { CloudEnv } from "void";

import { getDrive, parseDriveIdx } from "#src/server/platform/config";
import { hashPassword } from "#src/server/access/crypto";
import { executeRemoteD1, withLocalD1 } from "./d1";

export type StorePasswordOptions = {
  drives: string | undefined;
  driveIdx: number;
  password: string;
  folderId?: string;
  remote?: boolean;
  /** Relative to the project root. */
  persistTo?: string;
};

export type StoredPassword = { driveIdx: number; folderId: string; location: string };

const USAGE =
  "Usage: bun scripts/set-password.ts --drive <index> --password <secret> [--folder-id <id>] [--persist-to <dir> | --remote]";

const VALUE_FLAGS = ["--drive", "--password", "--folder-id", "--persist-to"];

// Every argument must be a known flag, with its value. A misspelled flag is not skipped, and a
// flag followed by another flag does not take it as its value, because either one would write the
// password somewhere the operator did not name. The password alone may start with dashes.
function parseFlags(args: string[]): { values: Map<string, string>; remote: boolean } {
  const values = new Map<string, string>();
  let remote = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--remote") {
      remote = true;
      continue;
    }

    if (!VALUE_FLAGS.includes(arg)) {
      throw new Error(`unknown argument ${arg}\n${USAGE}`);
    }

    if (values.has(arg)) {
      throw new Error(`${arg} was given twice\n${USAGE}`);
    }

    const value = args[++i];

    if (value === undefined || (arg !== "--password" && value.startsWith("--"))) {
      throw new Error(`${arg} needs a value\n${USAGE}`);
    }

    values.set(arg, value);
  }

  return { values, remote };
}

export function optionsFromArgs(args: string[], drives: string | undefined): StorePasswordOptions {
  const { values, remote } = parseFlags(args);
  const password = values.get("--password");
  const drive = values.get("--drive");
  const persistTo = values.get("--persist-to");

  if (password === undefined || password === "") {
    throw new Error(`--password is required\n${USAGE}`);
  }

  if (drive === undefined) {
    throw new Error(`--drive is required\n${USAGE}`);
  }

  const driveIdx = parseDriveIdx(drive);

  if (driveIdx === null) {
    throw new Error(`--drive must be a non-negative integer, got "${drive}"\n${USAGE}`);
  }

  if (remote && persistTo !== undefined) {
    throw new Error(`--persist-to only applies to the local database, not with --remote`);
  }

  return {
    drives,
    driveIdx,
    password,
    folderId: values.get("--folder-id"),
    remote,
    persistTo,
  };
}

export async function storePassword(options: StorePasswordOptions): Promise<StoredPassword> {
  const { driveIdx, password } = options;

  const drive = getDrive(driveIdx, { DRIVES: options.drives ?? "[]" } as CloudEnv["Bindings"]);
  if (!drive) {
    throw new Error(`drive ${driveIdx} is not in DRIVES`);
  }

  const folderId = options.folderId ?? drive.rootId;
  const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const hash = await hashPassword(password, salt);
  // parseDriveIdx admits only a non-negative integer, so it is safe inline.
  const sql =
    `INSERT INTO folder_passwords (drive_idx, folder_id, hash) VALUES (${driveIdx}, ?1, ?2) ` +
    `ON CONFLICT (drive_idx, folder_id) DO UPDATE SET hash = excluded.hash`;

  if (options.remote) {
    executeRemoteD1(sql, [folderId, hash]);
    return { driveIdx, folderId, location: "the production database" };
  }

  await withLocalD1(options.persistTo, (db) => db.prepare(sql).bind(folderId, hash).run());
  return { driveIdx, folderId, location: "the local database" };
}
