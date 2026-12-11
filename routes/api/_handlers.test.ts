/// <reference types="vite/client" />
import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type { CloudEnv } from "void";

import { hashPassword, signStreamToken, verifyUnlockCookie } from "#src/services/crypto";
import { bindings } from "#src/test-support/platform";
import { insertRows } from "#src/test-support/tables";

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
    DRIVES: JSON.stringify([drive, drive]),
    DB: bindings().DB,
    KV: bindings().KV,
    UNLOCK_LIMITER: bindings().UNLOCK_LIMITER,
    STREAM_SECRET,
    UNLOCK_SECRET,
    WEBHOOK_SECRET: webhookSecret,
  };

  return app.request(path, init, env);
}

beforeAll(async () => {
  const stream = await import("./stream/[fileId]");
  const exported = await import("./export/[fileId]");
  const unlock = await import("./unlock");
  const webhook = await import("./webhook/[driveIdx]");

  app = new Hono<CloudEnv>()
    .post("/api/webhook/:driveIdx", async (c) => (await webhook.POST(c)) as Response)
    .get("/api/stream/:fileId", async (c) => (await stream.GET(c)) as Response)
    .get("/api/export/:fileId", async (c) => (await exported.GET(c)) as Response)
    .post("/api/unlock", async (c) => (await unlock.POST(c)) as Response);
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
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await attempt("198.51.100.2", "f", "p")).status);

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(404));
    expect(statuses[10]).toBe(429);
    expect((await attempt("198.51.100.3", "f", "p")).status).toBe(404);
  });
});
