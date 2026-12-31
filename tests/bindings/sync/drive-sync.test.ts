import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { all, db } from "#src/server/platform/db";
import type * as GoogleDrive from "#src/server/integrations/google-drive";
import type {
  DriveChange,
  DriveChangesResult,
  DriveFile,
} from "#src/server/integrations/google-drive";
import {
  fetchChanges,
  getStartPageToken,
  listChildren,
  resolveFolderId,
} from "#src/server/integrations/google-drive";
import { bindings } from "#test/support/platform";
import { clearTables, insertRows, rowsOf } from "#test/support/tables";
import { syncDrive } from "#src/server/sync/drive-sync";
import { crawlStep, startCrawl } from "#src/server/sync/sync-crawl";
import { runIncrementalSync } from "#src/server/sync/sync-feed";
import { subtreeStep, type SubtreeStep } from "#src/server/sync/sync-subtree";

vi.mock("#src/server/integrations/google-drive", async (importOriginal) => ({
  ...(await importOriginal<typeof GoogleDrive>()),
  fetchChanges: vi.fn(),
  getStartPageToken: vi.fn(),
  listChildren: vi.fn(),
  resolveFolderId: vi.fn(),
}));

const sendCrawl = vi.hoisted(() => vi.fn());
const sendCrawlBatch = vi.hoisted(() => vi.fn());

vi.mock("void/queues", () => ({
  queues: { crawl: { send: sendCrawl, sendBatch: sendCrawlBatch } },
}));

type Env = Parameters<typeof runIncrementalSync>[1];

let env: Env;

const FOLDER = "application/vnd.google-apps.folder";
const MINUTE = 60 * 1000;

function change(id: string, name: string, parent = "root"): DriveChange {
  return {
    fileId: id,
    removed: false,
    file: { id, name, mimeType: "text/plain", parents: [parent] },
  };
}

function listed(id: string, name: string, mimeType = "text/plain"): DriveFile {
  return { id, name, mimeType };
}

function page(changes: DriveChange[], next: Partial<DriveChangesResult>): DriveChangesResult {
  return { changes, ...next };
}

const stateOf = async () =>
  (await all(env.DB, db.selectFrom("syncState").selectAll().where("driveIdx", "=", 0)))[0];

const idsOf = async () =>
  (await rowsOf(env.DB, "driveItems")).map((row) => row.id).sort((a, b) => a.localeCompare(b));

// Drive as the crawl sees it: the children of each folder ID.
let tree: Record<string, DriveFile[]>;

function serveTree() {
  vi.mocked(listChildren).mockImplementation(async (_, folderIds) =>
    folderIds.flatMap((id) => (tree[id] ?? []).map((file) => ({ ...file, parents: [id] }))),
  );
}

// Asks for a crawl, then runs its messages in order, as the queue does.
async function crawl() {
  await all(env.DB, db.updateTable("syncState").set({ pageToken: null }));
  await syncDrive(0, env);

  let step = await startCrawl(0, env);
  while (step) {
    step = await crawlStep(step, env);
  }
}

beforeAll(() => {
  env = {
    ...bindings(),
    DRIVES: JSON.stringify([
      { name: "d", rootId: "root", clientId: "c", clientSecret: "s", refreshToken: "r" },
    ]),
  } as unknown as Env;
});

