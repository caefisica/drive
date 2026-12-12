// The box layout of an MP4 or QuickTime file, and the faststart view of a file whose `moov` box
// sits after its media data. A player needs `moov` before it can show a frame. With `moov` at the
// end it must read the start, seek to the end and come back, which costs seconds on a large file.
// The faststart view moves `moov` in front of the first `mdat` without writing to Drive: it serves
// the same bytes in another order, with the chunk offsets in `moov` shifted to match.

type MovedMoov = { kind: "moov-end"; insertAt: number; moovStart: number; moovSize: number };

// A file served as Drive stores it, or as its faststart view. Offsets are in the stored file.
export type MediaLayout = { kind: "passthrough" } | MovedMoov;

export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

// The probe reads the first boxes in one request, and then the rest of the file in one request
// when it is short, or else each later box header on its own.
const HEAD_BYTES = 64 * 1024;
const MAX_TOP_LEVEL_BOXES = 64;
// A `moov` is read whole and patched in memory on each request that covers it. Long recordings
// have a `moov` of a few megabytes.
const MAX_MOOV_BYTES = 16 * 1024 * 1024;
const MAX_TAIL_BYTES = MAX_MOOV_BYTES + HEAD_BYTES;

const PASSTHROUGH: Probe = { layout: { kind: "passthrough" } };
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

type Box = { type: string; start: number; size: number; headerSize: number };

// The box whose header starts at `offset` of `bytes`, or null when the header is cut short.
// `limit` is where its parent ends, which a size of 0 extends the box to. `base` is the file
// offset of `bytes[0]`.
function readBox(bytes: Uint8Array, offset: number, limit: number, base = 0): Box | null {
  if (offset + 8 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
  const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
  const size32 = view.getUint32(0);
  const start = base + offset;

  if (size32 === 1) {
    if (offset + 16 > bytes.length) return null;
    return { type, start, size: Number(view.getBigUint64(8)), headerSize: 16 };
  }
  if (size32 === 0) return { type, start, size: limit - start, headerSize: 8 };
  return { type, start, size: size32, headerSize: 8 };
}

// A probe's verdict, with the `moov` it patched for a `moov-end` file.
export type Probe = { layout: MediaLayout; moov?: Uint8Array };

// Reads the top-level boxes up to the first `mdat` and the `moov`, and decides how to serve the
// file. Every case it does not handle is served as stored.
export async function probeLayout(read: ReadRange, fileSize: number): Promise<Probe> {
  // The bytes read so far, from file offset `base`.
  let base = 0;
  let bytes = await read(0, Math.min(HEAD_BYTES, fileSize) - 1);
  const holds = (start: number, end: number) => start >= base && end <= base + bytes.length;
  let offset = 0;
  let firstMdat: number | null = null;

  for (let count = 0; count < MAX_TOP_LEVEL_BOXES && offset + 8 <= fileSize; count++) {
    const headerEnd = Math.min(offset + 16, fileSize);
    if (!holds(offset, headerEnd)) {
      // What follows the media data of a moov-at-end file is mostly the `moov`, so a short tail is
      // read whole in one request and the `moov` comes with it.
      const tailEnd = fileSize - offset <= MAX_TAIL_BYTES ? fileSize : headerEnd;
      base = offset;
      bytes = await read(offset, tailEnd - 1);
    }
    const box = readBox(bytes.subarray(offset - base, headerEnd - base), 0, fileSize, offset);
    if (!box || box.size < box.headerSize || box.start + box.size > fileSize) return PASSTHROUGH;

    if (box.type === "moof") return PASSTHROUGH;
    if (box.type === "mdat") firstMdat ??= box.start;
    if (box.type === "moov") {
      if (firstMdat === null || box.size > MAX_MOOV_BYTES) return PASSTHROUGH;
      const layout: MovedMoov = {
        kind: "moov-end",
        insertAt: firstMdat,
        moovStart: box.start,
        moovSize: box.size,
      };
      const end = box.start + box.size;
      const raw = holds(box.start, end)
        ? bytes.subarray(box.start - base, end - base)
        : await read(box.start, end - 1);
      const moov = patchMoov(raw, layout);
      return moov ? { layout, moov } : PASSTHROUGH;
    }
    offset = box.start + box.size;
  }
  return PASSTHROUGH;
}

// A copy of `moov` with every `stco` and `co64` chunk offset moved to the faststart view. Null
// when the file cannot be served that way: a fragmented file (`mvex`), a malformed box, or a
// 32-bit offset that would overflow.
export function patchMoov(moov: Uint8Array, layout: MovedMoov): Uint8Array | null {
  const patched = moov.slice();
  return patchChildren(patched, 0, patched.length, layout) ? patched : null;
}

function patchChildren(bytes: Uint8Array, start: number, end: number, layout: MovedMoov): boolean {
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBox(bytes, offset, end);
    if (!box || box.size < box.headerSize || box.start + box.size > end) return false;
    const body = box.start + box.headerSize;
    const boxEnd = box.start + box.size;

    if (box.type === "mvex") return false;
    const ok = CONTAINERS.has(box.type)
      ? patchChildren(bytes, body, boxEnd, layout)
      : box.type === "stco" || box.type === "co64"
        ? patchOffsets(bytes, body, boxEnd, box.type === "co64", layout)
        : true;
    if (!ok) return false;
    offset = boxEnd;
  }
  return offset === end;
}

