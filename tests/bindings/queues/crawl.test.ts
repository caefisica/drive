import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { all, db } from "#src/server/platform/db";
import { syncDrive } from "#src/server/sync/drive-sync";
import { runIncrementalSync } from "#src/server/sync/sync-feed";
import { itemUrls } from "#test/support/item-urls";
import { bindings } from "#test/support/platform";
import crawl from "../../../queues/crawl";

const sendCrawl = vi.hoisted(() => vi.fn());

vi.mock("void/queues", () => ({ queues: { crawl: { send: sendCrawl } } }));

type Env = Parameters<typeof runIncrementalSync>[1];

const FOLDER = "application/vnd.google-apps.folder";
const creds = { clientId: "c", clientSecret: "s", refreshToken: "r" };

const cases = [
  {
    name: "a My Drive rooted at `root`",
    config: { kind: "my_drive", rootId: "root" },
    root: "0ARealRoot",
  },
  { name: "a shared drive", config: { kind: "shared_drive", rootId: "team-id" }, root: "team-id" },
  { name: "a folder", config: { kind: "folder", rootId: "folder-id" }, root: "folder-id" },
];

let env: Env;
let changes: unknown[];

function stubGoogle() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(input);

      if (url.hostname === "oauth2.googleapis.com") {
        return Response.json({ access_token: "access", expires_in: 3600 });
      }

      if (url.pathname.endsWith("/files/root")) return Response.json({ id: "0ARealRoot" });
      if (url.pathname.endsWith("/startPageToken")) return Response.json({ startPageToken: "t0" });
      if (url.pathname.endsWith("/changes")) {
        return Response.json({ changes, newStartPageToken: "t1" });
      }

      const [, parent] = /'([^']+)' in parents/.exec(url.searchParams.get("q") ?? "") ?? [];
      const files = [
        { id: "docs", name: "docs", mimeType: FOLDER, parents: [parent] },
        { id: "top", name: "top.txt", mimeType: "text/plain", parents: [parent] },
      ];

      return Response.json({ files: parent === "docs" ? [] : files });
    }),
  );
}

async function consume(body: unknown) {
  const ack = vi.fn();

  await crawl({ messages: [{ body, ack }] } as never, env as never);

  expect(ack).toHaveBeenCalledOnce();
}

function messages() {
  return sendCrawl.mock.calls.map(([body]) => body);
}

// Consumes the queue as the platform does, until no message is left.
async function drain() {
  for (let next = 0; next < messages().length; next++) {
    await consume(messages()[next]);
  }
}

beforeAll(() => {
  env = bindings() as unknown as Env;
});

beforeEach(async () => {
  stubGoogle();
  changes = [];
  sendCrawl.mockReset();
  await all(env.DB, db.deleteFrom("driveItems"));
  await all(env.DB, db.deleteFrom("syncState"));
  await all(env.DB, db.deleteFrom("crawlPending"));
});

afterEach(async () => {
  vi.unstubAllGlobals();

  for (const { name } of (await env.KV.list()).keys) {
    await env.KV.delete(name);
  }
});

describe.each(cases)("crawl of $name", ({ config, root }) => {
  beforeEach(() => {
    env = { ...env, DRIVES: JSON.stringify([{ name: "d", ...creds, ...config }]) };
  });

  it("starts at the ID Google reports as the parent of the top-level files", async () => {
    await syncDrive(0, env);
    await consume(messages()[0]);

    expect(messages()).toEqual([
      { type: "start", driveIdx: 0 },
      { type: "step", driveIdx: 0, epoch: 1 },
    ]);
    expect(await all(env.DB, db.selectFrom("crawlPending").select("folderId"))).toEqual([
      { folderId: root },
    ]);
  });

  it("links top-level files and files the change feed adds there to the drive's root", async () => {
    await syncDrive(0, env);
    await drain();

    changes = [
      {
        fileId: "later",
        removed: false,
        file: { id: "later", name: "later.txt", mimeType: "text/plain", parents: [root] },
      },
    ];
    await runIncrementalSync(0, env);

    const rows = await all(env.DB, db.selectFrom("driveItems").selectAll());
    const urls = await itemUrls(rows, env as never);

    expect(Object.fromEntries(urls)).toEqual({
      docs: "/0/docs/",
      top: "/0/top.txt",
      later: "/0/later.txt",
    });
    expect(new Set(rows.map((row) => row.parentId))).toEqual(new Set([root]));
  });
});

it("acks and drops a message of an older release", async () => {
  await consume({ type: "folder", driveIdx: 0, folderId: "x" });

  expect(messages()).toEqual([]);
});