beforeEach(async () => {
  await clearTables(env.DB, "driveItems", "syncState", "crawlPending");
  await insertRows(env.DB, "syncState", {
    driveIdx: 0,
    pageToken: "start",
    status: "idle",
    rootId: "root",
  });
  tree = {};
  serveTree();
  sendCrawl.mockReset();
  sendCrawlBatch.mockReset();
  vi.mocked(fetchChanges).mockReset();
  vi.mocked(fetchChanges).mockResolvedValue(page([], { newStartPageToken: "next" }));
  vi.mocked(getStartPageToken).mockResolvedValue("t0");
  vi.mocked(resolveFolderId).mockImplementation(async (_, id) => id);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runIncrementalSync", () => {
  it("applies every page of changes and stores the next page token", async () => {
    await insertRows(env.DB, "driveItems", {
      id: "gone",
      driveIdx: 0,
      name: "gone.txt",
      mimeType: "text/plain",
    });

    vi.mocked(fetchChanges)
      .mockResolvedValueOnce(
        page(
          [
            change("a", "a.txt"),
            change("b", "b.txt"),
            { fileId: "gone", removed: true },
            { changeType: "drive", removed: true },
          ],
          { nextPageToken: "p2" },
        ),
      )
      .mockResolvedValueOnce(page([change("c", "c.txt")], { newStartPageToken: "next" }));

    await runIncrementalSync(0, env);

    expect(await idsOf()).toEqual(["a", "b", "c"]);
    expect(await stateOf()).toMatchObject({ pageToken: "next", status: "idle" });
  });

  it("stores only changes under the root, an indexed folder or a folder the page brings in", async () => {
    await insertRows(env.DB, "driveItems", [
      { id: "known", driveIdx: 0, parentId: "root", name: "Known", mimeType: FOLDER },
      { id: "left", driveIdx: 0, parentId: "known", name: "left.txt", mimeType: "text/plain" },
    ]);
    const folder = (id: string, parent: string): DriveChange => ({
      fileId: id,
      removed: false,
      file: { id, name: id, mimeType: FOLDER, parents: [parent] },
    });
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page(
        [
          // Listed before its folder, as a later edit to the folder moves it down the feed.
          change("deep", "deep.txt", "new"),
          folder("new", "known"),
          change("top", "top.txt", "root"),
          change("in", "in.txt", "known"),
          change("private", "private.txt", "elsewhere"),
          folder("outside", "elsewhere"),
          change("under-outside", "x.txt", "outside"),
          change("left", "left.txt", "elsewhere"),
        ],
        { newStartPageToken: "next" },
      ),
    );

    await runIncrementalSync(0, env);

    expect(await idsOf()).toEqual(["deep", "in", "known", "new", "top"]);
    expect(await rowsOf(env.DB, "driveItems")).toContainEqual(
      expect.objectContaining({ id: "deep", name: "deep.txt", parentId: "new" }),
    );
  });

  it("stores a changed shortcut the way a crawl does", async () => {
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page(
        [
          {
            fileId: "link",
            removed: false,
            file: {
              id: "link",
              name: "Shared",
              mimeType: "application/vnd.google-apps.shortcut",
              parents: ["root"],
              shortcutDetails: { targetId: "target", targetMimeType: FOLDER },
            },
          },
        ],
        { newStartPageToken: "next" },
      ),
    );

    await runIncrementalSync(0, env);

    expect(await rowsOf(env.DB, "driveItems")).toMatchObject([
      { id: "link", parentId: "root", mimeType: FOLDER, shortcutTargetId: "target" },
    ]);
  });

  it("follows a rename and a move of a file it already holds", async () => {
    await insertRows(env.DB, "driveItems", [
      { id: "a", driveIdx: 0, parentId: "root", name: "A", mimeType: FOLDER },
      { id: "b", driveIdx: 0, parentId: "root", name: "B", mimeType: FOLDER },
      { id: "f", driveIdx: 0, parentId: "a", name: "old.txt", mimeType: "text/plain" },
    ]);
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([change("f", "new.txt", "b")], { newStartPageToken: "next" }),
    );

    await runIncrementalSync(0, env);

    expect(await rowsOf(env.DB, "driveItems")).toContainEqual(
      expect.objectContaining({ id: "f", name: "new.txt", parentId: "b" }),
    );
  });

  it("does not index a password file, and drops a row renamed to that name", async () => {
    await insertRows(env.DB, "driveItems", {
      id: "f",
      driveIdx: 0,
      parentId: "root",
      name: "a.txt",
      mimeType: "text/plain",
    });
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([change("f", ".password"), change("g", ".password")], { newStartPageToken: "next" }),
    );

    await runIncrementalSync(0, env);

    expect(await rowsOf(env.DB, "driveItems")).toEqual([]);
  });

  it("stores more changes than one insert carries", async () => {
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page(
        Array.from({ length: 450 }, (_, i) => change(`f${i}`, `f${i}.txt`)),
        { newStartPageToken: "next" },
      ),
    );

    await runIncrementalSync(0, env);

    expect(await rowsOf(env.DB, "driveItems")).toHaveLength(450);
  });

  it("applies nothing from a page when one of its writes fails", async () => {
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([change("ok", "ok.txt"), change("bad", null as unknown as string)], {
        newStartPageToken: "next",
      }),
    );

    await expect(runIncrementalSync(0, env)).rejects.toThrow();

    expect(await rowsOf(env.DB, "driveItems")).toEqual([]);
    expect(await stateOf()).toMatchObject({ pageToken: "start", status: "error" });
  });

  it("applies nothing once a crawl has replaced the token it read", async () => {
    vi.mocked(fetchChanges).mockImplementationOnce(async () => {
      await all(env.DB, db.updateTable("syncState").set({ pageToken: "crawl" }));
      return page([change("late", "late.txt")], { newStartPageToken: "next" });
    });

    await runIncrementalSync(0, env);

    expect(await rowsOf(env.DB, "driveItems")).toEqual([]);
    expect((await stateOf()).pageToken).toBe("crawl");
  });

  it("reads no change while a crawl runs", async () => {
    await all(env.DB, db.updateTable("syncState").set({ status: "crawling" }));

    await runIncrementalSync(0, env);

    expect(fetchChanges).not.toHaveBeenCalled();
  });
});

