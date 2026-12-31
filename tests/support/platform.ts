import { fileURLToPath } from "node:url";

import { createTestEnv, type TestEnv } from "void/testing";
import type { KVNamespace, RateLimit } from "void/cloudflare";

type Bindings = {
  DB: D1Database;
  KV: KVNamespace;
  UNLOCK_LIMITER: RateLimit;
  SHARE_LIMITER: RateLimit;
};

// The state lives on globalThis because the setup file resets the module registry between files.
// The booted env keeps the first file's limiter instances, so they must be shared too.
const shared = globalThis as {
  __booted?: Promise<{ env: TestEnv; bindings: Bindings }>;
  __bindings?: Bindings;
  __held?: Set<object>;
  __unlockLimiter?: Limiter;
  __shareLimiter?: Limiter;
};
const held = (shared.__held ??= new Set());

// Miniflare frees a workerd object when the Node proxy for it is garbage-collected. workerd
// revives a call's arguments only after it reads the request body, so on a busy host the free can
// land first and the call fails with "AssertionError: false == true" in `Native`. A statement
// passed inline to `batch()` or `all()` is unreachable as soon as the call is sent. Every object
// the D1 binding returns is therefore held until the next file opens the platform.
function holding<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      if (typeof value !== "function") return value;

      return (...args: unknown[]) => {
        const result: unknown = value.apply(object, args);
        if (typeof result !== "object" || result === null || result instanceof Promise) {
          return result;
        }
        held.add(result);

        return holding(result);
      };
    },
  });
}

// void/testing does not provide rate-limit bindings, so the tests count fixed windows in Node,
// as Cloudflare's simple limits do. The windows must be emptied between files with the tables.
type Limiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>;
  clear(): void;
};

function fixedWindowLimiter(limit: number, periodSeconds: number): Limiter {
  const windows = new Map<string, number>();

  return {
    limit({ key }: { key: string }): Promise<{ success: boolean }> {
      const window = Math.floor(Date.now() / 1000 / periodSeconds);
      const id = `${window}:${key}`;
      const count = (windows.get(id) ?? 0) + 1;
      windows.set(id, count);

      return Promise.resolve({ success: count <= limit });
    },
    clear: () => windows.clear(),
  };
}

const unlockLimiter = (shared.__unlockLimiter ??= fixedWindowLimiter(10, 60));
const shareLimiter = (shared.__shareLimiter ??= fixedWindowLimiter(30, 60));

function boot() {
  shared.__booted ??= (async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const env = await createTestEnv({
      root,
      vars: { UNLOCK_LIMITER: unlockLimiter, SHARE_LIMITER: shareLimiter },
    });
    const raw = env.env as unknown as Bindings;
    const bindings = { ...raw, DB: holding(raw.DB) };

    // Never disposed: the worker process owns workerd and takes it down when it exits.
    return { env, bindings };
  })();

  return shared.__booted;
}

// Gives the calling file empty D1 tables and an empty KV namespace. The files run in one worker
// and share one proxy.
export async function openPlatform() {
  // The previous file's calls have settled, so its objects may be freed.
  held.clear();
  const { env, bindings: booted } = await boot();

  // reset() empties every binding it created, including the FTS shadow tables, but not the
  // limiters the tests own in Node.
  await env.reset();
  unlockLimiter.clear();
  shareLimiter.clear();
  shared.__bindings = booted;
}

export function bindings(): Bindings {
  if (!shared.__bindings) throw new Error("bindings() is available from beforeAll onwards");

  return shared.__bindings;
}
