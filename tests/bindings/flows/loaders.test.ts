import { Hono, type Context } from "hono";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CloudEnv } from "void";
import type { KVNamespace } from "void/cloudflare";

import { all, db } from "#src/server/platform/db";
import { signUnlockCookie } from "#src/server/access/crypto";
import { bindings } from "#test/support/platform";
import { clearTables, insertRows } from "#test/support/tables";

vi.mock("void/queues", () => ({ queues: { crawl: { send: vi.fn() } } }));

const SECRETS = ["client-secret-zero", "refresh-token-zero", "client-secret-one", "refresh-one"];
const UNLOCK_SECRET = "test-unlock-secret";

const drives = [
  {
    name: "Mine",
    kind: "my_drive",
    rootId: "root",
    clientId: "client-id-zero",
    clientSecret: SECRETS[0],
    refreshToken: SECRETS[1],
  },
  {
    name: "Shared",
    kind: "shared_drive",
    rootId: "shared-root",
    clientId: "client-id-one",
    clientSecret: SECRETS[2],
    refreshToken: SECRETS[3],
  },
];

const FOLDER = "application/vnd.google-apps.folder";
const ROOT = "0AMineRoot";

// The index as a finished crawl leaves it, for the drive at index 0.
const children: Record<
  string,
  Array<{ id: string; name: string; mimeType: string; size?: number }>
> = {
  [ROOT]: [
    { id: "docs", name: "docs", mimeType: FOLDER },
    { id: "vault", name: "vault", mimeType: FOLDER },
  ],
  docs: [
    { id: "readme", name: "readme.txt", mimeType: "text/plain" },
    { id: "notes", name: "notes", mimeType: "application/vnd.google-apps.document" },
    { id: "survey", name: "survey", mimeType: "application/vnd.google-apps.form" },
    { id: "secret", name: ".password", mimeType: "text/plain" },
  ],
  code: [
    { id: "script", name: "main.py", mimeType: "text/x-python", size: 7 },
    { id: "guide", name: "guide.md", mimeType: "text/markdown", size: 7 },
    { id: "dump", name: "dump.sql", mimeType: "text/plain", size: 2_000_000 },
  ],
};
children[ROOT].push({ id: "code", name: "code", mimeType: FOLDER });

let kv: KVNamespace;
let d1: D1Database;
let indexApp: Hono<CloudEnv>;
let pathApp: Hono<CloudEnv>;

// Every folder page is answered from the index, so Google serves only the preview of a file.
function stubGoogle() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(input);

      if (url.hostname === "oauth2.googleapis.com") {
        return Response.json({ access_token: "access", expires_in: 3600 });
      }

      return new Response("# hello");
    }),
  );
}

async function seedIndex({ crawled }: { crawled: boolean }) {
  await insertRows(
    d1,
    "driveItems",
    Object.entries(children).flatMap(([parentId, items]) =>
      items.map((item) => ({ ...item, driveIdx: 0, parentId })),
    ),
  );

  if (crawled) {
    await insertRows(d1, "syncState", { driveIdx: 0, crawledAt: 1, rootId: ROOT });
  }
}

async function lock(folderId: string) {
  await insertRows(d1, "folderPasswords", { driveIdx: 0, folderId, hash: "pbkdf2:salt:hash" });
}

function recordPuts() {
  const puts: string[] = [];
  const recording = new Proxy(kv, {
    get(target, property) {
      const value = Reflect.get(target, property) as (...args: unknown[]) => unknown;

      if (property === "put") {
        return (key: string, ...rest: unknown[]) => {
          puts.push(key);
          return value.call(target, key, ...rest);
        };
      }

      return value.bind(target);
    },
  });

  return { kv: recording, puts };
}

async function render(
  app: Hono<CloudEnv>,
  path: string,
  cookie?: string,
  bindings = kv,
  vars: Record<string, string> = {},
) {
  const env = {
    ...vars,
    DRIVES: JSON.stringify(drives),
    DB: d1,
    KV: bindings,
    STREAM_SECRET: "test-stream-secret",
    UNLOCK_SECRET,
  };
  const waiting: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
    passThroughOnException() {},
    props: {},
  };

  const response = await app.request(
    path,
    { headers: cookie ? { cookie } : {} },
    env,
    executionCtx,
  );

  await Promise.allSettled(waiting);
  return response;
}