describe("a folder moved in or out", () => {
  const folderChange = (id: string, parent: string): DriveChange => ({
    fileId: id,
    removed: false,
    file: { id, name: id, mimeType: FOLDER, parents: [parent] },
  });

  // Runs the subtree steps the feed queued, and the steps they queue, as the queue does.
  async function drainSubtrees() {
    const queued = (): SubtreeStep[] =>
      sendCrawlBatch.mock.calls.flatMap(([messages]) =>
        (messages as { body: SubtreeStep }[]).map((message) => message.body),
      );
    let run = 0;

    while (run < queued().length) {
      for (const step of await subtreeStep(queued()[run]!, env)) {
        sendCrawlBatch([{ body: step }]);
      }
      run += 1;
    }
  }

  it("lists the contents of a folder moved in, down to its leaves", async () => {
    await insertRows(env.DB, "driveItems", {
      id: "known",
      driveIdx: 0,
      parentId: "root",
      name: "known",
      mimeType: FOLDER,
    });
    tree = {
      moved: [listed("a", "a.txt"), listed("sub", "sub", FOLDER)],
      sub: [listed("b", "b.txt")],
      known: [listed("stale", "stale.txt")],
    };
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([folderChange("moved", "root"), folderChange("known", "root")], {
        newStartPageToken: "next",
      }),
    );

    await runIncrementalSync(0, env);
    await drainSubtrees();

    // "known" was already indexed: a rename or edit of it lists nothing.
    expect(await idsOf()).toEqual(["a", "b", "known", "moved", "sub"]);
    expect(await rowsOf(env.DB, "driveItems")).toContainEqual(
      expect.objectContaining({ id: "b", parentId: "sub" }),
    );
  });

  it("writes nothing for a folder that left the drive before its step ran, or while a crawl runs", async () => {
    tree = { moved: [listed("a", "a.txt")] };
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([folderChange("moved", "root")], { newStartPageToken: "next" }),
    );
    await runIncrementalSync(0, env);
    const [[[{ body: step }]]] = sendCrawlBatch.mock.calls as [[{ body: SubtreeStep }[]]];

    await all(env.DB, db.updateTable("syncState").set({ status: "crawling" }));
    expect(await subtreeStep(step, env)).toEqual([]);

    await all(env.DB, db.updateTable("syncState").set({ status: "idle" }));
    await all(env.DB, db.deleteFrom("driveItems").where("id", "=", "moved"));
    expect(await subtreeStep(step, env)).toEqual([]);

    expect(await idsOf()).toEqual([]);
  });

  it("drops the whole subtree of a folder moved out, and keeps a file moved out of it first", async () => {
    await insertRows(env.DB, "driveItems", [
      { id: "out", driveIdx: 0, parentId: "root", name: "out", mimeType: FOLDER },
      { id: "sub", driveIdx: 0, parentId: "out", name: "sub", mimeType: FOLDER },
      { id: "deep", driveIdx: 0, parentId: "sub", name: "deep.txt", mimeType: "text/plain" },
      { id: "kept", driveIdx: 0, parentId: "out", name: "kept.txt", mimeType: "text/plain" },
    ]);
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([folderChange("out", "elsewhere"), change("kept", "kept.txt", "root")], {
        newStartPageToken: "next",
      }),
    );

    await runIncrementalSync(0, env);

    expect(await idsOf()).toEqual(["kept"]);
  });

  it("drops the change token when the subtree send fails, so the next sync crawls", async () => {
    sendCrawlBatch.mockRejectedValueOnce(new Error("queue down"));
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([folderChange("moved", "root")], { newStartPageToken: "next" }),
    );

    await expect(runIncrementalSync(0, env)).rejects.toThrow("queue down");

    expect(await stateOf()).toMatchObject({ pageToken: null, status: "error" });
    await syncDrive(0, env);
    expect(sendCrawl).toHaveBeenCalledExactlyOnceWith({ type: "start", driveIdx: 0 });
  });
});

