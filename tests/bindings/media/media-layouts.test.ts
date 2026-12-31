import { sql, type SqlBool } from "kysely";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { all, batch, db } from "#src/server/platform/db";
import { metered, type Meter } from "#test/support/metered";
import { bindings } from "#test/support/platform";
import { clearTables } from "#test/support/tables";
import { layoutsStep, queueLayouts } from "#src/server/media/media-layouts";
import { upsertItems, type ItemRow } from "#src/server/sync/sync-rows";

const sendCrawl = vi.hoisted(() => vi.fn());
vi.mock("void/queues", () => ({ queues: { crawl: { send: sendCrawl } } }));

type Env = Parameters<typeof layoutsStep>[1];

const DRIVE = 1;
const FILES = 25;
// A scan of drive_items reads every row of every drive, these included.
const OTHER_ROWS = 3_000;
const MODIFIED = 1_700_000_000_000;

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, body: number[]) => [
  ...u32(8 + body.length),
  ...Array.from(type, (ch) => ch.charCodeAt(0)),
  ...body,
];
const FTYP = box(
  "ftyp",
  Array.from({ length: 16 }, () => 0),
);
// Media data longer than the probe's first read, so each probe reads the head and then the tail.
const MDAT = box(
  "mdat",
  Array.from({ length: 70_000 }, () => 0),
);
const MOOV = box(
  "moov",
  box(
    "mvhd",
    Array.from({ length: 100 }, () => 1),
  ),
);
const MP4 = new Uint8Array([...FTYP, ...MDAT, ...MOOV]);
const LAYOUT = {
  kind: "moov-end",
  insertAt: FTYP.length,
  moovStart: FTYP.length + MDAT.length,
  moovSize: MOOV.length,
};

const meter: Meter = { rowsRead: 0, rowsWritten: 0 };
let env: Env;
let mediaReads: string[];

function serveMedia(failing: string[] = []) {
  mediaReads = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input.toString());
      if (url.hostname === "oauth2.googleapis.com") {
        return Response.json({ access_token: "access", expires_in: 3600 });
      }
      const id = url.pathname.split("/").at(-1)!;
      mediaReads.push(id);
      if (failing.includes(id)) return new Response("denied", { status: 403 });
      const [, start, end] = new Headers(init?.headers).get("Range")!.match(/^bytes=(\d+)-(\d+)$/)!;
      return new Response(MP4.slice(Number(start), Number(end) + 1), { status: 206 });
    }),
  );
}

function mp4Row(id: string): ItemRow {
  return {
    id,
    parentId: "root",
    name: `${id}.mp4`,
    mimeType: "video/mp4",
    size: MP4.length,
    modifiedTime: MODIFIED,
    shortcutTargetId: null,
  };
}

const ids = Array.from({ length: FILES }, (_, i) => `v${String(i).padStart(2, "0")}`);

async function layouts() {
  const rows = await all(
    bindings().DB,
    db
      .selectFrom("driveItems")
      .select(["id", "mediaLayout"])
      .where("driveIdx", "=", DRIVE)
      .orderBy("id"),
  );
  return Object.fromEntries(
    rows.map((row) => [row.id, row.mediaLayout && JSON.parse(row.mediaLayout)]),
  );
}

beforeAll(async () => {
  const { DB } = bindings();
  await clearTables(DB, "driveItems");
  await DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?1)
     INSERT INTO drive_items (id, drive_idx, parent_id, name, mime_type, size)
     SELECT 'p' || i, 0, 'root', 'notes ' || i || '.pdf', 'application/pdf', 1000 FROM n`,
  )
    .bind(OTHER_ROWS)
    .run();
});

beforeEach(async () => {
  const { DB } = bindings();
  await all(DB, db.deleteFrom("driveItems").where("driveIdx", "=", DRIVE));
  await batch(DB, upsertItems(DRIVE, ids.map(mp4Row), sql<SqlBool>`1`));
  sendCrawl.mockClear();
  meter.rowsRead = 0;
  meter.rowsWritten = 0;
  env = {
    ...bindings(),
    DB: metered(bindings().DB, meter),
    DRIVES: JSON.stringify(
      [0, 1].map((i) => ({
        name: `d${i}`,
        rootId: "root",
        clientId: "c",
        clientSecret: "s",
        refreshToken: "r",
      })),
    ),
  } as Env;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("layouts pass", () => {
  it("stores every pending file's layout in steps within the read budget", async () => {
    serveMedia();

    await queueLayouts(DRIVE, env);
    const pass = sendCrawl.mock.calls[0]![0];
    expect(pass).toEqual({ type: "layouts", driveIdx: DRIVE, after: 0, left: 10 });

    // Each file takes two reads, so a step's 40 reads cover its 20 files.
    const next = await layoutsStep(pass, env);
    expect(mediaReads).toHaveLength(40);
    expect(next).toMatchObject({ type: "layouts", driveIdx: DRIVE, left: 9 });
    // One row per file plus its partial-index entry.
    expect(meter.rowsWritten).toBeLessThanOrEqual(20 * 2);
    expect(meter.rowsRead).toBeLessThan(FILES * 3);

    expect(await layoutsStep(next!, env)).toBeNull();
    expect(Object.values(await layouts())).toEqual(ids.map(() => LAYOUT));

    // The pending check reads the index, not the drive.
    meter.rowsRead = 0;
    sendCrawl.mockClear();
    await queueLayouts(DRIVE, env);
    expect(sendCrawl).not.toHaveBeenCalled();
    expect(meter.rowsRead).toBeLessThan(5);
  });

  it("marks a file it cannot read as unknown and leaves it to its next view", async () => {
    serveMedia(["v03"]);

    await layoutsStep({ type: "layouts", driveIdx: DRIVE, after: 0, left: 1 }, env);

    const stored = await layouts();
    expect(stored.v03).toEqual({ kind: "unknown" });
    expect(stored.v02).toEqual(LAYOUT);
    serveMedia();
    await layoutsStep({ type: "layouts", driveIdx: DRIVE, after: 0, left: 1 }, env);
    expect(mediaReads).not.toContain("v03");
  });
});

describe("item upsert", () => {
  it.each<[string, Partial<ItemRow>, boolean]>([
    ["a rename", { name: "renamed.mp4" }, true],
    ["a move", { parentId: "elsewhere" }, true],
    ["a new size", { size: MP4.length + 1 }, false],
    ["a new modification time", { modifiedTime: MODIFIED + 1 }, false],
    ["a new type", { mimeType: "video/quicktime" }, false],
  ])("keeps the layout through %s: %s", async (_, change, kept) => {
    serveMedia();
    await layoutsStep({ type: "layouts", driveIdx: DRIVE, after: 0, left: 1 }, env);

    await batch(env.DB, upsertItems(DRIVE, [{ ...mp4Row("v00"), ...change }], sql<SqlBool>`1`));

    expect((await layouts()).v00).toEqual(kept ? LAYOUT : null);
  });
});
