import type { CloudEnv } from "void";

import { MOOV_MIME_TYPES } from "#db/schema";
import { all, db, reader } from "#src/server/platform/db";
import { fetchFileMedia } from "#src/server/integrations/google-drive";
import { partsOf, patchMoov, type Probe } from "#src/server/media/media-layout";
import {
  parseLayout,
  probeFile,
  readRange,
  storeLayout,
  type MediaFile,
} from "#src/server/media/media-layouts";

type Env = CloudEnv["Bindings"];

const PASSED_HEADERS = ["Content-Type", "Content-Length", "Content-Range", "Last-Modified", "ETag"];
const MOOV_TYPES = new Set(MOOV_MIME_TYPES);

type Item = MediaFile & { mimeType: string; mediaLayout: string | null };
type ByteRange = { start: number; end: number };

// The bytes of a file for `/api/stream`. An MP4 whose `moov` follows its media data is served as
// its faststart view (src/server/media/media-layout.ts), so a player shows the first frame without
// seeking to the end. Every other file is proxied from Drive, `Range` included.
export async function streamMedia(
  driveIdx: number,
  fileId: string,
  range: string | undefined,
  env: Env,
): Promise<Response> {
  const item = await indexedItem(driveIdx, fileId, env);
  if (!item || !MOOV_TYPES.has(item.mimeType)) return proxy(driveIdx, fileId, range, env);

  const { layout, moov: probedMoov } = await layoutOf(item, env);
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
      : readRange(item, layout.moovStart, layout.moovStart + layout.moovSize - 1, env);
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
  // FixedLengthStream exists only on Workers; tests run on Node. It is a runtime global there
  // that Void no longer declares, so the constructor comes off globalThis.
  const fixedLength = (
    globalThis as { FixedLengthStream?: new (length: number) => TransformStream }
  ).FixedLengthStream;
  const sized = fixedLength ? body.pipeThrough(new fixedLength(length)) : body;
  return new Response(sized, { status: wanted ? 206 : 200, headers });
}

async function indexedItem(driveIdx: number, fileId: string, env: Env): Promise<Item | null> {
  const [row] = await all(
    reader(env.DB),
    db
      .selectFrom("driveItems")
      .select(["id", "size", "modifiedTime", "mimeType", "mediaLayout"])
      .where("driveIdx", "=", driveIdx)
      .where("id", "=", fileId),
  );
  return row && row.size ? { ...row, driveIdx, size: row.size } : null;
}

// The layout the row holds, or else a probe of the file, which the row then keeps. The row resets
// it when the file's size, modification time or type changes. Only a fresh probe carries the
// patched `moov`.
async function layoutOf(item: Item, env: Env): Promise<Probe> {
  const stored = parseLayout(item.mediaLayout);
  if (stored && stored.kind !== "unknown") return { layout: stored };

  let probe: Probe;
  try {
    probe = await probeFile(item, env);
  } catch {
    // A failed read is not a fact about the file, so nothing is stored.
    return { layout: { kind: "passthrough" } };
  }
  await storeLayout(item, probe.layout, env).catch(() => {});
  return probe;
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
