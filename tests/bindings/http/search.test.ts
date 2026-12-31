import { Hono } from "hono";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CloudEnv } from "void";

import { all, db } from "#src/server/platform/db";
import { signUnlockCookie } from "#src/server/access/crypto";
import type { EmbedPage } from "#src/shared/view-models";
import type { SearchHit } from "#src/server/search/search";
import { bindings } from "#test/support/platform";
import { clearTables, insertRows } from "#test/support/tables";

let d1: D1Database;
let app: Hono<CloudEnv>;
let embedApp: Hono<CloudEnv>;

const UNLOCK_SECRET = "test-unlock-secret";

const drive = {
  name: "d",
  rootId: "root",
  clientId: "c",
  clientSecret: "s",
  refreshToken: "r",
};

type Options = { unlocked?: string[]; drive?: number | string };

async function request(q: string, options: Options = {}) {
  const headers: Record<string, string> = {};

  if (options.unlocked) {
    const cookie = await signUnlockCookie(
      options.unlocked.map((f) => ({ d: 0, f })),
      UNLOCK_SECRET,
    );
    headers.cookie = `drive_unlock=${encodeURIComponent(cookie)}`;
  }

  const query =
    `q=${encodeURIComponent(q)}` + (options.drive === undefined ? "" : `&d=${options.drive}`);
  const env = {
    DB: d1,
    DRIVES: JSON.stringify([drive, { ...drive, name: "e" }]),
    KV: bindings().KV,
    UNLOCK_SECRET,
  };
  return app.request(`/?${query}`, { headers }, env);
}

async function result(q: string, options: Options = {}) {
  const response = await request(q, options);
  expect(response.status).toBe(200);
  return (await response.json()) as { hits: SearchHit[]; more: boolean };
}

async function search(q: string, options: Options = {}) {
  return (await result(q, options)).hits;
}

async function names(q: string, options: Options = {}) {
  return (await search(q, options)).map((hit) => hit.name);
}

async function nameSet(q: string, options: Options = {}) {
  return (await names(q, options)).sort();
}

async function urls(q: string) {
  return (await search(q)).map((hit) => hit.url);
}

async function lock(driveIdx: number, folderId: string) {
  await insertRows(d1, "folderPasswords", { driveIdx, folderId, hash: "pbkdf2:salt:hash" });
}

beforeAll(async () => {
  d1 = bindings().DB;
  const { GET } = await import("../../../routes/api/search");
  const id = await import("../../../routes/id/[fileId]");
  app = new Hono<CloudEnv>()
    .get("/", async (c) => (await GET(c)) as Response)
    .get("/id/:fileId", async (c) => (await id.GET(c)) as Response);

  const embed = await import("../../../pages/embed/[fileId].server");
  embedApp = new Hono<CloudEnv>().get("/embed/:fileId", async (c) => {
    const result = await embed.loader(c);
    return result instanceof Response ? result : c.json(result as object);
  });
});

beforeEach(async () => {
  await clearTables(d1, "driveItems", "folderPasswords", "syncState");
  await insertRows(
    d1,
    "driveItems",
    ["500", "50%", "axb", "a_b", "a\\b", "abc", "Física general.pdf"].map((name) => ({
      id: `id-${name}`,
      driveIdx: 0,
      name,
      parentId: "root",
      mimeType: "text/plain",
    })),
  );

  // The drives are rooted at `root`; the ID Google reports for it is what top-level files name.
  await insertRows(d1, "syncState", [
    { driveIdx: 0, rootId: "root" },
    { driveIdx: 1, rootId: "root" },
  ]);
});

// The fixture nests vault/ inside root/ and deep/ inside vault/. Drive 1 reuses the
// vault folder ID, so its file verifies that locks are scoped to a drive.
async function seedTree() {
  const item = (id: string, name: string, parentId: string, mimeType = "text/plain") => ({
    id,
    driveIdx: 0,
    parentId,
    name,
    mimeType,
  });
  const folder = "application/vnd.google-apps.folder";

  await insertRows(d1, "driveItems", [
    item("pub", "tree-public.txt", "root"),
    item("vault", "tree-vault", "root", folder),
    item("inner", "tree-inner.txt", "vault"),
    item("deep", "tree-deep", "vault", folder),
    item("deepest", "tree-deepest.txt", "deep"),
    { ...item("other", "tree-other-drive.txt", "vault"), driveIdx: 1 },
  ]);
}

