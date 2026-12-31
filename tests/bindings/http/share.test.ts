import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import type { CloudEnv } from "void";

import { all, db } from "#src/server/platform/db";
import { FOLDER_MIME } from "#src/shared/drive";
import { signUnlockCookie } from "#src/server/access/crypto";
import {
  clearShareLinkCaches,
  createShareLink,
  readShareTarget,
  shareDestination,
} from "#src/server/share/share-links";
import { metered } from "#test/support/metered";
import { bindings } from "#test/support/platform";
import { clearTables, insertRows, rowsOf } from "#test/support/tables";

const ROOT = "0ARoot";
const UNLOCK_SECRET = "test-unlock-secret";
const drive = {
  name: "d",
  rootId: ROOT,
  clientId: "c",
  clientSecret: "s",
  refreshToken: "r",
};

let app: Hono<CloudEnv>;

function env(db: D1Database = bindings().DB): CloudEnv["Bindings"] {
  return {
    DRIVES: JSON.stringify([drive]),
    DB: db,
    KV: bindings().KV,
    UNLOCK_LIMITER: bindings().UNLOCK_LIMITER,
    SHARE_LIMITER: bindings().SHARE_LIMITER,
    STREAM_SECRET: "test-stream-secret",
    UNLOCK_SECRET,
  } as unknown as CloudEnv["Bindings"];
}

function request(path: string, init?: RequestInit) {
  return app.request(path, init, env());
}

