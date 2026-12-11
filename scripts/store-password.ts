import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CloudEnv } from "void";

import { getDrive, parseDriveIdx } from "../src/config";
import { hashPassword } from "../src/services/crypto";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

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

export const USAGE =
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
  const sql =
    `INSERT INTO folder_passwords (drive_idx, folder_id, hash) ` +
    `VALUES (${driveIdx}, ${sqlText(folderId)}, ${sqlText(hash)}) ` +
    `ON CONFLICT (drive_idx, folder_id) DO UPDATE SET hash = excluded.hash`;

  if (options.remote) {
    executeD1(["--remote"], sql, "inherit");
    return { driveIdx, folderId, location: "the production database" };
  }

  executeD1(localTarget(options.persistTo), sql, "ignore");
  return { driveIdx, folderId, location: "the local database" };
}

export function localTarget(persistTo: string | undefined): string[] {
  return ["--local", "--persist-to", resolve(projectRoot, persistTo ?? ".void")];
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

// Miniflare files a local database under a hash of its id, so the id must be the one in
// void.lock.json that `vp dev` uses, or the row lands in a database nothing reads.
function databaseId(): string {
  const lock = JSON.parse(readFileSync(join(projectRoot, "void.lock.json"), "utf8")) as {
    resolved?: { d1_databases?: Array<{ binding: string; database_id: string }> };
  };
  const id = lock.resolved?.d1_databases?.find((d1) => d1.binding === "DB")?.database_id;

  if (!id) throw new Error("void.lock.json names no D1 database for the DB binding");
  return id;
}

// Void keeps no Wrangler config in the project, so Wrangler gets one that names only the database.
export function executeD1(
  target: string[],
  sql: string,
  stdout: "inherit" | "ignore" | "pipe",
): string {
  const configDir = mkdtempSync(join(tmpdir(), "drive-d1-"));
  const config = join(configDir, "wrangler.json");

  writeFileSync(
    config,
    JSON.stringify({
      name: "drive",
      d1_databases: [{ binding: "DB", database_name: "drive-db", database_id: databaseId() }],
    }),
  );

  try {
    const wrangler = spawnSync(
      join(projectRoot, "node_modules/.bin/wrangler"),
      ["d1", "execute", "DB", ...target, "--config", config, "--yes", "--command", sql],
      { cwd: projectRoot, encoding: "utf8", stdio: ["ignore", stdout, "inherit"] },
    );

    if (wrangler.status !== 0) {
      throw new Error("wrangler could not run the statement on D1");
    }

    return wrangler.stdout ?? "";
  } finally {
    rmSync(configDir, { recursive: true, force: true });
  }
}
