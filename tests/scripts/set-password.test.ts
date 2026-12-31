import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { verifyPassword } from "#src/server/access/crypto";
import { migrateLocalD1, storedPasswords } from "#test/support/script-db";

const drives = JSON.stringify([{ name: "my", kind: "my_drive", rootId: "root" }]);

let persistDir: string;

beforeEach(() => {
  persistDir = mkdtempSync(join(tmpdir(), "set-password-"));
});

afterEach(() => {
  rmSync(persistDir, { recursive: true, force: true });
});

function run(...args: string[]) {
  return spawnSync("bun", ["scripts/set-password.ts", ...args], {
    encoding: "utf8",
    env: { ...process.env, DRIVES: drives },
  });
}

describe("set-password CLI", () => {
  // The migration, the script and the read-back each start workerd.
  it("stores the password and prints where", { timeout: 60_000 }, async () => {
    await migrateLocalD1(persistDir);

    const result = run("--drive", "0", "--password", "secret", "--persist-to", persistDir);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe("Folder:  0:root\nStored in the local database.\n");

    const [row] = await storedPasswords(persistDir);
    expect(await verifyPassword("secret", row.hash)).toBe(true);
  });

  it("exits 1 with the reason when the drive is not configured", () => {
    const result = run("--drive", "5", "--password", "secret");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("drive 5 is not in DRIVES");
  });

  it("exits 1 and writes nothing when --drive is malformed or missing", () => {
    const malformed = run("--drive", "1x", "--password", "secret", "--persist-to", persistDir);
    const missing = run("--password", "secret", "--persist-to", persistDir);

    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toContain("--drive must be a non-negative integer");
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("--drive is required");
    expect(existsSync(join(persistDir, "v3"))).toBe(false);
  });
});