// Search names every segment by ID because D1 may omit a sibling that Drive has.
const sfx = (id: string) => `%20(dupID%3A%20${id})`;

describe("GET /api/search", () => {
  it.each([
    { char: "%", query: "50%", hit: "50%", miss: "500" },
    { char: "_", query: "a_b", hit: "a_b", miss: "axb" },
    { char: "a backslash", query: "a\\b", hit: "a\\b", miss: "abc" },
  ])("treats $char in the query as a literal character", async ({ query, hit, miss }) => {
    const found = await names(query);

    expect(found).toContain(hit);
    expect(found).not.toContain(miss);
  });

  it("reads a quote in the query as a character, not as syntax", async () => {
    expect(await names('a"b')).toEqual([]);
  });

  it("matches a name regardless of case and accents", async () => {
    expect(await names("FISICA")).toEqual(["Física general.pdf"]);
    expect(await names("general")).toEqual(["Física general.pdf"]);
  });

  describe("words and order", () => {
    beforeEach(async () => {
      await insertRows(
        d1,
        "driveItems",
        [
          ["libros", "Libros", "root", "application/vnd.google-apps.folder"],
          ["mec", "Mecánica", "libros", "application/vnd.google-apps.folder"],
          ["sears", "Física universitaria - Sears y Zemansky.pdf", "mec"],
          ["f1", "Física 1.pdf", "mec"],
          ["f3", "Física 3.pdf", "mec"],
          ["rot", "Rotation.pdf", "root"],
          ["ion", "Ion beams.pdf", "root"],
        ].map(([id, name, parentId, mimeType = "application/pdf"]) => ({
          id,
          driveIdx: 0,
          name,
          parentId,
          mimeType,
        })),
      );
    });

    it.each([
      [
        "any order and without accents",
        "zemansky fisica",
        ["Física universitaria - Sears y Zemansky.pdf"],
      ],
      ["a short word with the word before it", "física 3", ["Física 3.pdf"]],
      ["a short word with the word after it", "3 física", []],
      ["a word start before a match inside a word", "ion", ["Ion beams.pdf", "Rotation.pdf"]],
    ])("matches words %s", async (_case, q, expected) => {
      expect(await names(q)).toEqual(expected);
    });

    it("names the folders above a hit", async () => {
      const hits = await search("física 1");

      expect(hits.map((hit) => hit.folder)).toEqual(["Libros / Mecánica"]);
    });

    it("says when more files match than it returns", async () => {
      expect((await result("física")).more).toBe(false);

      // D1 binds at most 100 variables per statement, so the rows go in groups of 17.
      for (let start = 0; start < 51; start += 17) {
        await insertRows(
          d1,
          "driveItems",
          Array.from({ length: 17 }, (_, i) => ({
            id: `n${start + i}`,
            driveIdx: 0,
            name: `apuntes ${start + i}.pdf`,
            parentId: "root",
            mimeType: "application/pdf",
          })),
        );
      }
      const { hits, more } = await result("apuntes");

      expect([hits.length, more]).toEqual([50, true]);
    });
  });

  it("never lists a file named .password", async () => {
    await insertRows(d1, "driveItems", {
      id: "pw",
      driveIdx: 0,
      name: ".password",
      parentId: "root",
      mimeType: "text/plain",
    });

    expect(await names("pass")).not.toContain(".password");
  });

  it.each(["", "ab", "  ab  "])(
    "answers 400 to the query %j, under three characters",
    async (q) => {
      const response = await request(q);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "q must be at least 3 characters" });
    },
  );

  it("scopes to a drive named by id, and answers 400 to any other value", async () => {
    for (const d of ["01", "1abc", "9", "d"]) {
      const response = await request("abc", { drive: d });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "d names no configured drive" });
    }
    expect(await names("abc", { drive: "0" })).toEqual(["abc"]);
  });

  describe("result links", () => {
    beforeEach(seedTree);

    it("derives each link from the file's chain of folders", async () => {
      const found = await urls("tree-");

      expect(found).toContain("/0/tree-public.txt");
      expect(found).toContain("/0/tree-vault/");
      expect(found).toContain("/0/tree-vault/tree-inner.txt");
      expect(found).toContain("/0/tree-vault/tree-deep/tree-deepest.txt");
    });

    it("follows a folder that was renamed", async () => {
      await all(
        d1,
        db
          .updateTable("driveItems")
          .set({ name: "renamed" })
          .where("id", "=", "vault")
          .where("driveIdx", "=", 0),
      );

      const found = await urls("tree-");

      expect(found).toContain("/0/renamed/tree-deep/tree-deepest.txt");
      expect(found.some((url) => url.startsWith("/0/tree-vault"))).toBe(false);
    });

    it("tells same-named files apart by ID", async () => {
      await insertRows(d1, "driveItems", {
        id: "twin",
        driveIdx: 0,
        parentId: "root",
        name: "tree-public.txt",
        mimeType: "text/plain",
      });

      const found = await urls("tree-public");

      expect(found).toContain(`/0/tree-public.txt${sfx("pub")}`);
      expect(found).toContain(`/0/tree-public.txt${sfx("twin")}`);
    });

    it("links to the drives, without asking Google, when no root ID is stored", async () => {
      await all(d1, db.updateTable("syncState").set({ rootId: null }));
      const upstream = vi.fn(async () => new Response("down", { status: 503 }));
      vi.stubGlobal("fetch", upstream);

      try {
        const hits = await search("tree-public");

        expect(hits.map((hit) => [hit.name, hit.url])).toEqual([["tree-public.txt", "/0/"]]);
        expect(upstream).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("links a file whose folders are not indexed to its drive", async () => {
      await insertRows(d1, "driveItems", {
        id: "orphan",
        driveIdx: 0,
        parentId: "unindexed",
        name: "tree-orphan.txt",
        mimeType: "text/plain",
      });

      expect(await urls("tree-orphan")).toEqual(["/0/"]);
    });
  });

  describe("folder passwords", () => {
    beforeEach(seedTree);

    it("lists everything when no folder has a password", async () => {
      expect(await nameSet("tree-")).toEqual([
        "tree-deep",
        "tree-deepest.txt",
        "tree-inner.txt",
        "tree-other-drive.txt",
        "tree-public.txt",
        "tree-vault",
      ]);
    });

    it("hides what a locked folder holds at every depth, but not the folder or other drives", async () => {
      await lock(0, "vault");

      expect(await nameSet("tree-")).toEqual([
        "tree-other-drive.txt",
        "tree-public.txt",
        "tree-vault",
      ]);
    });

    it("hides locked names from a drive-scoped search too", async () => {
      await lock(0, "vault");

      expect(await nameSet("tree-", { drive: 0 })).toEqual(["tree-public.txt", "tree-vault"]);
    });

    it("shows a locked folder's names once the reader has unlocked it", async () => {
      await lock(0, "vault");

      const found = await names("tree-", { unlocked: ["vault"] });

      expect(found).toContain("tree-inner.txt");
      expect(found).toContain("tree-deepest.txt");
    });

    it("does not treat unlocking an inner folder as unlocking its locked parent", async () => {
      await lock(0, "vault");
      await lock(0, "deep");

      const found = await names("tree-", { unlocked: ["deep"] });

      expect(found).not.toContain("tree-inner.txt");
      expect(found).not.toContain("tree-deepest.txt");
    });

    it("needs every locked ancestor unlocked", async () => {
      await lock(0, "vault");
      await lock(0, "deep");

      const found = await names("tree-", { unlocked: ["vault"] });

      expect(found).toContain("tree-inner.txt");
      expect(found).not.toContain("tree-deepest.txt");
    });

    it("hides a whole drive whose root is locked, through the root ID the crawl stored", async () => {
      await lock(0, "root");

      expect(await names("tree-")).toEqual(["tree-other-drive.txt"]);
    });

    it("hides a whole drive whose root is locked when no root ID is stored", async () => {
      await all(d1, db.updateTable("syncState").set({ rootId: null }).where("driveIdx", "=", 0));
      await lock(0, "root");

      expect(await names("tree-")).toEqual(["tree-other-drive.txt"]);
    });
  });
});

describe("GET /id/:fileId", () => {
  beforeEach(seedTree);

  const google = (id: string) => `https://drive.google.com/open?id=${id}`;

  async function link(id: string, unlocked?: string[]) {
    const headers: Record<string, string> = {};
    if (unlocked) {
      const cookie = await signUnlockCookie(
        unlocked.map((f) => ({ d: 0, f })),
        UNLOCK_SECRET,
      );
      headers.cookie = `drive_unlock=${encodeURIComponent(cookie)}`;
    }
    const env = { DB: d1, DRIVES: JSON.stringify([drive, { ...drive, name: "e" }]), UNLOCK_SECRET };
    const response = await app.request(`/id/${id}`, { headers }, env);
    expect(response.status, id).toBe(302);
    return response.headers.get("location");
  }

  it("redirects a Drive ID to the file's browse path, else to Google", async () => {
    await insertRows(d1, "driveItems", {
      id: "orphan",
      driveIdx: 0,
      parentId: "unindexed",
      name: "tree-orphan.txt",
      mimeType: "text/plain",
    });
    await lock(0, "deep");

    const cases = [
      ["a file", "pub", "/0/tree-public.txt"],
      ["a folder", "vault", "/0/tree-vault/"],
      ["a file whose folder ID only another drive holds", "other", google("other")],
      ["a file not in the index", "missing", google("missing")],
      ["a file whose folders are not indexed", "orphan", google("orphan")],
      ["a file in a locked folder", "deepest", google("deepest")],
    ];
    for (const [label, id, expected] of cases) expect(await link(id), label).toBe(expected);

    expect(await link("deepest", ["deep"])).toBe("/0/tree-vault/tree-deep/tree-deepest.txt");
  });

  it("refuses a value that is not a Drive ID", async () => {
    const env = { DB: d1, DRIVES: JSON.stringify([drive]), UNLOCK_SECRET };
    const response = await app.request("/id/a.b", {}, env);
    expect(response.status).toBe(404);
  });
});

describe("GET /embed/:fileId", () => {
  beforeEach(seedTree);

  const env = () => ({
    DB: d1,
    DRIVES: JSON.stringify([drive, { ...drive, name: "e" }]),
    STREAM_SECRET: "test-stream-secret",
    UNLOCK_SECRET,
  });

  it("plays video and audio the index can open, and hands the rest to Google's player", async () => {
    await insertRows(d1, "driveItems", [
      { id: "talk", driveIdx: 0, parentId: "root", name: "talk.mp4", mimeType: "video/mp4" },
      { id: "song", driveIdx: 0, parentId: "root", name: "song.mp3", mimeType: "audio/mpeg" },
      { id: "locked", driveIdx: 0, parentId: "deep", name: "l.mp4", mimeType: "video/mp4" },
    ]);
    await lock(0, "deep");

    const played = [
      ["a video", "talk", "video", "/0/talk.mp4"],
      ["an audio file", "song", "audio", "/0/song.mp3"],
    ];
    for (const [label, id, kind, pageUrl] of played) {
      const response = await embedApp.request(`/embed/${id}?autoplay=1`, {}, env());
      expect(response.status, label).toBe(200);
      const props: { embed: EmbedPage; autoplay: boolean } = await response.json();
      expect(props.embed, label).toMatchObject({ file: { id, kind }, pageUrl });
      expect(props.embed.streamUrl, label).toMatch(new RegExp(`^/api/stream/${id}\\?d=0&t=.+`));
      expect(props.autoplay, label).toBe(true);
    }

    const handedOff = [
      ["a file that is not media", "pub"],
      ["a file not in the index", "missing"],
      ["a video in a locked folder", "locked"],
    ];
    for (const [label, id] of handedOff) {
      const response = await embedApp.request(`/embed/${id}`, {}, env());
      expect(response.status, label).toBe(302);
      expect(response.headers.get("location"), label).toBe(
        `https://drive.google.com/file/d/${id}/preview`,
      );
    }
  });

  it("answers 404 for a value that is not a Drive ID", async () => {
    const response = await embedApp.request("/embed/a.b", {}, env());
    expect(response.status).toBe(404);
  });
});
