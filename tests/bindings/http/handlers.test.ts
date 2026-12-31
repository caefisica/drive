/// <reference types="vite/client" />
import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type { CloudEnv } from "void";

import { hashPassword, signStreamToken, verifyUnlockCookie } from "#src/server/access/crypto";
import { bindings } from "#test/support/platform";
import { insertRows } from "#test/support/tables";

const STREAM_SECRET = "test-stream-secret";
const UNLOCK_SECRET = "test-unlock-secret";

const drive = {
  name: "d",
  rootId: "root",
  clientId: "c",
  clientSecret: "s",
  refreshToken: "r",
};

let app: Hono<CloudEnv>;
let upstream: ReturnType<typeof vi.fn>;

const WEBHOOK_SECRET = "test-webhook-secret";

function request(path: string, init?: RequestInit, webhookSecret?: string) {
  const env = {
    DRIVES: JSON.stringify([drive, { ...drive, name: "e" }]),
    DB: bindings().DB,
    KV: bindings().KV,
    UNLOCK_LIMITER: bindings().UNLOCK_LIMITER,
    SHARE_LIMITER: bindings().SHARE_LIMITER,
    STREAM_SECRET,
    UNLOCK_SECRET,
    WEBHOOK_SECRET: webhookSecret,
  };

  return app.request(path, init, env);
}

