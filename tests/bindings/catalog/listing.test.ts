import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { all, db } from "#src/server/platform/db";
import { FOLDER_MIME } from "#src/shared/drive";
import { FakeDrive, file, folder, type FakeFile } from "#test/support/fake-drive";
import { bindings } from "#test/support/platform";
import { clearTables, insertRows } from "#test/support/tables";
import { syncDrive } from "#src/server/sync/drive-sync";
import { crawlStep, startCrawl } from "#src/server/sync/sync-crawl";
import { readPath } from "#src/server/catalog/listing";

vi.mock("void/queues", () => ({ queues: { crawl: { send: vi.fn() } } }));

const ROOT = "0ARealRoot";
const creds = { name: "d", clientId: "c", clientSecret: "s", refreshToken: "r" };

let env: Parameters<typeof readPath>[2];
let fake: FakeDrive;

// Asks for a crawl the way docs/sync.md says to, then runs it as the queue does.
async function crawlAll() {
  await all(env.DB, db.updateTable("syncState").set({ pageToken: null }));
  await syncDrive(0, env);

  let step = await startCrawl(0, env);
  while (step) {
    step = await crawlStep(step, env);
  }
}

const read = (...segments: string[]) => readPath(0, segments, env, { list: "folder" });

const listing = async (...segments: string[]) => {
  const result = await read(...segments);
  return result.status === "found" ? result.listing : null;
};

const idsIn = async (...segments: string[]) =>
  (await listing(...segments))?.map((f) => f.id) ?? null;

const resolve = async (...segments: string[]) => {
  const result = await read(...segments);
  return result.status === "found" ? result.finalId : null;
};

beforeEach(() => {
  fake = new FakeDrive(ROOT);
  fake.install();
  env = {
    ...bindings(),
    DRIVES: JSON.stringify([{ ...creds, kind: "shared_drive", rootId: ROOT }]),
  } as typeof env;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearTables(env.DB, "driveItems", "syncState", "crawlPending");
});

