import { Hono, type Context } from "hono";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CloudEnv } from "void";
import type { KVNamespace } from "void/cloudflare";

import cron from "../../../crons/sync";
import crawl from "../../../queues/crawl";
import { all, db } from "#src/server/platform/db";
import { readPath } from "#src/server/catalog/listing";
import { itemUrls } from "#test/support/item-urls";
import { syncDrive } from "#src/server/sync/drive-sync";
import { runIncrementalSync } from "#src/server/sync/sync-feed";
import { FakeDrive, file, folder } from "#test/support/fake-drive";
import { bindings } from "#test/support/platform";

const indexRows = () => all(d1, db.selectFrom("driveItems").selectAll());

const local = vi.hoisted(() => ({
  queued: [] as unknown[],
}));

vi.mock("void/queues", () => ({
  queues: {
    crawl: {
      send: async (body: unknown) => void local.queued.push(body),
      sendBatch: async (batch: { body: unknown }[]) =>
        void local.queued.push(...batch.map((message) => message.body)),
    },
  },
}));

const WEBHOOK_SECRET = "test-webhook-secret";
const creds = { name: "d", clientId: "c", clientSecret: "s", refreshToken: "r" };

// The three ways a drive is rooted. `root` is the ID Drive reports as the parent of a
// top-level file, which for My Drive is not the `root` alias the config uses.
const kinds = [
  {
    name: "a My Drive rooted at `root`",
    config: { kind: "my_drive", rootId: "root" },
    root: "0AMine",
  },
  { name: "a shared drive", config: { kind: "shared_drive", rootId: "0ATeam" }, root: "0ATeam" },
  { name: "a folder", config: { kind: "folder", rootId: "1Shared" }, root: "1Shared" },
];

let d1: D1Database;
let kv: KVNamespace;
let env: Record<string, unknown>;
let fake: FakeDrive;
let webhookApp: Hono<CloudEnv>;
let pathApp: Hono<CloudEnv>;
let searchApp: Hono<CloudEnv>;

const sfx = (id: string) => `%20(dupID%3A%20${id})`;

// The tree before and after `mutate`, for a drive whose top-level files have parent `root`.
function seed(root: string) {
  fake.put(
    folder("D1", "Docs", root),
    file("A1", "a.txt", "D1"),
    folder("S1", "Sub", "D1"),
    file("N1", "notes.md", "S1"),
    file("T1", "top.txt", root),
  );
}

// Two folders named Docs, two files named a.txt, a subtree renamed and moved to the top level,
// a file renamed, a file named like a suffixed name, and a file that comes and goes.
function mutate(root: string) {
  fake.put(folder("D2", "Docs", root), file("B1", "b.txt", "D2"), file("A2", "a.txt", "D1"));
  fake.rename("S1", "Notes");
  fake.move("S1", root);
  fake.rename("T1", "top2.txt");
  fake.put(file("L1", "x (dupID: z)", root), file("G", "gone.txt", root));
  fake.remove("G");
}

const expectedUrls = {
  D1: `/0/Docs${sfx("D1")}/`,
  D2: `/0/Docs${sfx("D2")}/`,
  A1: `/0/Docs${sfx("D1")}/a.txt${sfx("A1")}`,
  A2: `/0/Docs${sfx("D1")}/a.txt${sfx("A2")}`,
  B1: `/0/Docs${sfx("D2")}/b.txt`,
  S1: `/0/Notes/`,
  N1: `/0/Notes/notes.md`,
  T1: `/0/top2.txt`,
  L1: `/0/x%20(dupID%3A%20z)${sfx("L1")}`,
};

async function consume(body: unknown) {
  const ack = vi.fn();

  await crawl({ messages: [{ body, ack }] } as never, env as never);

  expect(ack).toHaveBeenCalledOnce();
}

// Runs the queue as Cloudflare does: every message of a wave may run at once.
async function drainCrawlQueue() {
  while (local.queued.length > 0) {
    await Promise.all(local.queued.splice(0).map(consume));
  }
}

async function request(app: Hono<CloudEnv>, path: string, init: RequestInit = {}) {
  const waiting: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
    passThroughOnException() {},
    props: {},
  };

  const response = await app.request(path, init, env, executionCtx);

  await Promise.all(waiting);
  return response;
}

const writers = {
  // Finishes the crawl in flight, or asks for a new one as the operator does.
  crawl: async () => {
    if (local.queued.length === 0) {
      await all(d1, db.updateTable("syncState").set({ pageToken: null }));
      await syncDrive(0, env as never);
    }

    await drainCrawlQueue();
  },
  cron: async () => {
    await cron({} as never, env as never, {} as never);
  },
  webhook: async () => {
    const response = await request(webhookApp, "/api/webhook/0", {
      method: "POST",
      headers: { "x-goog-channel-token": WEBHOOK_SECRET },
    });

    expect(response.status).toBe(200);
  },
  browse: async () => {
    await request(pathApp, "/0/");
    await request(pathApp, `/0/Docs${sfx("D1")}/`);
    await request(pathApp, `/0/Docs${sfx("D2")}/`);
  },
};

function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