describe("syncDrive", () => {
  it("queues a crawl start for a drive that was never indexed", async () => {
    await clearTables(env.DB, "syncState");

    await syncDrive(0, env);

    expect(sendCrawl).toHaveBeenCalledExactlyOnceWith({ type: "start", driveIdx: 0 });
    expect(fetchChanges).not.toHaveBeenCalled();
  });

  it("syncs changes and queues nothing for a drive that has a page token", async () => {
    await syncDrive(0, env);

    expect(fetchChanges).toHaveBeenCalledOnce();
    expect(sendCrawl).not.toHaveBeenCalled();
  });

  it("queues nothing for a drive index that is not configured", async () => {
    await clearTables(env.DB, "syncState");

    await syncDrive(3, env);

    expect(sendCrawl).not.toHaveBeenCalled();
  });

  it("queues a crawl start for a row left in error or idle without a token", async () => {
    for (const status of ["error", "idle"] as const) {
      sendCrawl.mockClear();
      await clearTables(env.DB, "syncState");
      await insertRows(env.DB, "syncState", { driveIdx: 0, status });

      await syncDrive(0, env);

      expect(sendCrawl, status).toHaveBeenCalledOnce();
    }
  });

  it("queues the start once across repeated and overlapping calls", async () => {
    await clearTables(env.DB, "syncState");

    await Promise.all([syncDrive(0, env), syncDrive(0, env)]);
    await syncDrive(0, env);

    expect(sendCrawl).toHaveBeenCalledOnce();
  });

  it("neither syncs nor queues while a crawl has moved in the last 15 minutes", async () => {
    vi.useFakeTimers({ now: 100 * MINUTE, toFake: ["Date"] });
    await all(
      env.DB,
      db.updateTable("syncState").set({ status: "crawling", crawlTouchedAt: 86 * MINUTE }),
    );

    await syncDrive(0, env);

    expect(fetchChanges).not.toHaveBeenCalled();
    expect(sendCrawl).not.toHaveBeenCalled();
  });

  it("queues the next step of a crawl that has not moved for 15 minutes", async () => {
    vi.useFakeTimers({ now: 100 * MINUTE, toFake: ["Date"] });
    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ status: "crawling", epoch: 3, crawlTouchedAt: 85 * MINUTE }),
    );

    await syncDrive(0, env);

    expect(sendCrawl).toHaveBeenCalledExactlyOnceWith({ type: "step", driveIdx: 0, epoch: 3 });
    expect((await stateOf()).crawlTouchedAt).toBe(100 * MINUTE);
  });

  it("queues the start again when a stalled crawl never took its token", async () => {
    vi.useFakeTimers({ now: 100 * MINUTE, toFake: ["Date"] });
    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ status: "crawling", pageToken: null, crawlTouchedAt: 85 * MINUTE }),
    );

    await syncDrive(0, env);

    expect(sendCrawl).toHaveBeenCalledExactlyOnceWith({ type: "start", driveIdx: 0 });
  });

  it("releases the claim when the queue send fails, so the next call retries", async () => {
    await clearTables(env.DB, "syncState");
    sendCrawl.mockRejectedValueOnce(new Error("queue down"));

    await expect(syncDrive(0, env)).rejects.toThrow("queue down");
    await syncDrive(0, env);

    expect(sendCrawl).toHaveBeenCalledTimes(2);
  });
});