// The offset a byte of the stored file has in the faststart view.
function shift(offset: number, { insertAt, moovStart, moovSize }: MovedMoov): number {
  return offset >= insertAt && offset < moovStart ? offset + moovSize : offset;
}

// A full box: one byte of version, three of flags, a 32-bit entry count, then the entries.
function patchOffsets(
  bytes: Uint8Array,
  body: number,
  end: number,
  wide: boolean,
  layout: MovedMoov,
): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  if (body + 8 > end) return false;
  const count = view.getUint32(body + 4);
  const width = wide ? 8 : 4;
  if (body + 8 + count * width > end) return false;

  for (let i = 0; i < count; i++) {
    const at = body + 8 + i * width;
    if (wide) {
      view.setBigUint64(at, BigInt(shift(Number(view.getBigUint64(at)), layout)));
    } else {
      const moved = shift(view.getUint32(at), layout);
      if (moved > 0xffff_ffff) return false;
      view.setUint32(at, moved);
    }
  }
  return true;
}

// One run of bytes of the faststart view: stored bytes from `source`, or bytes of the patched
// `moov` from `moovOffset`.
export type Part =
  | { from: "file"; source: number; length: number }
  | { from: "moov"; moovOffset: number; length: number };

// The parts that make up bytes `start` to `end` (inclusive) of the faststart view, in order. The
// view has the size of the stored file.
export function partsOf(layout: MovedMoov, fileSize: number, start: number, end: number): Part[] {
  const { insertAt, moovStart, moovSize } = layout;
  const moovEnd = moovStart + moovSize;
  const pieces: (Part & { at: number })[] = [
    { at: 0, from: "file", source: 0, length: insertAt },
    { at: insertAt, from: "moov", moovOffset: 0, length: moovSize },
    { at: insertAt + moovSize, from: "file", source: insertAt, length: moovStart - insertAt },
    { at: moovEnd, from: "file", source: moovEnd, length: fileSize - moovEnd },
  ];

  const parts: Part[] = [];
  for (const { at, ...piece } of pieces) {
    const from = Math.max(start, at);
    const to = Math.min(end + 1, at + piece.length);
    if (from >= to) continue;
    parts.push(
      piece.from === "file"
        ? { from: "file", source: piece.source + from - at, length: to - from }
        : { from: "moov", moovOffset: from - at, length: to - from },
    );
  }
  return parts;
}