async function clearKv(prefix?: string) {
  for (const { name } of (await kv.list({ prefix })).keys) {
    await kv.delete(name);
  }
}

async function urlsOfIndex(): Promise<Record<string, string>> {
  return Object.fromEntries(await itemUrls(await indexRows(), env as never));
}

// The URL names a visitor sees in a folder, from the page loader.
async function listedUrlNames(path: string): Promise<string[]> {
  const response = await request(pathApp, path);
  const { page }: { page: { items: Array<{ urlName: string }> } } = await response.json();

  return page.items.map((item) => item.urlName);
}

beforeAll(async () => {
  ({ DB: d1, KV: kv } = bindings());

  const webhook = await import("../../../routes/api/webhook/[driveIdx]");
  const search = await import("../../../routes/api/search");
  const path = await import("../../../pages/[...path].server");
  const respond = async (loader: (c: Context<CloudEnv>) => unknown, c: Context<CloudEnv>) => {
    const result = await loader(c);
    return result instanceof Response ? result : c.json(result as object);
  };

  webhookApp = new Hono<CloudEnv>().post(
    "/api/webhook/:driveIdx",
    async (c) => (await webhook.POST(c)) as Response,
  );
  searchApp = new Hono<CloudEnv>().get("/", async (c) => (await search.GET(c)) as Response);
  pathApp = new Hono<CloudEnv>().get("/:path{.+}", (c) => respond(path.loader, c));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await all(d1, db.deleteFrom("driveItems"));
  await all(d1, db.deleteFrom("syncState"));
  await all(d1, db.deleteFrom("crawlPending"));
  await clearKv();
  local.queued.length = 0;
});