// Void fixes a page component's prop keys at its first render, so every answer of a page loader
// must have the same keys: exactly `page`.
async function pageOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  const body: Record<string, unknown> = await response.json();
  expect(Object.keys(body)).toEqual(["page"]);
  return body.page as T;
}

// Every `drive` and `drives` prop is one drive's public part, with nothing else.
function expectOnlyPublicDrives(props: Record<string, unknown>) {
  const sent = [props.drive, ...(props.drives as unknown[])] as Array<Record<string, unknown>>;

  for (const entry of sent) {
    expect(
      Object.keys(entry)
        .sort()
        .filter((key) => key !== "kind"),
    ).toEqual(["id", "name"]);
  }
}

function expectNoSecrets(props: unknown) {
  const json = JSON.stringify(props);

  for (const secret of [...SECRETS, "client-id-zero", "client-id-one", "shared-root"]) {
    expect(json).not.toContain(secret);
  }
}

beforeAll(async () => {
  ({ DB: d1, KV: kv } = bindings());

  const index = await import("../../../pages/index.server");
  const path = await import("../../../pages/[...path].server");
  const respond = async (loader: (c: Context<CloudEnv>) => unknown, c: Context<CloudEnv>) => {
    const result = await loader(c);
    return result instanceof Response ? result : c.json(result as object);
  };

  indexApp = new Hono<CloudEnv>().get("/", (c) => respond(index.loader, c));
  pathApp = new Hono<CloudEnv>().get("/:path{.+}", (c) => respond(path.loader, c));
});

beforeEach(async () => {
  stubGoogle();
  await seedIndex({ crawled: true });
  await lock("vault");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearTables(d1, "driveItems", "syncState", "folderPasswords");

  for (const { name } of (await kv.list()).keys) {
    await kv.delete(name);
  }
});

