import type { CloudEnv } from "void";

import { isDriveIdx } from "#src/server/platform/config";
import { all, batch, db } from "#src/server/platform/db";
import type { UnlockEntry } from "#src/server/access/crypto";
import { findFile, googleUrl, isDriveId } from "#src/server/catalog/file-link";
import { randomShareCode } from "#src/shared/share-code";

// Module state is per Worker isolate. The target mapping is immutable, so only its memory footprint
// needs a bound. The browse path of a public object is mutable and cached only for five seconds,
// the same order of staleness D1 read replicas and the sync already allow.
const TARGET_CACHE_SIZE = 5_000;
const PUBLIC_PATH_CACHE_SIZE = 1_000;
const PUBLIC_PATH_TTL_MS = 5_000;
const CREATE_ATTEMPTS = 5;

export type ShareTarget = { driveIdx: number; fileId: string };

const targetCache = new Map<string, ShareTarget>();
const publicPathCache = new Map<string, { path: string; expiresAt: number }>();
const targetFlights = new Map<string, Promise<ShareTarget | null>>();
const pathFlights = new Map<string, Promise<string>>();

function lruGet<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function lruSet<K, V>(cache: Map<K, V>, key: K, value: V, size: number): void {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > size) cache.delete(cache.keys().next().value as K);
}

async function singleFlight<T>(
  flights: Map<string, Promise<T>>,
  key: string,
  work: () => Promise<T>,
): Promise<T> {
  const running = flights.get(key);
  if (running) return running;

  const promise = work().finally(() => flights.delete(key));
  flights.set(key, promise);
  return promise;
}

function kvKey(code: string): string {
  return `share:${code}`;
}

function parseTarget(value: unknown): ShareTarget | null {
  if (!value || typeof value !== "object") return null;
  const target = value as { d?: unknown; id?: unknown };
  return isDriveIdx(target.d) && typeof target.id === "string" && isDriveId(target.id)
    ? { driveIdx: target.d, fileId: target.id }
    : null;
}

function rememberTarget(code: string, target: ShareTarget): void {
  lruSet(targetCache, code, target, TARGET_CACHE_SIZE);
}

async function writeTargetCache(code: string, target: ShareTarget, env: CloudEnv["Bindings"]) {
  rememberTarget(code, target);
  await env.KV.put(kvKey(code), JSON.stringify({ d: target.driveIdx, id: target.fileId })).catch(
    () => {},
  );
}

// The object a code names. The D1 row is authoritative; KV and the isolate cache are immutable
// copies. A miss is not cached: KV has no compare-and-set, so a negative entry could hide a link
// created just after it. The route's rate limit is the cheaper correct protection there.
export async function readShareTarget(
  code: string,
  env: CloudEnv["Bindings"],
): Promise<ShareTarget | null> {
  const memory = lruGet(targetCache, code);
  if (memory) return memory;

  const cached = parseTarget(await env.KV.get(kvKey(code), "json").catch(() => null));
  if (cached) {
    rememberTarget(code, cached);
    return cached;
  }

  return singleFlight(targetFlights, code, async () => {
    const memory = lruGet(targetCache, code);
    if (memory) return memory;

    const [row] = await all(
      env.DB,
      db.selectFrom("shareLinks").select(["driveIdx", "fileId"]).where("code", "=", code),
    );

    if (!row) return null;
    const target = { driveIdx: row.driveIdx, fileId: row.fileId };
    await writeTargetCache(code, target, env);
    return target;
  });
}

// Creates the object's first link, or returns the one a concurrent or earlier request created.
// `ON CONFLICT DO NOTHING` makes the unique keys decide: an existing object key wins, and a rare
// code collision against another object simply leaves no row to select, so another random code is
// tried.
export async function createShareLink(
  driveIdx: number,
  fileId: string,
  env: CloudEnv["Bindings"],
): Promise<{ code: string; created: boolean }> {
  for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt++) {
    const candidate = randomShareCode();
    const insert = db
      .insertInto("shareLinks")
      .values({ code: candidate, driveIdx, fileId, createdAt: Date.now() })
      .onConflict((oc) => oc.doNothing())
      .returning("code");
    const existing = db
      .selectFrom("shareLinks")
      .select("code")
      .where("driveIdx", "=", driveIdx)
      .where("fileId", "=", fileId);

    const [inserted, present] = await batch(env.DB, [insert, existing]);
    const [row] = present;
    if (!row) continue;

    const target = { driveIdx, fileId };
    await writeTargetCache(row.code, target, env);
    return { code: row.code, created: inserted[0]?.code === row.code };
  }

  throw new Error("could not allocate a share code");
}

function targetKey(target: ShareTarget): string {
  return `${target.driveIdx}:${target.fileId}`;
}

function cachedPublicPath(key: string): string | null {
  const entry = lruGet(publicPathCache, key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    publicPathCache.delete(key);
    return null;
  }
  return entry.path;
}

function rememberPublicPath(key: string, path: string): void {
  lruSet(
    publicPathCache,
    key,
    { path, expiresAt: Date.now() + PUBLIC_PATH_TTL_MS },
    PUBLIC_PATH_CACHE_SIZE,
  );
}

function unlockSignature(unlocked: UnlockEntry[]): string {
  return JSON.stringify(
    [...unlocked].sort((a, b) => a.d - b.d || a.f.localeCompare(b.f)).map(({ d, f }) => [d, f]),
  );
}

// Where opening a target leads now. Restricted objects are resolved for the visitor every time.
// A public object's path is visitor-independent and may stay in this isolate for five seconds: a
// rename can briefly send a visitor to the old location, but the browse page still enforces every
// lock itself.
export async function shareDestination(
  target: ShareTarget,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<string> {
  const key = targetKey(target);
  const cached = cachedPublicPath(key);
  if (cached) return cached;

  const flightKey = `${key}:${unlockSignature(unlocked)}`;
  return singleFlight(pathFlights, flightKey, async () => {
    const cached = cachedPublicPath(key);
    if (cached) return cached;

    const found = await findFile(target.fileId, unlocked, env, target.driveIdx);
    if (!found || found.item.driveIdx !== target.driveIdx) return googleUrl(target.fileId);

    if (!found.restricted) rememberPublicPath(key, found.path);
    return found.path;
  });
}

// Tests share one workerd process and need an empty isolate cache, as Cloudflare gives a new one.
export function clearShareLinkCaches(): void {
  targetCache.clear();
  publicPathCache.clear();
  targetFlights.clear();
  pathFlights.clear();
}