describe.each(kinds)("the index of $name", ({ config, root }) => {
  beforeEach(() => {
    fake = new FakeDrive(root);
    fake.install();
    env = {
      DRIVES: JSON.stringify([{ ...creds, ...config }]),
      DB: d1,
      KV: kv,
      STREAM_SECRET: "test-stream-secret",
      UNLOCK_SECRET: "test-unlock-secret",
      WEBHOOK_SECRET,
    };
  });

  // Starts the first crawl, which stores the change token. The crawl either ends or leaves its
  // next step queued, and the drive may change while or after it runs.
  async function init({ crawled }: { crawled: boolean }) {
    seed(root);
    await syncDrive(0, env as never);
    await consume(local.queued.shift());

    if (crawled) {
      await drainCrawlQueue();
    }
  }

  const searchUrls = async (q: string) => {
    const response = await request(searchApp, `/?q=${encodeURIComponent(q)}`);
    return ((await response.json()) as { hits: { url: string }[] }).hits.map((hit) => hit.url);
  };

  const resolve = async (segments: string[]) => {
    const read = await readPath(0, segments, env as never, { list: "none" });
    return read.status === "found" ? read : null;
  };

  async function expectIndexAndPagesToAgree() {
    const expected: Record<string, string> = expectedUrls;
    const rows = await indexRows();

    expect(rows.map((row) => row.id).sort()).toEqual(Object.keys(expected).sort());
    expect(await urlsOfIndex()).toEqual(expected);

    // Rows hold each file's own name, whatever its URL name is.
    expect(rows.find((row) => row.id === "A1")).toMatchObject({ name: "a.txt", parentId: "D1" });
    expect(rows.find((row) => row.id === "S1")).toMatchObject({ name: "Notes", parentId: root });

    // Every URL leads to the file it was derived for.
    await Promise.all(
      Object.entries(expected).map(async ([id, url]) => {
        const segments = url.split("/").slice(2).filter(Boolean).map(decodeURIComponent);

        expect(await resolve(segments), url).toMatchObject({ finalId: id });
      }),
    );

    // The folders list their files by the shortest name that resolves.
    expect((await listedUrlNames("/0/")).sort()).toEqual(
      [
        "Docs (dupID: D1)",
        "Docs (dupID: D2)",
        "Notes",
        "top2.txt",
        "x (dupID: z) (dupID: L1)",
      ].sort(),
    );
    expect(await listedUrlNames(`/0/Docs${sfx("D1")}/`)).toEqual([
      "a.txt (dupID: A1)",
      "a.txt (dupID: A2)",
    ]);
  }

  describe.each([
    ["a drive nothing has crawled yet", false],
    ["a drive crawled before the changes", true],
  ])("for %s", (_, crawled) => {
    it.each([0, 1, 2, 3])(
      "converges when the crawl, cron, webhook and browsing run together, order %i",
      async (order) => {
        const random = seededRandom(order);

        await init({ crawled });
        mutate(root);
        fake.delay = () => new Promise((resolve) => setTimeout(resolve, random() * 3));

        await Promise.all(shuffled(Object.values(writers), random).map((write) => write()));
        await runIncrementalSync(0, env as never);

        await expectIndexAndPagesToAgree();
      },
      // Four writers race on one database through the proxy, and a busy host stretches the
      // run: 30 to 40 s idle here, several times that under CPU load.
      120_000,
    );
  });

  it("derives the URL of every file below a renamed folder from the one change to the folder", async () => {
    await init({ crawled: true });
    fake.rename("D1", "Papers");

    await runIncrementalSync(0, env as never);

    const urls = await urlsOfIndex();
    expect(urls).toMatchObject({
      D1: `/0/Papers/`,
      A1: `/0/Papers/a.txt`,
      S1: `/0/Papers/Sub/`,
      N1: `/0/Papers/Sub/notes.md`,
      T1: `/0/top.txt`,
    });
  });

  it("derives the URL of every file in a moved folder from the one change to the folder", async () => {
    await init({ crawled: true });
    fake.put(folder("Z", "Zone", root));
    fake.move("S1", "Z");

    await runIncrementalSync(0, env as never);

    expect(await urlsOfIndex()).toMatchObject({
      S1: `/0/Zone/Sub/`,
      N1: `/0/Zone/Sub/notes.md`,
    });
  });

  it("links a file by the name its folder lists while a twin arrives and goes", async () => {
    await init({ crawled: true });
    const plain = "/0/Docs/a.txt";
    const suffixed = `/0/Docs/a.txt${sfx("A1")}`;
    const resolves = async (url: string) =>
      (await resolve(url.split("/").slice(2).map(decodeURIComponent)))?.finalId;

    expect((await urlsOfIndex()).A1).toBe(plain);
    expect(await listedUrlNames("/0/Docs/")).toContain("a.txt");

    fake.put(file("A2", "a.txt", "D1"));
    await runIncrementalSync(0, env as never);
    expect((await urlsOfIndex()).A1).toBe(suffixed);
    expect(await listedUrlNames("/0/Docs/")).toContain("a.txt (dupID: A1)");
    expect(await resolves(suffixed)).toBe("A1");

    // A suffixed link shared while the twin existed still leads to the file.
    fake.remove("A2");
    await runIncrementalSync(0, env as never);
    expect((await urlsOfIndex()).A1).toBe(plain);
    expect(await resolves(suffixed)).toBe("A1");
  });

  it("lets a file recreated under a deleted file's name take its URL", async () => {
    await init({ crawled: true });
    fake.remove("T1");
    fake.put(file("T2", "top.txt", root));

    await runIncrementalSync(0, env as never);

    expect(await urlsOfIndex()).toMatchObject({ T2: "/0/top.txt" });
    expect(Object.keys(await urlsOfIndex())).not.toContain("T1");
  });

  it("leaves out a changed file whose folder is outside the drive", async () => {
    await init({ crawled: true });
    fake.put(file("lost", "lost.txt", "unindexed-folder"));

    await runIncrementalSync(0, env as never);

    expect(Object.keys(await urlsOfIndex())).not.toContain("lost");
  });

  it("keeps a move made while a crawl's listing of the old folder was in flight", async () => {
    await init({ crawled: false });

    // The listing is read before the move and arrives after the feed applied it.
    let release = () => {};
    let reached = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const listing = new Promise<void>((resolve) => (reached = resolve));
    fake.delay = async (url) => {
      if (!url.pathname.endsWith("/files")) return;

      fake.delay = async () => {};
      reached();
      await held;
    };

    const crawling = consume(local.queued.shift());
    await listing;
    fake.move("T1", "D1");
    await runIncrementalSync(0, env as never);
    release();
    await crawling;
    await drainCrawlQueue();

    const rows = await indexRows();
    expect(rows.find((row) => row.id === "T1")).toMatchObject({ parentId: "D1" });
  });

  it("links a file to a URL that resolves while its same-named twin is not indexed", async () => {
    await init({ crawled: true });
    fake.put(file("A2", "a.txt", "D1"));

    const [href] = await searchUrls("a.txt");
    const segments = href.split("/").slice(2).filter(Boolean).map(decodeURIComponent);

    expect(await resolve(segments)).toMatchObject({ finalId: "A1" });
  });

  it("links a folder on the way to a URL that resolves while its twin is not indexed", async () => {
    await init({ crawled: true });
    fake.put(folder("D2", "Docs", root));

    const [href] = await searchUrls("a.txt");
    const segments = href.split("/").slice(2).filter(Boolean).map(decodeURIComponent);

    expect(await resolve(segments)).toMatchObject({ finalId: "A1" });
  });

  it("links a file to its URL in a search result", async () => {
    await init({ crawled: true });
    mutate(root);
    await runIncrementalSync(0, env as never);

    expect(await searchUrls("a.txt")).toEqual([
      `/0/Docs${sfx("D1")}/a.txt${sfx("A1")}`,
      `/0/Docs${sfx("D1")}/a.txt${sfx("A2")}`,
    ]);
  });

  it("opens a search result whose folder name holds a slash", async () => {
    await init({ crawled: true });
    fake.put(folder("P1", "🔬 Cursos/Posgrado", root), file("E1", "examen.txt", "P1"));
    await runIncrementalSync(0, env as never);

    const [href] = await searchUrls("examen");
    const response = await request(pathApp, href);

    expect(href).toBe(`/0/${encodeURIComponent("🔬 Cursos/Posgrado")}/examen.txt`);
    expect(response.status).toBe(200);
  });
});