describe("crawl", () => {
  it("lists up to 20 folders a step and marks the drive crawled once none is left", async () => {
    tree.root = Array.from({ length: 25 }, (_, i) => listed(`d${i}`, `d${i}`, FOLDER));
    for (let i = 0; i < 25; i++) tree[`d${i}`] = [listed(`f${i}`, `f${i}.txt`)];

    await crawl();

    expect(vi.mocked(listChildren).mock.calls.map(([, ids]) => ids.length)).toEqual([1, 20, 5]);
    expect(await rowsOf(env.DB, "driveItems")).toHaveLength(50);
    expect(await rowsOf(env.DB, "crawlPending")).toEqual([]);
    expect(await stateOf()).toMatchObject({
      status: "idle",
      pageToken: "next",
      epoch: 1,
      crawlTouchedAt: null,
    });
    expect((await stateOf()).crawledAt).not.toBeNull();
  });

  it("files each child under the folder it was listed in", async () => {
    tree.root = [listed("a", "a", FOLDER), listed("b", "b", FOLDER)];
    tree.a = [listed("x", "x.txt")];
    tree.b = [listed("y", "y.txt")];

    await crawl();

    const parents = (await rowsOf(env.DB, "driveItems")).map((row) => [row.id, row.parentId]);
    expect(parents.sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ["a", "root"],
      ["b", "root"],
      ["x", "a"],
      ["y", "b"],
    ]);
  });

  it("stores more files than one insert carries", async () => {
    tree.root = Array.from({ length: 450 }, (_, i) => listed(`f${i}`, `f${i}.txt`));

    await crawl();

    expect(await rowsOf(env.DB, "driveItems")).toHaveLength(450);
  });

  it("stores a shortcut under its own ID, with the mime type of its target, and does not follow it", async () => {
    tree.root = [
      {
        id: "link",
        name: "Shared",
        mimeType: "application/vnd.google-apps.shortcut",
        shortcutDetails: { targetId: "target", targetMimeType: FOLDER },
      },
    ];

    await crawl();

    expect(await rowsOf(env.DB, "driveItems")).toMatchObject([
      { id: "link", parentId: "root", mimeType: FOLDER, shortcutTargetId: "target" },
    ]);
    expect(listChildren).toHaveBeenCalledOnce();
  });

  it("keeps the drive listed while a new crawl runs, updating changed rows and dropping unlisted ones", async () => {
    tree.root = [listed("kept", "kept.txt"), listed("gone", "gone.txt")];
    await crawl();
    const crawledAt = (await stateOf()).crawledAt;

    tree.root = [{ ...listed("kept", "renamed.txt"), size: 2 }];
    await all(env.DB, db.updateTable("syncState").set({ pageToken: null }));
    await syncDrive(0, env);
    let step = await startCrawl(0, env);
    while (step) {
      expect((await stateOf()).crawledAt).toBe(crawledAt);
      step = await crawlStep(step, env);
    }

    expect(await idsOf()).toEqual(["kept"]);

    // The update keeps the row's seq, which is its search index rowid.
    expect(await rowsOf(env.DB, "driveItems")).toMatchObject([
      { seq: 1, id: "kept", name: "renamed.txt", size: 2 },
    ]);
  });

  it("drops the subtree of a deleted folder and keeps a file moved to another folder", async () => {
    tree.root = [listed("a", "a", FOLDER), listed("b", "b", FOLDER)];
    tree.a = [listed("sub", "sub", FOLDER), listed("moved", "moved.txt")];
    tree.sub = [listed("deep", "deep.txt")];
    tree.b = [];
    await crawl();

    delete tree.sub;
    tree.a = [];
    tree.b = [listed("moved", "moved.txt")];
    await crawl();

    expect(await idsOf()).toEqual(["a", "b", "moved"]);
    expect(await rowsOf(env.DB, "driveItems")).toContainEqual(
      expect.objectContaining({ id: "moved", parentId: "b" }),
    );
  });

  it("replays the changes made while it ran from the token it took at the start", async () => {
    tree.root = [listed("stale", "stale.txt")];
    vi.mocked(fetchChanges).mockResolvedValueOnce(
      page([{ fileId: "stale", removed: true }, change("new", "new.txt")], {
        newStartPageToken: "next",
      }),
    );

    await crawl();

    expect(fetchChanges).toHaveBeenCalledExactlyOnceWith(0, "t0", env);
    expect(await idsOf()).toEqual(["new"]);
  });

  it("drops a step of an older crawl without listing anything", async () => {
    await crawl();
    vi.mocked(listChildren).mockClear();
    await all(env.DB, db.updateTable("syncState").set({ pageToken: null }));
    await syncDrive(0, env);
    await startCrawl(0, env);

    expect(await crawlStep({ type: "step", driveIdx: 0, epoch: 1 }, env)).toBeNull();
    expect(listChildren).not.toHaveBeenCalled();
    expect(await rowsOf(env.DB, "crawlPending")).toEqual([{ driveIdx: 0, folderId: "root" }]);
  });

  it("writes nothing from a step whose crawl was replaced while it listed", async () => {
    tree.root = [listed("old", "old", FOLDER)];
    await clearTables(env.DB, "syncState");
    await syncDrive(0, env);
    const step = await startCrawl(0, env);

    vi.mocked(listChildren).mockImplementationOnce(async () => {
      await all(env.DB, db.updateTable("syncState").set({ pageToken: null }));
      await startCrawl(0, env);
      return [{ ...listed("old", "old", FOLDER), parents: ["root"] }];
    });
    await crawlStep(step!, env);

    expect(await rowsOf(env.DB, "driveItems")).toEqual([]);
    expect(await rowsOf(env.DB, "crawlPending")).toEqual([{ driveIdx: 0, folderId: "root" }]);
    expect((await stateOf()).epoch).toBe(2);
  });

  it("ignores a second start for a crawl that has already started", async () => {
    await clearTables(env.DB, "syncState");
    await syncDrive(0, env);
    const first = await startCrawl(0, env);

    expect(await startCrawl(0, env)).toBeNull();
    expect(first).toEqual({ type: "step", driveIdx: 0, epoch: 1 });
    expect((await stateOf()).epoch).toBe(1);
  });

  it("resumes a stalled crawl where it stopped", async () => {
    tree.root = [listed("a", "a", FOLDER), listed("b", "b", FOLDER)];
    tree.a = [listed("x", "x.txt")];
    tree.b = [listed("y", "y.txt")];
    await clearTables(env.DB, "syncState");
    await syncDrive(0, env);
    await crawlStep((await startCrawl(0, env))!, env);
    // The next message is lost. Past the stale window, the cron queues the step again.
    await all(env.DB, db.updateTable("syncState").set({ crawlTouchedAt: 0 }));
    sendCrawl.mockClear();

    await syncDrive(0, env);
    let step = sendCrawl.mock.calls[0][0];
    while (step) {
      step = await crawlStep(step, env);
    }

    expect(await idsOf()).toEqual(["a", "b", "x", "y"]);
    expect((await stateOf()).status).toBe("idle");
  });
});