beforeAll(async () => {
  const stream = await import("../../../routes/api/stream/[fileId]");
  const exported = await import("../../../routes/api/export/[fileId]");
  const unlock = await import("../../../routes/api/unlock");
  const webhook = await import("../../../routes/api/webhook/[driveIdx]");
  const robots = await import("../../../routes/robots.txt");

  app = new Hono<CloudEnv>()
    .post("/api/webhook/:driveIdx", async (c) => (await webhook.POST(c)) as Response)
    .get("/api/stream/:fileId", async (c) => (await stream.GET(c)) as Response)
    .get("/api/export/:fileId", async (c) => (await exported.GET(c)) as Response)
    .post("/api/unlock", async (c) => (await unlock.POST(c)) as Response)
    .get("/robots.txt", async (c) => (await robots.GET(c)) as Response);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubGoogle() {
  upstream = vi.fn(async (input: string | URL) => {
    const url = input.toString();

    if (url.startsWith("https://oauth2.googleapis.com/")) {
      return Response.json({ access_token: "access", expires_in: 3600 });
    }

    return new Response("file bytes", { headers: { "Content-Type": "text/plain" } });
  });
  vi.stubGlobal("fetch", upstream);
}

describe("GET /robots.txt", () => {
  it("shuts out AI crawlers and keeps the API away from every crawler", async () => {
    const response = await request("/robots.txt");
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("User-agent: GPTBot");
    expect(body).toContain("User-agent: ClaudeBot");
    expect(body).toMatch(/Disallow: \/\n\nUser-agent: \*\nDisallow: \/api\//);
  });
});

describe.each(["stream", "export"])("GET /api/%s/:fileId", (route) => {
  it.each([
    ["is missing", ""],
    ["is empty", "&d="],
    ["is not a number", "&d=abc"],
    ["has trailing text", "&d=1x"],
    ["is negative", "&d=-1"],
    ["is fractional", "&d=1.5"],
    ["has a leading zero", "&d=01"],
    ["has more digits than a safe integer", "&d=99999999999999999999999"],
    ["has so many digits that it is Infinity", `&d=${"9".repeat(400)}`],
  ])("answers 400 when d %s, even with a token signed for drive 0", async (_, d) => {
    stubGoogle();
    const token = await signStreamToken("file1", 0, STREAM_SECRET);

    const response = await request(`/api/${route}/file1?t=${encodeURIComponent(token)}${d}`);

    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("still answers 403 for a valid d with a bad token", async () => {
    const response = await request(`/api/${route}/file1?d=0&t=bad`);

    expect(response.status).toBe(403);
  });
});

describe("GET /api/export/:fileId", () => {
  function stubWorkspaceFile(name: string, mimeType: string) {
    upstream = vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.startsWith("https://oauth2.googleapis.com/")) {
        return Response.json({ access_token: "access", expires_in: 3600 });
      }
      if (url.includes("fields=name,mimeType")) return Response.json({ name, mimeType });
      return new Response("exported bytes");
    });
    vi.stubGlobal("fetch", upstream);
  }

  async function exportOf(query: string) {
    const token = encodeURIComponent(await signStreamToken("file1", 0, STREAM_SECRET));
    return request(`/api/export/file1?d=0&t=${token}${query}`);
  }

  const exportedAs = () =>
    new URL(upstream.mock.calls.at(-1)![0].toString()).searchParams.get("mimeType");

  it.each([
    {
      as: "Office download",
      query: "",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      disposition: `attachment; filename="Gu_a _clase_.docx"; filename*=UTF-8''Gu%C3%ADa%20%E2%80%9Cclase%E2%80%9D.docx`,
    },
    {
      as: "PDF preview",
      query: "&as=pdf",
      mimeType: "application/pdf",
      disposition: `inline; filename="Gu_a _clase_.pdf"; filename*=UTF-8''Gu%C3%ADa%20%E2%80%9Cclase%E2%80%9D.pdf`,
    },
  ])("serves a Docs file as its $as", async (c) => {
    stubWorkspaceFile("Guía “clase”", "application/vnd.google-apps.document");

    const response = await exportOf(c.query);

    expect(response.status).toBe(200);
    expect(exportedAs()).toBe(c.mimeType);
    expect(response.headers.get("content-type")).toBe(c.mimeType);
    expect(response.headers.get("content-disposition")).toBe(c.disposition);
    expect(await response.text()).toBe("exported bytes");
  });

  it("refuses a PDF preview of a drawing, which exports only as SVG", async () => {
    stubWorkspaceFile("Diagrama", "application/vnd.google-apps.drawing");

    const response = await exportOf("&as=pdf");

    expect(response.status).toBe(400);
  });
});

describe("GET /api/stream/:fileId", () => {
  it("streams the file for a token signed for the requested drive", async () => {
    stubGoogle();
    const token = await signStreamToken("file1", 1, STREAM_SECRET);

    const response = await request(`/api/stream/file1?d=1&t=${encodeURIComponent(token)}`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("file bytes");
  });

  it("refuses a token signed for another drive", async () => {
    const token = await signStreamToken("file1", 0, STREAM_SECRET);

    const response = await request(`/api/stream/file1?d=1&t=${encodeURIComponent(token)}`);

    expect(response.status).toBe(403);
  });
});

describe("GET /api/stream/:fileId for an MP4", () => {
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u64 = (n: number) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)];
  const ascii = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0));
  const box = (type: string, ...body: number[][]) => {
    const flat = body.flat();
    return [...u32(8 + flat.length), ...ascii(type), ...flat];
  };
  const chunkTable = (type: "stco" | "co64", offsets: number[]) =>
    box(type, [0, 0, 0, 0], u32(offsets.length), ...offsets.map(type === "stco" ? u32 : u64));
  const track = (table: number[]) => box("trak", box("mdia", box("minf", box("stbl", table))));

  const ftyp = box("ftyp", ascii("isom"), u32(512), ascii("isommp41"));
  const free = box(
    "free",
    Array.from({ length: 8 }, () => 0),
  );
  // Longer than the probe's first read, so the moov is not in it.
  const samples = Array.from({ length: 70_000 }, (_, i) => (i * 7) % 251);
  const mdatStart = ftyp.length + free.length;
  const mdat = box("mdat", samples);
  const moovStart = mdatStart + mdat.length;
  const chunks = [0, 1000, 40_000, 69_990].map((k) => mdatStart + 8 + k);
  // Two tracks, one with 32-bit offsets and one with 64-bit offsets, around a header box.
  const moov = (...extra: number[][]) =>
    box(
      "moov",
      box(
        "mvhd",
        Array.from({ length: 100 }, () => 1),
      ),
      track(chunkTable("stco", chunks.slice(0, 2))),
      track(chunkTable("co64", chunks.slice(2))),
      ...extra,
    );
  const moovEnd = new Uint8Array([...ftyp, ...free, ...mdat, ...moov()]);

  // Drive's media endpoint over `bytes`, answering a range as Drive does.
  function serveFile(bytes: Uint8Array) {
    upstream = vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (input.toString().startsWith("https://oauth2.googleapis.com/")) {
        return Response.json({ access_token: "access", expires_in: 3600 });
      }
      const match = new Headers(init?.headers).get("Range")?.match(/^bytes=(\d+)-(\d*)$/);
      if (!match) return new Response(bytes.slice(), { headers: { "Content-Type": "video/mp4" } });
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: { "Content-Range": `bytes ${start}-${end}/${bytes.length}` },
      });
    });
    vi.stubGlobal("fetch", upstream);
  }

  async function streamOf(id: string, bytes: Uint8Array, range?: string) {
    await insertRows(bindings().DB, "driveItems", {
      id,
      driveIdx: 0,
      parentId: "root",
      name: `${id}.mp4`,
      mimeType: "video/mp4",
      size: bytes.length,
      modifiedTime: 1_700_000_000_000,
    }).catch(() => {});
    serveFile(bytes);
    const token = encodeURIComponent(await signStreamToken(id, 0, STREAM_SECRET));
    return request(`/api/stream/${id}?d=0&t=${token}`, range ? { headers: { Range: range } } : {});
  }

  const tableOffsets = (bytes: Uint8Array, type: string, width: number) => {
    const at = Buffer.from(bytes).indexOf(type) + 4;
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const count = view.getUint32(at + 4);
    return Array.from({ length: count }, (_, i) =>
      width === 4 ? view.getUint32(at + 8 + i * 4) : Number(view.getBigUint64(at + 8 + i * 8)),
    );
  };

  it("moves moov before the media data and points every chunk at the same samples", async () => {
    const response = await streamOf("moov-end", moovEnd);
    const served = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(served.length).toBe(moovEnd.length);
    expect(Buffer.from(served.subarray(mdatStart + 4, mdatStart + 8)).toString()).toBe("moov");
    expect(served.subarray(0, mdatStart)).toEqual(moovEnd.subarray(0, mdatStart));
    const moved = [...tableOffsets(served, "stco", 4), ...tableOffsets(served, "co64", 8)];
    expect(moved).toHaveLength(chunks.length);
    moved.forEach((offset, i) => {
      expect(served.subarray(offset, offset + 10), `chunk ${i}`).toEqual(
        moovEnd.subarray(chunks[i], chunks[i]! + 10),
      );
    });
    // The probe reads the head and then the tail with the moov; the answer adds the stored parts.
    const reads = upstream.mock.calls.flatMap(
      ([, init]) => new Headers(init?.headers).get("Range") ?? [],
    );
    expect(reads.sort()).toEqual(
      [
        "bytes=0-65535",
        `bytes=${moovStart}-${moovEnd.length - 1}`,
        `bytes=0-${mdatStart - 1}`,
        `bytes=${mdatStart}-${moovStart - 1}`,
      ].sort(),
    );
  });

  it("keeps the layout in the row, so the next view reads only the parts it serves", async () => {
    const first = new Uint8Array(await (await streamOf("stored", moovEnd)).arrayBuffer());
    const row = await bindings()
      .DB.prepare("select media_layout from drive_items where id = 'stored'")
      .first<{ media_layout: string }>();

    expect(JSON.parse(row!.media_layout)).toEqual({
      kind: "moov-end",
      insertAt: mdatStart,
      moovStart,
      moovSize: moovEnd.length - moovStart,
    });

    const second = await streamOf("stored", moovEnd);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(first);
    const reads = upstream.mock.calls.flatMap(
      ([, init]) => new Headers(init?.headers).get("Range") ?? [],
    );
    expect(reads.sort()).toEqual(
      [
        `bytes=0-${mdatStart - 1}`,
        `bytes=${moovStart}-${moovEnd.length - 1}`,
        `bytes=${mdatStart}-${moovStart - 1}`,
      ].sort(),
    );
  });

  it.each([
    ["the first byte", "bytes=0-0"],
    ["the file type box into moov", "bytes=10-60"],
    ["moov into the media data", `bytes=${mdatStart + 50}-${mdatStart + 400}`],
    ["the tail from an offset", "bytes=3000-"],
    ["the last 100 bytes", "bytes=-100"],
  ])("answers a range over %s with those bytes of the whole answer", async (_, range) => {
    const whole = new Uint8Array(await (await streamOf("ranges", moovEnd)).arrayBuffer());

    const response = await streamOf("ranges", moovEnd, range);
    const [, from, to] = range.match(/^bytes=(\d*)-(\d*)$/)!;
    const start = from ? Number(from) : whole.length - Number(to);
    const end = from && to ? Number(to) : whole.length - 1;

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${whole.length}`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(whole.subarray(start, end + 1));
  });

  it("answers 416 to a range past the end", async () => {
    const response = await streamOf("past-end", moovEnd, `bytes=${moovEnd.length}-`);

    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe(`bytes */${moovEnd.length}`);
  });

  it.each([
    ["moov already comes first", new Uint8Array([...ftyp, ...moov(), ...mdat])],
    ["moov declares fragments", new Uint8Array([...ftyp, ...mdat, ...moov(box("mvex"))])],
  ])("serves the stored bytes when %s", async (name, bytes) => {
    const response = await streamOf(name.replaceAll(" ", "-"), bytes, "bytes=0-");

    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(upstream).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: expect.objectContaining({ Range: "bytes=0-" }) }),
    );
  });
});

describe("POST /api/webhook/:driveIdx", () => {
  function notify(path: string, token: string | null, secret = WEBHOOK_SECRET) {
    const headers: Record<string, string> = token === null ? {} : { "x-goog-channel-token": token };

    return request(path, { method: "POST", headers }, secret);
  }

  it.each([
    ["is missing", null],
    ["is empty", ""],
    ["is wrong", "test-webhook-secreT"],
    ["is a prefix of the secret", "test-webhook"],
    ["extends the secret", `${WEBHOOK_SECRET}x`],
  ])("answers 403 when the channel token %s", async (_, token) => {
    expect((await notify("/api/webhook/0", token)).status).toBe(403);
  });

  it("answers 403 to everyone while WEBHOOK_SECRET is unset", async () => {
    expect((await notify("/api/webhook/0", "", "")).status).toBe(403);
    const unset = await request("/api/webhook/0", {
      method: "POST",
      headers: { "x-goog-channel-token": "anything" },
    });
    expect(unset.status).toBe(403);
  });

  it.each(["abc", "1x", "01", "1.5", "-1", "%20"])(
    "answers 400 when the drive index is %s",
    async (idx) => {
      expect((await notify(`/api/webhook/${idx}`, WEBHOOK_SECRET)).status).toBe(400);
    },
  );
});

describe("POST /api/unlock", () => {
  function unlock(body: string) {
    return request("/api/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  it.each([
    ["is not JSON", "not json"],
    ["is empty", ""],
    ["is JSON null", "null"],
    ["is a JSON string", '"password"'],
    ["lacks a field", '{"driveIdx":0,"folderId":"f"}'],
    ["has a fractional driveIdx", '{"driveIdx":1.5,"folderId":"f","password":"p"}'],
    ["has a negative driveIdx", '{"driveIdx":-1,"folderId":"f","password":"p"}'],
    [
      "has a driveIdx that overflows to Infinity",
      '{"driveIdx":1e999,"folderId":"f","password":"p"}',
    ],
    ["has a folderId that is not a string", '{"driveIdx":0,"folderId":{"a":1},"password":"p"}'],
    ["has a password that is not a string", '{"driveIdx":0,"folderId":"f","password":["p"]}'],
  ])("answers 400 when the body %s", async (_, body) => {
    const response = await unlock(body);

    expect(response.status).toBe(400);
  });

  function attempt(visitor: string, folderId: string, password: string) {
    return request("/api/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": visitor },
      body: JSON.stringify({ driveIdx: 0, folderId, password }),
    });
  }

  it("sets the unlock cookie for the stored password and refuses another", async () => {
    await insertRows(bindings().DB, "folderPasswords", {
      driveIdx: 0,
      folderId: "locked",
      hash: await hashPassword("secret", "salt"),
    });

    const wrong = await attempt("198.51.100.1", "locked", "guess");
    const right = await attempt("198.51.100.1", "locked", "secret");

    expect(wrong.status).toBe(401);
    expect(right.status).toBe(200);
    const cookie = decodeURIComponent(
      /drive_unlock=([^;]+)/.exec(right.headers.get("Set-Cookie")!)![1],
    );
    expect((await verifyUnlockCookie(cookie, UNLOCK_SECRET))?.u).toEqual([{ d: 0, f: "locked" }]);
  });

  it("answers 429 after ten attempts on one folder from one visitor, and only to that visitor", async () => {
    // The limiter counts in fixed minute windows, so a run can straddle a boundary. Of 21 attempts,
    // which take far less than a minute, one window always holds at least 11.
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await attempt("198.51.100.2", "f", "p")).status);

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(404));
    expect(statuses).toContain(429);
    expect((await attempt("198.51.100.3", "f", "p")).status).toBe(404);
  });
});
