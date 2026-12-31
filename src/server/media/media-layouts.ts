import { sql, type SqlBool } from "kysely";
import type { CloudEnv } from "void";
import { queues } from "void/queues";

import { LAYOUT_PENDING } from "#db/schema";
import { all, batch, db } from "#src/server/platform/db";
import { fetchFileMedia } from "#src/server/integrations/google-drive";
import { probeLayout, type MediaLayout, type Probe } from "#src/server/media/media-layout";

type Env = CloudEnv["Bindings"];

// A layout as `drive_items.media_layout` holds it. `unknown` marks a file a layouts pass could not
// read, so no pass retries it; its next view probes it again.
export type StoredLayout = MediaLayout | { kind: "unknown" };

// The file version a layout belongs to. A write lands only while the row still names it.
export type MediaFile = { driveIdx: number; id: string; size: number; modifiedTime: number | null };

export type LayoutsStep = { type: "layouts"; driveIdx: number; after: number; left: number };

// A queue invocation on the Workers free plan makes at most 50 subrequests, a token refresh
// included. Most probes read one range, or two when `moov` is at the end; a file is not started
// with fewer than two reads left.
const READS_PER_STEP = 40;
const READS_PER_PROBE = 2;
const FILES_PER_STEP = 20;
// A pass ends after this many steps, long before the next cron tick queues another.
const STEPS_PER_PASS = 10;

const pending = sql.raw<SqlBool>(LAYOUT_PENDING);

class ReadsSpent extends Error {}

export function parseLayout(stored: string | null): StoredLayout | null {
  return stored ? (JSON.parse(stored) as StoredLayout) : null;
}

// Reads the file's boxes from Drive. Throws when a read fails, which says nothing about the file.
export function probeFile(file: MediaFile, env: Env): Promise<Probe> {
  return probeLayout((start, end) => readRange(file, start, end, env), file.size);
}

export async function storeLayout(file: MediaFile, layout: StoredLayout, env: Env): Promise<void> {
  await all(env.DB, storeStatement(file, layout));
}

// Queues a layouts pass when the drive holds a file that still needs one. The partial index
// idx_di_layout_pending makes the check read at most one row.
export async function queueLayouts(driveIdx: number, env: Env): Promise<void> {
  const [row] = await all(
    env.DB,
    db
      .selectFrom("driveItems")
      .select("seq")
      .where("driveIdx", "=", driveIdx)
      .where(pending)
      .limit(1),
  );

  if (row) {
    await queues.crawl.send({ type: "layouts", driveIdx, after: 0, left: STEPS_PER_PASS });
  }
}

// Probes the drive's pending files in `seq` order after `after`, within one invocation's read
// budget, and stores their layouts in one batch. Returns the next step while files may remain.
export async function layoutsStep(
  { driveIdx, after, left }: LayoutsStep,
  env: Env,
): Promise<LayoutsStep | null> {
  const files = await all(
    env.DB,
    db
      .selectFrom("driveItems")
      .select(["seq", "id", "size", "modifiedTime"])
      .where("driveIdx", "=", driveIdx)
      .where("seq", ">", after)
      .where(pending)
      .orderBy("seq")
      .limit(FILES_PER_STEP),
  );

  let reads = 0;
  let last = after;
  const probed: [MediaFile, StoredLayout][] = [];

  for (const row of files) {
    if (reads > READS_PER_STEP - READS_PER_PROBE) break;
    const file = { driveIdx, id: row.id, size: row.size!, modifiedTime: row.modifiedTime };
    const first = reads === 0;
    const read = (start: number, end: number) => {
      if (reads >= READS_PER_STEP) throw new ReadsSpent();
      reads++;
      return readRange(file, start, end, env);
    };

    let layout: StoredLayout;
    try {
      ({ layout } = await probeLayout(read, file.size));
    } catch (error) {
      // A file that needs more reads than a whole step allows is served as stored. One that ran
      // out after other files waits for the next step.
      if (error instanceof ReadsSpent && !first) break;
      layout = error instanceof ReadsSpent ? { kind: "passthrough" } : { kind: "unknown" };
    }
    probed.push([file, layout]);
    last = row.seq;
  }

  if (probed.length > 0) {
    await batch(
      env.DB,
      probed.map(([file, layout]) => storeStatement(file, layout)),
    );
  }

  const more = probed.length < files.length || files.length === FILES_PER_STEP;

  return more && left > 1 ? { type: "layouts", driveIdx, after: last, left: left - 1 } : null;
}

export async function readRange(
  file: Pick<MediaFile, "driveIdx" | "id">,
  start: number,
  end: number,
  env: Env,
): Promise<Uint8Array> {
  const res = await fetchFileMedia(file.driveIdx, file.id, env, `bytes=${start}-${end}`);
  if (res.status !== 206) {
    void res.body?.cancel();
    throw new Error(`Drive answered ${res.status} to a range read`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// Only a missing or `unknown` layout is replaced, and only while the row names the probed version.
function storeStatement(file: MediaFile, layout: StoredLayout) {
  return db
    .updateTable("driveItems")
    .set({ mediaLayout: JSON.stringify(layout) })
    .where("driveIdx", "=", file.driveIdx)
    .where("id", "=", file.id)
    .where("size", "=", file.size)
    .where("modifiedTime", "is", file.modifiedTime)
    .where((eb) =>
      eb.or([eb("mediaLayout", "is", null), eb("mediaLayout", "=", '{"kind":"unknown"}')]),
    );
}
