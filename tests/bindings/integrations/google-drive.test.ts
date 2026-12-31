/// <reference types="vite/client" />
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  getAccessToken,
  listChildren,
  resolveFolderId,
  tokenCacheKey,
} from "#src/server/integrations/google-drive";
import { FakeDrive, file, folder } from "#test/support/fake-drive";
import { bindings } from "#test/support/platform";

const drives = [
  {
    name: "Mine",
    kind: "my_drive",
    rootId: "root",
    clientId: "c",
    clientSecret: "s",
    refreshToken: "r",
  },
  {
    name: "Team",
    kind: "shared_drive",
    rootId: "team-id",
    clientId: "c",
    clientSecret: "s",
    refreshToken: "r",
  },
  {
    name: "Shared",
    kind: "folder",
    rootId: "folder-id",
    clientId: "c",
    clientSecret: "s",
    refreshToken: "r",
  },
];

let env: Parameters<typeof resolveFolderId>[2];
let upstream: ReturnType<typeof vi.fn>;

function stubGoogle(rootStatus = 200) {
  upstream = vi.fn(async (input: string | URL) => {
    const url = new URL(input);

    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "access", expires_in: 3600 });
    }

    if (url.pathname.endsWith("/files/root")) {
      return rootStatus === 200
        ? Response.json({ id: "0ARealRoot" })
        : new Response("no", { status: rootStatus });
    }

    return new Response("unexpected", { status: 500 });
  });
  vi.stubGlobal("fetch", upstream);
}

function filesRootCalls() {
  return upstream.mock.calls.filter(([url]) => String(url).includes("/files/root"));
}

beforeAll(() => {
  env = { ...bindings(), DRIVES: JSON.stringify(drives) } as typeof env;
});

beforeEach(() => {
  stubGoogle();
});

afterEach(async () => {
  vi.unstubAllGlobals();

  for (const { name } of (await env.KV.list()).keys) {
    await env.KV.delete(name);
  }
});

describe("resolveFolderId", () => {
  it("asks Google for the real ID behind the root alias", async () => {
    expect(await resolveFolderId(0, "root", env)).toBe("0ARealRoot");

    expect(filesRootCalls()).toHaveLength(1);
  });

  it.each([
    ["a shared drive", 1, "team-id"],
    ["a folder drive", 2, "folder-id"],
    ["a folder inside My Drive", 0, "some-folder"],
  ])("returns the ID of %s as it is, without asking Google", async (_, idx, id) => {
    expect(await resolveFolderId(idx, id, env)).toBe(id);

    expect(upstream).not.toHaveBeenCalled();
  });

  it("throws when Google refuses the lookup", async () => {
    stubGoogle(403);

    await expect(resolveFolderId(0, "root", env)).rejects.toThrow("Root folder lookup failed: 403");
  });
});

describe("getAccessToken", () => {
  // A refresh token no other test used, so this isolate holds no token for it yet.
  function freshDrive(refreshToken: string) {
    return { ...env, DRIVES: JSON.stringify([{ ...drives[0], refreshToken }]) } as typeof env;
  }

  function refreshCalls() {
    return upstream.mock.calls.filter(([url]) => String(url).includes("oauth2.googleapis.com"));
  }

  it("refreshes once for concurrent requests and then answers from memory", async () => {
    const fresh = freshDrive("concurrent");

    await Promise.all([1, 2, 3].map(() => getAccessToken(0, fresh)));
    await env.KV.delete(await tokenCacheKey({ id: 0, refreshToken: "concurrent" }));
    expect(await getAccessToken(0, fresh)).toBe("access");

    expect(refreshCalls()).toHaveLength(1);
  });

  it("takes a token another isolate stored in KV instead of asking Google", async () => {
    await env.KV.put(
      await tokenCacheKey({ id: 0, refreshToken: "from-kv" }),
      JSON.stringify({ token: "shared", exp: Date.now() + 60_000 }),
    );

    expect(await getAccessToken(0, freshDrive("from-kv"))).toBe("shared");
    expect(refreshCalls()).toHaveLength(0);
  });

  it("asks Google when the drive's credentials changed since another isolate cached a token", async () => {
    await env.KV.put(
      await tokenCacheKey({ id: 0, refreshToken: "old-account" }),
      JSON.stringify({ token: "old", exp: Date.now() + 60_000 }),
    );

    expect(await getAccessToken(0, freshDrive("new-account"))).toBe("access");
    expect(refreshCalls()).toHaveLength(1);
  });

  it("asks Google again after a failed refresh", async () => {
    const fresh = freshDrive("retry");
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));

    await expect(getAccessToken(0, fresh)).rejects.toThrow("Token refresh failed: 500");

    stubGoogle();
    expect(await getAccessToken(0, fresh)).toBe("access");
  });
});

describe("listChildren", () => {
  const ROOT = "0ARealRoot";
  let fake: FakeDrive;

  beforeEach(() => {
    fake = new FakeDrive(ROOT);
    fake.install();
  });

  it("reads every page of a folder", async () => {
    fake.listPageSize = 2;
    fake.put(...["a", "b", "c", "d", "e"].map((n) => file(n, `${n}.txt`, ROOT)));

    const files = await listChildren(0, [ROOT], env);

    expect(files.map((f) => f.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("lists the children of several folders in one query, each with its parent", async () => {
    fake.put(
      folder("A", "A", ROOT),
      folder("B", "B", ROOT),
      file("a", "a.txt", "A"),
      file("b", "b.txt", "B"),
      file("c", "c.txt", "C"),
    );
    const before = fake.requests.filter((url) => url.pathname.endsWith("/files")).length;

    const files = await listChildren(0, ["A", "B"], env);

    expect(files.map((f) => [f.id, f.parents])).toEqual([
      ["a", ["A"]],
      ["b", ["B"]],
    ]);
    expect(fake.requests.filter((url) => url.pathname.endsWith("/files"))).toHaveLength(before + 1);
  });

  it("returns a shortcut as itself, with the target it points at", async () => {
    fake.put({
      ...file("link", "shortcut", ROOT),
      shortcutTo: { id: "target", mimeType: "application/pdf" },
    });

    const [listedFile] = await listChildren(0, [ROOT], env);

    expect(listedFile).toMatchObject({
      id: "link",
      name: "shortcut",
      shortcutDetails: { targetId: "target", targetMimeType: "application/pdf" },
    });
  });

  it("leaves out the .password file", async () => {
    fake.put(file("a", "a.txt", ROOT), file("p", ".password", ROOT));

    const files = await listChildren(0, [ROOT], env);

    expect(files.map((f) => f.id)).toEqual(["a"]);
  });

  it("reads Google on every call and stores nothing in KV", async () => {
    fake.put(file("a", "a.txt", ROOT));

    await listChildren(0, [ROOT], env);
    const requests = fake.requests.length;
    await listChildren(0, [ROOT], env);

    expect(fake.requests.length).toBeGreaterThan(requests);
    const keys = (await env.KV.list()).keys.map((key) => key.name);
    expect(keys.filter((name) => !name.startsWith("auth:"))).toEqual([]);
  });

  it("throws when Google refuses the listing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) =>
        new URL(input).hostname === "oauth2.googleapis.com"
          ? Response.json({ access_token: "access", expires_in: 3600 })
          : new Response("no", { status: 500 }),
      ),
    );

    await expect(listChildren(0, [ROOT], env)).rejects.toThrow("Drive list failed: 500");
  });
});
