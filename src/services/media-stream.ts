import type { CloudEnv } from "void";

import { all, db, reader } from "#src/db";
import { fetchFileMedia } from "#src/integrations/google-drive";
import {
  partsOf,
  patchMoov,
  probeLayout,
  type MediaLayout,
  type Probe,
} from "#src/services/media-layout";

type Env = CloudEnv["Bindings"];

// Containers that keep their index in a `moov` box. Any other file is proxied as stored.
const MOOV_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
]);

const PASSED_HEADERS = ["Content-Type", "Content-Length", "Content-Range", "Last-Modified", "ETag"];
const LAYOUT_TTL_SECONDS = 30 * 86_400;
// Layouts already read by this isolate, so a player's many range requests skip KV.
const LAYOUT_MEMO_SIZE = 256;
const layoutMemo = new Map<string, MediaLayout>();

type Item = { size: number; modifiedTime: number | null; mimeType: string };
type ByteRange = { start: number; end: number };

// The bytes of a file for `/api/stream`. An MP4 whose `moov` follows its media data is served as
// its faststart view (src/services/media-layout.ts), so a player shows the first frame without
// seeking to the end. Every other file is proxied from Drive, `Range` included.
export async function streamMedia(
  driveIdx: number,
  fileId: string,
  range: string | undefined,
  env: Env,
): Promise<Response> {
  const item = await indexedItem(driveIdx, fileId, env);
  if (!item || !MOOV_MIME_TYPES.has(item.mimeType)) return proxy(driveIdx, fileId, range, env);

  const key = `media:${driveIdx}:${fileId}:${item.modifiedTime ?? 0}:${item.size}`;
  const { layout, moov: probedMoov } = await cachedLayout(key, driveIdx, fileId, item.size, env);
  if (layout.kind === "passthrough") return proxy(driveIdx, fileId, range, env);

  const wanted = parseRange(range, item.size);
  if (wanted === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${item.size}` },
    });
  }
  const { start, end } = wanted ?? { start: 0, end: item.size - 1 };
  const parts = partsOf(layout, item.size, start, end);

  // Every part is requested at once, so the first bytes wait for one round trip to Drive. The
  // request that ran the probe already holds the patched `moov`.
  const moov =
    probedMoov || !parts.some((part) => part.from === "moov")
      ? null
      : readRange(driveIdx, fileId, layout.moovStart, layout.moovStart + layout.moovSize - 1, env);
  const sources = parts.map((part) =>
    part.from === "file"
      ? fetchFileMedia(
          driveIdx,
          fileId,
          env,
          `bytes=${part.source}-${part.source + part.length - 1}`,
        )
      : Promise.resolve(null),
  );
  const responses = await Promise.all(sources);
  const failed = responses.find((res) => res && res.status !== 206);
  if (failed) {
    for (const res of responses) if (res && res !== failed) void res.body?.cancel();
    return proxyResponse(failed);
  }

  // The probe already patched this `moov` once, so a failure here means a failed read or a file
  // that changed under the key. Either way the stored bytes are still right.
  const patched =
    probedMoov ??
    (moov
      ? await moov.then(
          (bytes) => patchMoov(bytes, layout),
          () => null,
        )
      : null);
  if (moov && !patched) {
    for (const res of responses) void res?.body?.cancel();
    return proxy(driveIdx, fileId, range, env);
  }
  const body = concat(
    parts.map((part, i) =>
      part.from === "file"
        ? responses[i]!.body!
        : patched!.subarray(part.moovOffset, part.moovOffset + part.length),
    ),
  );

  const length = end - start + 1;
  const headers = new Headers({
    "Content-Type": item.mimeType,
    "Content-Length": String(length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  });
  if (item.modifiedTime) headers.set("Last-Modified", new Date(item.modifiedTime).toUTCString());
  if (wanted) headers.set("Content-Range", `bytes ${start}-${end}/${item.size}`);

  // A stream of unknown length goes out chunked, which some players refuse for a range answer.
  // FixedLengthStream exists only on Workers; tests run on Node.
  const sized =
    typeof FixedLengthStream === "function"
      ? body.pipeThrough(new FixedLengthStream(length))
      : body;
  return new Response(sized, { status: wanted ? 206 : 200, headers });
}

async function indexedItem(driveIdx: number, fileId: string, env: Env): Promise<Item | null> {
  const [row] = await all(
    reader(env.DB),
    db
      .selectFrom("driveItems")
      .select(["size", "modifiedTime", "mimeType"])
      .where("driveIdx", "=", driveIdx)
      .where("id", "=", fileId),
  );
  return row && row.size ? { ...row, size: row.size } : null;
}

// The key names the file's size and modification time, so an edited file is probed again. Only a
// fresh probe carries the patched `moov`; a cached layout is the layout alone.
async function cachedLayout(
  key: string,
  driveIdx: number,
  fileId: string,
  size: number,
  env: Env,
): Promise<Probe> {
  const memo = layoutMemo.get(key) ?? (await env.KV.get<MediaLayout>(key, "json"));
  if (memo) {
    remember(key, memo);
    return { layout: memo };
  }

  let probe: Probe;
  try {
    probe = await probeLayout((start, end) => readRange(driveIdx, fileId, start, end, env), size);
  } catch {
    // A failed read is not a fact about the file, so nothing is cached.
    return { layout: { kind: "passthrough" } };
  }
  await env.KV.put(key, JSON.stringify(probe.layout), {
    expirationTtl: LAYOUT_TTL_SECONDS,
  }).catch(() => {});
  remember(key, probe.layout);
  return probe;
}

function remember(key: string, layout: MediaLayout): void {
  layoutMemo.delete(key);
  if (layoutMemo.size >= LAYOUT_MEMO_SIZE) layoutMemo.delete(layoutMemo.keys().next().value!);
  layoutMemo.set(key, layout);
}

async function readRange(
  driveIdx: number,
  fileId: string,
  start: number,
  end: number,
  env: Env,
): Promise<Uint8Array> {
  const res = await fetchFileMedia(driveIdx, fileId, env, `bytes=${start}-${end}`);
  if (res.status !== 206) {
    void res.body?.cancel();
    throw new Error(`Drive answered ${res.status} to a range read`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// One `bytes=` range of a file of `size` bytes. Null asks for the whole file, as does a header
// with several ranges or one this does not parse.
function parseRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;

  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end };
}

async function proxy(
  driveIdx: number,
  fileId: string,
  range: string | undefined,
  env: Env,
): Promise<Response> {
  return proxyResponse(await fetchFileMedia(driveIdx, fileId, env, range));
}

function proxyResponse(upstream: Response): Response {
  const headers = new Headers();
  for (const key of PASSED_HEADERS) {
    const val = upstream.headers.get(key);
    if (val) headers.set(key, val);
  }
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=3600");
  return new Response(upstream.body, { status: upstream.status, headers });
}

// The parts one after another. A cancelled stream cancels every Drive body it has not finished.
function concat(parts: (Uint8Array | ReadableStream<Uint8Array>)[]): ReadableStream<Uint8Array> {
  let index = 0;
  let current: ReadableStreamDefaultReader<Uint8Array> | null = null;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (index < parts.length) {
        const part = parts[index]!;
        if (part instanceof Uint8Array) {
          index++;
          controller.enqueue(part);
          return;
        }
        current ??= part.getReader();
        const { done, value } = await current.read();
        if (!done) {
          controller.enqueue(value);
          return;
        }
        current = null;
        index++;
      }
      controller.close();
    },
    async cancel(reason) {
      await current?.cancel(reason);
      for (const part of parts.slice(current ? index + 1 : index)) {
        if (!(part instanceof Uint8Array)) await part.cancel(reason);
      }
    },
  });
}