function postShare(body: unknown, headers: Record<string, string> = {}) {
  return request("/api/share", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": "198.51.100.20",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function seedFile() {
  await insertRows(bindings().DB, "syncState", {
    driveIdx: 0,
    rootId: ROOT,
    crawledAt: 1,
    status: "idle",
  });
  await insertRows(bindings().DB, "driveItems", [
    {
      id: "folder1",
      driveIdx: 0,
      parentId: ROOT,
      name: "Cursos",
      mimeType: FOLDER_MIME,
    },
    {
      id: "file1",
      driveIdx: 0,
      parentId: "folder1",
      name: "examen.pdf",
      mimeType: "application/pdf",
    },
  ]);
}

async function unlockCookie(folderId: string): Promise<string> {
  const value = await signUnlockCookie([{ d: 0, f: folderId }], UNLOCK_SECRET);
  return `drive_unlock=${encodeURIComponent(value)}`;
}

async function clearKv() {
  for (const { name } of (await bindings().KV.list()).keys) {
    await bindings().KV.delete(name);
  }
}

beforeAll(async () => {
  const share = await import("../../../routes/api/share");
  const short = await import("../../../routes/s/[code]");

  app = new Hono<CloudEnv>()
    .post("/api/share", async (c) => (await share.POST(c)) as Response)
    .get("/s/:code", async (c) => (await short.GET(c)) as Response);
});

afterEach(async () => {
  clearShareLinkCaches();
  await clearTables(bindings().DB, "shareLinks", "driveItems", "syncState", "folderPasswords");
  await clearKv();
});

describe("POST /api/share", () => {
  it.each([
    ["is not an object", null],
    ["lacks the file", { driveIdx: 0 }],
    ["has a fractional drive", { driveIdx: 0.5, fileId: "file1" }],
    ["has an unsafe drive", { driveIdx: 2 ** 53, fileId: "file1" }],
    ["has a file ID with a slash", { driveIdx: 0, fileId: "a/b" }],
  ])("answers 400 when the body %s", async (_, body) => {
    expect((await postShare(body)).status).toBe(400);
  });

  it("creates one stable code per object and fills the shared cache", async () => {
    await seedFile();

    const first = await postShare({ driveIdx: 0, fileId: "file1" });
    const second = await postShare({ driveIdx: 0, fileId: "file1" });
    const firstBody: { code: string } = await first.json();
    const secondBody: { code: string } = await second.json();

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(firstBody.code).toMatch(/^[0123456789abcdefghjkmnpqrstvwxyz]{8}$/);
    expect(secondBody.code).toBe(firstBody.code);
    expect(await rowsOf(bindings().DB, "shareLinks")).toHaveLength(1);
    expect(await bindings().KV.get(`share:${firstBody.code}`, "json")).toEqual({
      d: 0,
      id: "file1",
    });
  });

  it("returns one code when two creates race", async () => {
    await seedFile();

    const responses = await Promise.all([
      postShare({ driveIdx: 0, fileId: "file1" }),
      postShare({ driveIdx: 0, fileId: "file1" }),
    ]);
    const codes: { code: string }[] = await Promise.all(
      responses.map((response) => response.json()),
    );

    expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([200, 201]);
    expect(codes[0].code).toBe(codes[1].code);
    expect(await rowsOf(bindings().DB, "shareLinks")).toHaveLength(1);
  });

  it("does not mint a link to a missing or locked file, and does after its unlock", async () => {
    await seedFile();
    expect((await postShare({ driveIdx: 0, fileId: "missing" })).status).toBe(404);

    await insertRows(bindings().DB, "folderPasswords", {
      driveIdx: 0,
      folderId: "folder1",
      hash: "unused",
    });
    expect((await postShare({ driveIdx: 0, fileId: "file1" })).status).toBe(404);

    const unlocked = await postShare(
      { driveIdx: 0, fileId: "file1" },
      { cookie: await unlockCookie("folder1") },
    );
    expect(unlocked.status).toBe(201);
  });
});

describe("GET /s/:code", () => {
  it.each([
    ["too short", "abc"],
    ["outside the code alphabet", "abc-def0"],
    ["unknown", "x7qm2k9v"],
  ])("answers 404 when the code is %s", async (_, code) => {
    expect((await request(`/s/${code}`)).status).toBe(404);
  });

  it("redirects to the object's current browse path with no browser caching", async () => {
    await seedFile();
    const created = await postShare({ driveIdx: 0, fileId: "file1" });
    const { code }: { code: string } = await created.json();

    const response = await request(`/s/${code}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/0/Cursos/examen.pdf");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("shares a folder to its trailing-slash browse path", async () => {
    await seedFile();
    const created = await postShare({ driveIdx: 0, fileId: "folder1" });
    const { code }: { code: string } = await created.json();

    const response = await request(`/s/${code}`);

    expect(created.status).toBe(201);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/0/Cursos/");
  });

  it("accepts a typed code's case and Crockford lookalikes", async () => {
    await seedFile();
    await insertRows(bindings().DB, "shareLinks", {
      code: "x7qm2k01",
      driveIdx: 0,
      fileId: "file1",
      createdAt: 1,
    });

    const response = await request("/s/X7QM2KOI");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/0/Cursos/examen.pdf");
  });

  it("resolves the destination at open time, after a rename", async () => {
    await seedFile();
    const { code } = await createShareLink(0, "file1", env());
    await all(
      bindings().DB,
      db.updateTable("driveItems").set({ name: "renombrado.pdf" }).where("id", "=", "file1"),
    );

    const response = await request(`/s/${code}`);

    expect(response.headers.get("location")).toBe("/0/Cursos/renombrado.pdf");
  });

  it("sends a locked file to Google until the visitor unlocks its folder", async () => {
    await seedFile();
    const { code } = await createShareLink(0, "file1", env());
    await insertRows(bindings().DB, "folderPasswords", {
      driveIdx: 0,
      folderId: "folder1",
      hash: "unused",
    });

    const locked = await request(`/s/${code}`);
    const unlocked = await request(`/s/${code}`, {
      headers: { cookie: await unlockCookie("folder1") },
    });

    expect(locked.headers.get("location")).toBe("https://drive.google.com/open?id=file1");
    expect(unlocked.headers.get("location")).toBe("/0/Cursos/examen.pdf");
  });

  it("reads a cold isolate's target from KV without a D1 row read", async () => {
    await seedFile();
    const { code } = await createShareLink(0, "file1", env());
    clearShareLinkCaches();

    const meter = { rowsRead: 0, rowsWritten: 0 };
    const counted = env(metered(bindings().DB, meter));
    expect(await readShareTarget(code, counted)).toEqual({ driveIdx: 0, fileId: "file1" });
    expect(meter.rowsRead).toBe(0);
  });

  it("serves a hot public link from isolate memory without another D1 row read", async () => {
    await seedFile();
    const { code } = await createShareLink(0, "file1", env());
    const target = { driveIdx: 0, fileId: "file1" };
    expect(await shareDestination(target, [], env())).toBe("/0/Cursos/examen.pdf");

    const meter = { rowsRead: 0, rowsWritten: 0 };
    const counted = env(metered(bindings().DB, meter));
    expect(await readShareTarget(code, counted)).toEqual(target);
    expect(await shareDestination(target, [], counted)).toBe("/0/Cursos/examen.pdf");
    expect(meter.rowsRead).toBe(0);
  });
});