describe("readPath before the crawl", () => {
  it("answers not crawled until the crawl has read every folder", async () => {
    fake.put(folder("D", "Docs", ROOT), file("A", "a.txt", "D"));
    expect(await read()).toEqual({ status: "not-crawled" });

    await syncDrive(0, env);
    let step = await startCrawl(0, env);
    expect(await read()).toEqual({ status: "not-crawled" });

    while (step) {
      expect(await read("Docs")).toEqual({ status: "not-crawled" });
      step = await crawlStep(step, env);
    }
    expect(await read("Docs")).toMatchObject({ status: "found", finalId: "D" });
  });

  it("answers not found for a drive that is not configured", async () => {
    expect(await readPath(3, [], env, { list: "folder" })).toEqual({ status: "not-found" });
  });

  it("starts a My Drive at its real root, and waits while that root is not stored", async () => {
    const myDrive = {
      ...env,
      DRIVES: JSON.stringify([{ ...creds, kind: "my_drive", rootId: "root" }]),
    };
    await insertRows(myDrive.DB, "syncState", { driveIdx: 0, crawledAt: 1 });
    await insertRows(myDrive.DB, "driveItems", {
      id: "a",
      driveIdx: 0,
      parentId: ROOT,
      name: "a.txt",
      mimeType: "text/plain",
    });

    expect(await readPath(0, [], myDrive, { list: "folder" })).toEqual({ status: "not-crawled" });

    await all(myDrive.DB, db.updateTable("syncState").set({ rootId: ROOT }));
    expect(await readPath(0, ["a.txt"], myDrive, { list: "none" })).toMatchObject({
      ids: ["root", "a"],
      finalId: "a",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("readPath listing", () => {
  it("lists folders first, then names without regard to case, then the newest file", async () => {
    fake.put(
      file("b", "b.txt", ROOT),
      folder("z", "zeta", ROOT),
      file("A", "A.txt", ROOT),
      folder("y", "Alpha", ROOT),
      { ...file("old", "same", ROOT), modifiedTime: "2026-01-01T00:00:00Z" },
      { ...file("new", "same", ROOT), modifiedTime: "2026-06-01T00:00:00Z" },
    );
    await crawlAll();

    expect(await idsIn()).toEqual(["y", "z", "A", "b", "new", "old"]);
  });

  it("orders the numbers in names by value", async () => {
    fake.put(
      folder("s10", "10 Semestre", ROOT),
      folder("s1", "1 Semestre", ROOT),
      folder("s2", "2 Semestre", ROOT),
      file("c10", "Clase 10.pdf", ROOT),
      file("c9", "Clase 9.pdf", ROOT),
    );
    await crawlAll();

    expect(await idsIn()).toEqual(["s1", "s2", "s10", "c9", "c10"]);
  });

  it("lists only the folder the path names", async () => {
    fake.put(folder("D", "Docs", ROOT), file("A", "a.txt", "D"), file("T", "top.txt", ROOT));
    await crawlAll();

    expect(await idsIn("Docs")).toEqual(["A"]);
  });

  it("gives the files of a shared name a URL name that carries the ID", async () => {
    fake.put(file("a", "x.txt", ROOT), file("b", "x.txt", ROOT), file("c", "y.txt", ROOT));
    await crawlAll();

    expect((await listing())?.map((f) => [f.id, f.urlName])).toEqual([
      ["a", "x.txt (dupID: a)"],
      ["b", "x.txt (dupID: b)"],
      ["c", "y.txt"],
    ]);
  });

  it("describes a file by its size and its modified time", async () => {
    fake.put({ ...file("a", "a.txt", ROOT), size: 12, modifiedTime: "2026-03-04T05:06:07.000Z" });
    fake.put(file("b", "b.txt", ROOT));
    await crawlAll();

    expect(await listing()).toEqual([
      {
        id: "a",
        name: "a.txt",
        mimeType: "text/plain",
        size: 12,
        modifiedTime: "2026-03-04T05:06:07.000Z",
        urlName: "a.txt",
      },
      { id: "b", name: "b.txt", mimeType: "text/plain", urlName: "b.txt" },
    ]);
  });

  it("lists a shortcut under its own ID and name, as a file of its target's type", async () => {
    fake.put(
      { ...file("link", "Shared", ROOT), shortcutTo: { id: "T", mimeType: FOLDER_MIME } },
      file("A", "a.txt", ROOT),
    );
    await crawlAll();

    expect(await listing()).toMatchObject([
      { id: "link", name: "Shared", mimeType: FOLDER_MIME },
      { id: "A" },
    ]);
  });

  it("leaves out the .password file", async () => {
    await insertRows(env.DB, "syncState", { driveIdx: 0, crawledAt: 1 });
    await insertRows(env.DB, "driveItems", [
      { id: "a", driveIdx: 0, parentId: ROOT, name: "a.txt", mimeType: "text/plain" },
      { id: "p", driveIdx: 0, parentId: ROOT, name: ".password", mimeType: "text/plain" },
    ]);

    expect(await idsIn()).toEqual(["a"]);
  });

  it("lists nothing for a folder the index holds no file of", async () => {
    fake.put(folder("E", "Empty", ROOT));
    await crawlAll();

    expect(await idsIn("Empty")).toEqual([]);
  });

  it("reads no listing when the caller asks for none", async () => {
    fake.put(file("a", "a.txt", ROOT));
    await crawlAll();

    expect(await readPath(0, [], env, { list: "none" })).toMatchObject({ listing: null });
  });

  it("lists the folder that holds a file, when the caller asks for its parent", async () => {
    fake.put(folder("D", "Docs", ROOT), file("a", "a.txt", "D"), file("b", "b.txt", "D"));
    await crawlAll();

    const result = await readPath(0, ["Docs", "b.txt"], env, { list: "parent" });
    expect(result).toMatchObject({ status: "found", finalId: "b" });
    expect(result.status === "found" && result.listing?.map((f) => f.id)).toEqual(["a", "b"]);
  });

  it("reads a drive from the index alone", async () => {
    fake.put(folder("D", "Docs", ROOT), file("a", "a.txt", "D"));
    await crawlAll();
    const requests = fake.requests.length;

    await read("Docs");

    expect(fake.requests).toHaveLength(requests);
  });
});

describe("readPath resolution", () => {
  it("finds the file a plain name belongs to", async () => {
    fake.put(file("a", "a.txt", ROOT), file("b", "b.txt", ROOT));
    await crawlAll();

    expect(await resolve("b.txt")).toBe("b");
  });

  it("answers for the folder as it is now", async () => {
    fake.put(file("a", "x.txt", ROOT));
    await crawlAll();
    expect(await resolve("x.txt")).toBe("a");

    fake.put(file("b", "x.txt", ROOT));
    await crawlAll();
    expect(await resolve("x.txt")).toBeNull();

    fake.remove("a");
    fake.remove("b");
    await crawlAll();
    expect(await resolve("x.txt")).toBeNull();

    fake.put(file("c", "x.txt", ROOT));
    await crawlAll();
    expect(await resolve("x.txt")).toBe("c");
  });

  it.each([".password", ".password (dupID: p)"])(
    "finds nothing for %s, the file listings hide",
    async (segment) => {
      await insertRows(env.DB, "syncState", { driveIdx: 0, crawledAt: 1 });
      await insertRows(env.DB, "driveItems", {
        id: "p",
        driveIdx: 0,
        parentId: ROOT,
        name: ".password",
        mimeType: "text/plain",
      });

      expect(await read(segment)).toEqual({ status: "not-found" });
    },
  );

  it("finds nothing for a name the folder does not hold", async () => {
    fake.put(file("a", "a.txt", ROOT));
    await crawlAll();

    expect(await read("missing.txt")).toEqual({ status: "not-found" });
  });

  it("does not pick one of two files that share a plain name", async () => {
    fake.put(file("a", "x.txt", ROOT), file("b", "x.txt", ROOT));
    await crawlAll();

    expect(await resolve("x.txt")).toBeNull();
  });

  it("finds the file whose ID the suffix carries", async () => {
    fake.put(file("a", "x.txt", ROOT), file("b", "x.txt", ROOT));
    await crawlAll();

    expect(await resolve("x.txt (dupID: b)")).toBe("b");
    expect(await resolve("x.txt (dupID: a)")).toBe("a");
  });

  it("finds a file by its suffixed name after its twin is gone", async () => {
    fake.put(file("a", "x.txt", ROOT));
    await crawlAll();

    expect(await resolve("x.txt (dupID: a)")).toBe("a");
  });

  it("does not give a suffixed name to a file with another ID", async () => {
    fake.put(file("a", "x.txt", ROOT));
    await crawlAll();

    expect(await resolve("x.txt (dupID: other)")).toBeNull();
  });

  it("tells a file named like a suffixed name from the file that name points at", async () => {
    fake.put(file("A", "x", ROOT), file("B", "x", ROOT), file("C", "x (dupID: B)", ROOT));
    await crawlAll();

    expect(await resolve("x (dupID: B)")).toBe("B");
    expect(await resolve("x (dupID: B) (dupID: C)")).toBe("C");
  });

  it("looks up a name with a quote or a backslash", async () => {
    fake.put(file("q", "it's.txt", ROOT), file("s", "a\\b.txt", ROOT));
    await crawlAll();

    expect(await resolve("it's.txt")).toBe("q");
    expect(await resolve("a\\b.txt")).toBe("s");
  });

  it("follows a shortcut to its target and lists the target's files", async () => {
    fake.put(
      folder("T", "Real", "elsewhere"),
      file("A", "a.txt", "T"),
      { ...file("link", "Shortcut", ROOT), shortcutTo: { id: "T", mimeType: FOLDER_MIME } },
      folder("elsewhere", "Elsewhere", ROOT),
    );
    await crawlAll();

    const resolved = await read("Shortcut");

    expect(resolved).toMatchObject({ ids: [ROOT, "T"], finalId: "T" });
    expect(await idsIn("Shortcut")).toEqual(["A"]);
  });

  it("resolves a path through folders and describes the last file", async () => {
    fake.put(folder("D", "Docs", ROOT), folder("S", "Sub", "D"), {
      ...file("N", "notes.md", "S"),
      size: 5,
    });
    await crawlAll();

    expect(await readPath(0, ["Docs", "Sub", "notes.md"], env, { list: "none" })).toEqual({
      status: "found",
      ids: [ROOT, "D", "S", "N"],
      finalId: "N",
      item: { id: "N", name: "notes.md", mimeType: "text/plain", size: 5, modifiedTime: undefined },
      listing: null,
      protectedIds: [],
    });
  });

  it("names the root, with no item, for a path of no segment", async () => {
    fake.put(file("a", "a.txt", ROOT));
    await crawlAll();

    expect(await read()).toMatchObject({ ids: [ROOT], finalId: ROOT, item: null });
  });

  it("looks inside the folder the previous segment names", async () => {
    fake.put(folder("sub", "sub", ROOT), file("a", "a.txt", "sub"), file("b", "a.txt", ROOT));
    await crawlAll();

    expect(await resolve("sub", "a.txt")).toBe("a");
    expect(await resolve("a.txt")).toBe("b");
  });

  it("finds nothing under a segment that names no folder", async () => {
    fake.put(file("a", "a.txt", ROOT));
    await crawlAll();

    expect(await resolve("a.txt", "b.txt")).toBeNull();
  });

  it("finds nothing below a segment that names nothing", async () => {
    fake.put(folder("D", "Docs", ROOT), file("a", "a.txt", "D"));
    await crawlAll();

    expect(await read("Missing", "a.txt")).toEqual({ status: "not-found" });
  });

  it("resolves every URL name a listing shows to the file it was shown for", async () => {
    const files: FakeFile[] = [
      folder("D1", "Docs", ROOT),
      folder("D2", "Docs", ROOT),
      file("A", "x", ROOT),
      file("B", "x", ROOT),
      file("C", "x (dupID: B)", ROOT),
      file("T", "it's (a)\\b", ROOT),
    ];
    fake.put(...files);
    await crawlAll();

    for (const { id, urlName } of (await listing()) ?? []) {
      expect(await resolve(urlName), urlName).toBe(id);
    }
  });
});