describe("page loaders", () => {
  it.each([
    { page: "a drive root", app: () => pathApp, path: "/0/", type: "directory" },
    { page: "a bare drive root", app: () => pathApp, path: "/0", type: "directory" },
    { page: "a directory", app: () => pathApp, path: "/0/docs/", type: "directory" },
    { page: "a file", app: () => pathApp, path: "/0/docs/readme.txt", type: "file" },
    { page: "the password form", app: () => pathApp, path: "/0/vault/", type: "locked" },
    {
      page: "an unlocked folder",
      app: () => pathApp,
      path: "/0/vault/",
      type: "directory",
      unlocked: "vault",
    },
  ])("send only id, name and kind of each drive for $page", async (c) => {
    const unlockCookie = c.unlocked
      ? await signUnlockCookie([{ d: 0, f: c.unlocked }], UNLOCK_SECRET)
      : undefined;
    const cookie = unlockCookie ? `drive_unlock=${encodeURIComponent(unlockCookie)}` : undefined;
    const props = await pageOf(await render(c.app(), c.path, cookie));

    expect(props.type).toBe(c.type);
    expectOnlyPublicDrives(props);
    expectNoSecrets(props);
  });

  it("list the first drive's root on the home page", async () => {
    const response = await render(indexApp, "/");

    expect(response.status).toBe(200);
    const props = await pageOf(response);
    expect(props).toMatchObject({ type: "directory", drive: { id: 0 }, segments: [] });
    expectOnlyPublicDrives(props);
    expectNoSecrets(props);
  });

  it("offer the contribute link only for an https CONTRIBUTE_URL", async () => {
    const cases = [
      { name: "unset", url: undefined, shown: null },
      { name: "https", url: "https://forms.gle/x", shown: "https://forms.gle/x" },
      { name: "javascript", url: "javascript:alert(1)", shown: null },
      { name: "http", url: "http://forms.gle/x", shown: null },
      { name: "not a URL", url: "forms.gle/x", shown: null },
    ];

    for (const { name, url, shown } of cases) {
      const vars: Record<string, string> = url === undefined ? {} : { CONTRIBUTE_URL: url };
      const props = await pageOf(await render(indexApp, "/", undefined, kv, vars));
      expect(props.contributeUrl, name).toBe(shown);
    }
  });

  it("answer the home page with no page when no drive is configured", async () => {
    const env = { DRIVES: "[]", KV: kv, UNLOCK_SECRET };
    const response = await indexApp.request("/", {}, env);

    expect(await response.json()).toEqual({ page: null });
  });

  it.each(["/mine/", "/7/", "/0x0/"])("answer 404 to %s, which names no drive id", async (path) => {
    const response = await render(pathApp, path);

    expect(response.status).toBe(404);
  });

  it("show the password form on a drive root that is locked", async () => {
    await lock("root");

    const props = await pageOf(await render(pathApp, "/0/"));

    expect(props).toMatchObject({ type: "locked", driveIdx: 0, folderId: "root" });
    expect(props).not.toHaveProperty("items");
    expectOnlyPublicDrives(props);
    expectNoSecrets(props);
  });

  it("list a drive root once it is unlocked", async () => {
    await lock("root");
    const cookie = await signUnlockCookie([{ d: 0, f: "root" }], UNLOCK_SECRET);

    const response = await render(pathApp, "/0/", `drive_unlock=${encodeURIComponent(cookie)}`);

    expect(await pageOf(response)).toMatchObject({ type: "directory", driveIdx: 0 });
  });

  it("lock a folder page under a locked drive root", async () => {
    await lock("root");

    const props = await pageOf(await render(pathApp, "/0/docs/"));

    expect(props).toMatchObject({ type: "locked", folderId: "root" });
  });

  it.each(["/01/", "/1abc/", "/0x1/", "/-0/", "/+0/", "/ 0/", "/0.0/"])(
    "answer 404 for %s, which names no drive",
    async (path) => {
      const response = await render(pathApp, path);

      expect(response.status).toBe(404);
    },
  );

  it("answer 404 for a drive index that is not configured", async () => {
    expect((await render(pathApp, "/2/")).status).toBe(404);
  });

  it("does not treat malformed percent encoding as a percent sign", async () => {
    await insertRows(d1, "driveItems", [
      { id: "percent", name: "%", mimeType: FOLDER, driveIdx: 0, parentId: ROOT },
    ]);

    expect((await render(pathApp, "/0/%25/")).status).toBe(200);
    for (const path of ["/0/%/", "/0/%zz/", "/0/%E0%A4%A/"]) {
      expect((await render(pathApp, path)).status, path).toBe(404);
    }
  });

  it.each(["/0/docs/.password", "/0/docs/.password%20(dupID:%20secret)"])(
    "answer 404 for %s, the file listings hide",
    async (path) => {
      const response = await render(pathApp, path);

      expect(response.status).toBe(404);
    },
  );

  it.each([
    { page: "a drive root", app: () => pathApp, path: "/0/", names: ["code", "docs", "vault"] },
    { page: "a bare drive root", app: () => pathApp, path: "/0", names: ["code", "docs", "vault"] },
    {
      page: "a folder page",
      app: () => pathApp,
      path: "/0/docs/",
      names: ["notes", "readme.txt", "survey"],
    },
  ])("list $page from the index, without a KV put or a Google request", async (c) => {
    const recorded = recordPuts();
    const response = await render(c.app(), c.path, undefined, recorded.kv);
    const props = await pageOf<{ items: Array<{ name: string }> }>(response);

    expect(response.status).toBe(200);
    expect(props.items.map((item) => item.name)).toEqual(c.names);
    expect(recorded.puts).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { page: "a drive root", app: () => pathApp, path: "/0/" },
    { page: "a folder page", app: () => pathApp, path: "/0/docs/" },
  ])("answer 503 on $page while the drive has no finished crawl", async (c) => {
    await clearTables(d1, "syncState");

    const response = await render(c.app(), c.path);

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("300");
    expect(await response.text()).toContain("todavía se está leyendo");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("link a file to the files of its kind before and after it in its folder", async () => {
    const image = (id: string, name: string) => ({
      id,
      name,
      mimeType: "image/jpeg",
      driveIdx: 0,
      parentId: "photos",
    });
    await insertRows(d1, "driveItems", [
      { id: "photos", name: "photos", mimeType: FOLDER, driveIdx: 0, parentId: ROOT },
      image("p10", "Foto 10.jpg"),
      image("p2", "Foto 2.jpg"),
      image("dupA", "Foto 1.jpg"),
      image("dupB", "Foto 1.jpg"),
      { ...image("pdf", "Foto 3.pdf"), mimeType: "application/pdf" },
    ]);
    const nav = async (path: string) =>
      (await pageOf<{ neighbours: unknown }>(await render(pathApp, path))).neighbours;

    expect(await nav("/0/photos/Foto%202.jpg")).toEqual({
      position: 3,
      total: 4,
      previous: { name: "Foto 1.jpg", href: "/0/photos/Foto%201.jpg%20(dupID%3A%20dupB)" },
      next: { name: "Foto 10.jpg", href: "/0/photos/Foto%2010.jpg" },
    });
    expect(await nav("/0/photos/Foto%2010.jpg")).toMatchObject({ position: 4, next: null });
    expect(await nav("/0/photos/Foto%203.pdf")).toEqual({
      position: 1,
      total: 1,
      previous: null,
      next: null,
    });
  });

  it("offer an export and a PDF preview for a Docs file and neither for a Form", async () => {
    const doc = await pageOf(await render(pathApp, "/0/docs/notes"));
    const form = await pageOf(await render(pathApp, "/0/docs/survey"));

    expect(doc).toMatchObject({ type: "file", exportExt: ".docx" });
    expect(doc.exportUrl).toMatch(/^\/api\/export\/notes\?d=0&t=/);
    expect(doc.previewUrl).toBe(String(doc.exportUrl) + "&as=pdf");
    expect(form).toMatchObject({ type: "file", exportUrl: null, exportExt: "", previewUrl: null });
  });

  it("open an Office file in Microsoft's viewer up to its size limit", async () => {
    const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    await insertRows(d1, "driveItems", [
      {
        id: "deck",
        name: "deck.pptx",
        mimeType: pptx,
        size: 10 * 2 ** 20,
        driveIdx: 0,
        parentId: "docs",
      },
      {
        id: "sheet",
        name: "sheet.xlsx",
        mimeType: xlsx,
        size: 6 * 2 ** 20,
        driveIdx: 0,
        parentId: "docs",
      },
    ]);
    const deck = await pageOf(await render(pathApp, "/0/docs/deck.pptx"));
    const sheet = await pageOf(await render(pathApp, "/0/docs/sheet.xlsx"));

    const viewer = new URL(String(deck.officeUrl));
    expect(viewer.origin + viewer.pathname).toBe("https://view.officeapps.live.com/op/embed.aspx");
    expect(viewer.searchParams.get("src")).toBe(
      new URL(String(deck.streamUrl), "http://localhost").href,
    );
    expect(sheet).toMatchObject({ file: { kind: "office" }, officeUrl: null });
  });

  it("highlight a code file and render a Markdown file", async () => {
    const code = await pageOf<Record<string, string>>(await render(pathApp, "/0/code/main.py"));
    const guide = await pageOf<Record<string, string>>(await render(pathApp, "/0/code/guide.md"));

    expect(code.renderedHtml).toContain('class="shiki github-dark"');
    expect(code.renderedHtml).toContain("# hello");
    expect(guide.renderedHtml).toContain("<h1>hello</h1>");
  });

  it("fetch a preview once per version of the file", async () => {
    const mediaRequests = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([input]) => new URL(input as string).hostname !== "oauth2.googleapis.com",
        ).length;
    const setModified = (time: number) =>
      all(d1, db.updateTable("driveItems").set({ modifiedTime: time }).where("id", "=", "script"));

    await setModified(1);
    const first = await pageOf<Record<string, string>>(await render(pathApp, "/0/code/main.py"));
    const again = await pageOf<Record<string, string>>(await render(pathApp, "/0/code/main.py"));

    expect(again.renderedHtml).toBe(first.renderedHtml);
    expect(mediaRequests()).toBe(1);

    await setModified(2);
    await render(pathApp, "/0/code/main.py");

    expect(mediaRequests()).toBe(2);
  });

  it("skip the preview of a file over the size cap, without fetching it", async () => {
    const dump = await pageOf(await render(pathApp, "/0/code/dump.sql"));

    expect(dump).toMatchObject({ type: "file", renderedHtml: null });
    expect(fetch).not.toHaveBeenCalled();
  });
});
