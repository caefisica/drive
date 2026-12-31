import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { verifyPassword } from "#src/server/access/crypto";
import {
  optionsFromArgs,
  storePassword,
  type StorePasswordOptions,
} from "../../scripts/store-password";
import { migrateLocalD1, storedPasswords } from "#test/support/script-db";

const drives = JSON.stringify([
  { name: "my", kind: "my_drive", rootId: "root" },
  { name: "shared", kind: "shared_drive", rootId: "SHARED_DRIVE_ID" },
]);

let persistDir: string;

function store(options: Partial<StorePasswordOptions> = {}) {
  return storePassword({
    drives,
    driveIdx: 0,
    password: "secret",
    persistTo: persistDir,
    ...options,
  });
}

// Each write and read starts workerd.
describe("storePassword", { timeout: 60_000 }, () => {
  beforeEach(async () => {
    persistDir = mkdtempSync(join(tmpdir(), "store-password-"));
    await migrateLocalD1(persistDir);
  });

  afterEach(() => {
    rmSync(persistDir, { recursive: true, force: true });
  });

  it("stores a hash of the password under the drive's configured root id", async () => {
    const stored = await store({ driveIdx: 1 });

    expect(stored).toEqual({
      driveIdx: 1,
      folderId: "SHARED_DRIVE_ID",
      location: "the local database",
    });

    const [row] = await storedPasswords(persistDir);
    expect(row).toMatchObject({ driveIdx: 1, folderId: "SHARED_DRIVE_ID" });
    expect(await verifyPassword("secret", row.hash)).toBe(true);
    expect(await verifyPassword("wrong", row.hash)).toBe(false);
  });

  it("locks the folder it is given and nothing else, whatever its id holds", async () => {
    await store({ driveIdx: 1, folderId: "it's'); DROP TABLE folder_passwords; --" });

    expect((await storedPasswords(persistDir)).map((row) => row.folderId)).toEqual([
      "it's'); DROP TABLE folder_passwords; --",
    ]);
  });

  it("replaces the password of a folder that already has one", async () => {
    await store();
    await store({ password: "another" });

    const rows = await storedPasswords(persistDir);
    expect(rows.map((row) => [row.driveIdx, row.folderId])).toEqual([[0, "root"]]);
    expect(await verifyPassword("another", rows[0].hash)).toBe(true);
  });

  it("refuses a drive that is not configured", async () => {
    await expect(store({ driveIdx: 5 })).rejects.toThrow("drive 5 is not in DRIVES");
    await expect(store({ drives: undefined })).rejects.toThrow("drive 0 is not in DRIVES");
  });
});

describe("optionsFromArgs", () => {
  const parse = (...args: string[]) => optionsFromArgs(args, drives);

  it("reads the drive, the password and the optional folder", () => {
    expect(parse("--drive", "1", "--password", "secret", "--folder-id", "abc")).toEqual({
      drives,
      driveIdx: 1,
      password: "secret",
      folderId: "abc",
      remote: false,
      persistTo: undefined,
    });
  });

  it("reads a remote target", () => {
    expect(parse("--drive", "0", "--password", "s", "--remote").remote).toBe(true);
  });

  it("keeps a password that starts with dashes", () => {
    expect(parse("--drive", "0", "--password", "--secret").password).toBe("--secret");
  });

  it.each(["1x", "", "-1", "1.5", "01", "1e3", "99999999999999999999999"])(
    "refuses --drive %j instead of writing to another drive",
    (drive) => {
      expect(() => parse("--drive", drive, "--password", "secret")).toThrow("--drive");
    },
  );

  it("refuses a missing --drive instead of defaulting to drive 0", () => {
    expect(() => parse("--password", "secret")).toThrow("--drive is required");
  });

  it("refuses a --drive with nothing after it", () => {
    expect(() => parse("--password", "secret", "--drive")).toThrow("--drive needs a value");
  });

  it("refuses a flag whose value is the next flag", () => {
    expect(() => parse("--drive", "--password", "secret")).toThrow("--drive needs a value");
    expect(() => parse("--drive", "0", "--password", "s", "--folder-id", "--remote")).toThrow(
      "--folder-id needs a value",
    );
  });

  it.each([
    ["a misspelled flag", ["--folderid", "abc"], "unknown argument --folderid"],
    ["the --flag=value form", ["--drive=1"], "unknown argument --drive=1"],
    ["a stray value", ["extra"], "unknown argument extra"],
    ["a single-dash flag", ["-d", "1"], "unknown argument -d"],
    ["a repeated flag", ["--drive", "1"], "--drive was given twice"],
    ["the old KV namespace flag", ["--namespace-id", "ns"], "unknown argument --namespace-id"],
  ])("refuses %s instead of ignoring it", (_, extra, message) => {
    expect(() => parse("--drive", "0", "--password", "secret", ...extra)).toThrow(message);
  });

  it("refuses a missing password", () => {
    expect(() => parse("--drive", "0")).toThrow("--password is required");
  });

  it("refuses a local directory with --remote", () => {
    expect(() => parse("--drive", "0", "--password", "s", "--remote", "--persist-to", "x")).toThrow(
      "only applies to the local database",
    );
  });
});
